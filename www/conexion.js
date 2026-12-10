'use strict';
/* Camilleros Juncal — modalidades de conexión y diagnóstico (Fase 2.2).
   Antes la app solo sabía "servidor propio" o "demo", y si la conexión fallaba mostraba
   siempre el mismo mensaje genérico ("no se pudo conectar"), sin decir si el problema era
   la dirección, la red, el certificado o que el servidor respondió pero con otra cosa.
   Este módulo separa eso en dos cosas distintas, a propósito:
     - si HAY conexión con algo que responde (conectividad), y
     - si lo que responde es compatible con esta app (compatibilidad).
   Un servidor que responde 404 está "conectado" aunque la ruta no exista; eso no es lo mismo
   que un servidor inalcanzable. `fetch()` del navegador no distingue DNS/TLS/rechazo de
   conexión entre sí (todas llegan como el mismo TypeError), así que cuando no se puede saber
   la causa exacta, este módulo lo dice ("indeterminado") en vez de inventar una. */
const Conexion = (() => {
  // En el navegador, UrlBuilder ya es global (se carga antes en index.html); en las pruebas
  // de Node no hay globals compartidos entre archivos, así que se importa por su cuenta.
  const UrlBuilder = (typeof window !== 'undefined' && window.UrlBuilder) || (typeof require !== 'undefined' ? require('./url-builder.js') : undefined);
  const MODOS = { PROPIO: 'propio', INSTITUCIONAL: 'institucional', DEMO: 'demo' };

  // Credenciales y configuración de cada modalidad en claves separadas: el PIN propio
  // (cj_user/cj_token, ya existentes) nunca se mezcla con la configuración institucional,
  // y viceversa — así no hay manera de que un dato de un servidor termine en el otro.
  // En el navegador usa el localStorage real; en las pruebas de Node (sin DOM) cae a un
  // almacén en memoria del mismo módulo, solo para que esta lógica se pueda probar sola.
  const memoria = {};
  const LS = typeof localStorage !== 'undefined' ? localStorage : { getItem: (k) => (k in memoria ? memoria[k] : null), setItem: (k, v) => { memoria[k] = v; }, removeItem: (k) => { delete memoria[k]; } };
  const get = (k) => { try { return LS.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { LS.setItem(k, v); } catch {} };
  const del = (k) => { try { LS.removeItem(k); } catch {} };

  const modoActual = () => get('cj_modo') || MODOS.PROPIO;
  const setModo = (m) => set('cj_modo', m);

  const institucional = () => ({
    url: get('cj_inst_url') || '', puerto: get('cj_inst_puerto') || '',
    perfil: get('cj_inst_perfil') || '', auth: get('cj_inst_auth') || '',
    ultimaComprobacion: get('cj_inst_ultima') || null, compatibilidad: get('cj_inst_compat') || null,
  });
  const guardarInstitucional = (datos) => {
    for (const [k, campo] of [['url', 'cj_inst_url'], ['puerto', 'cj_inst_puerto'], ['perfil', 'cj_inst_perfil'], ['auth', 'cj_inst_auth']]) {
      if (datos[k] != null) set(campo, String(datos[k]));
    }
  };
  const registrarResultadoInstitucional = (resultado) => {
    set('cj_inst_ultima', new Date().toISOString());
    set('cj_inst_compat', resultado.compatible ? 'si' : 'no');
  };

  // Catálogo de categorías de diagnóstico: cada una con su descripción y una solución posible.
  // "indeterminado" es una categoría legítima, no un error del diagnóstico: hay causas que
  // fetch() del navegador no puede distinguir entre sí (ver nota arriba).
  const CATEGORIAS = {
    url_invalida: { titulo: 'Dirección inválida', solucion: 'Revisá que la dirección tenga el formato correcto (ej. https://10.0.0.5:4000).' },
    timeout: { titulo: 'Tiempo de espera agotado', solucion: 'El servidor no respondió a tiempo. Puede estar apagado, muy lejos en la red, o el puerto bloqueado por un firewall.' },
    red_indeterminada: { titulo: 'No se pudo conectar (causa no determinable desde la app)', solucion: 'Puede ser: la dirección no existe (DNS), el servidor rechazó la conexión, el puerto está cerrado, el certificado HTTPS no es válido, o hay una restricción de red (CORS/firewall/VLAN). El navegador no distingue estos casos entre sí; probá primero desde la red del sanatorio y confirmá la dirección con Sistemas.' },
    http_400: { titulo: 'El servidor respondió 400 (solicitud incorrecta)', solucion: 'Hay conexión. El servidor no entendió el pedido — puede que la ruta o el formato no coincidan con lo que espera esta app.' },
    http_401: { titulo: 'El servidor respondió 401 (no autenticado)', solucion: 'Hay conexión. Falta autenticarse o el método de autenticación no es el que espera el servidor.' },
    http_403: { titulo: 'El servidor respondió 403 (sin permiso)', solucion: 'Hay conexión. El servidor identificó el pedido pero lo rechazó por permisos.' },
    http_404: { titulo: 'El servidor respondió 404 (ruta no encontrada)', solucion: 'Hay conexión: el servidor existe y responde, pero esta ruta específica no existe ahí. Puede que el contrato de API sea distinto (servidor institucional con otro formato).' },
    http_405: { titulo: 'El servidor respondió 405 (método no permitido)', solucion: 'Hay conexión. La ruta existe pero no acepta este método HTTP — el contrato de API puede ser distinto al esperado.' },
    http_500: { titulo: 'El servidor respondió 500 (error interno)', solucion: 'Hay conexión. El servidor tuvo un error propio al procesar el pedido; no es un problema de la app ni de la red.' },
    http_502_503: { titulo: 'El servidor respondió 502/503 (no disponible)', solucion: 'Hay conexión con algo (probablemente un proxy), pero el servicio detrás no está disponible en este momento.' },
    http_otro: { titulo: 'El servidor respondió con un código inesperado', solucion: 'Hay conexión, pero la respuesta no es la esperada. Confirmá el contrato de API con el área correspondiente.' },
    formato_inesperado: { titulo: 'El servidor respondió, pero no en el formato esperado', solucion: 'Llegó una respuesta (por ejemplo una página HTML) en vez de los datos que esta app espera. Es un indicio de que el servidor es otro sistema con un contrato distinto — servidor accesible, pero API incompatible.' },
    api_incompatible: { titulo: 'Servidor accesible, pero API incompatible', solucion: 'El servidor respondió con datos, pero no con la forma que espera esta app. Hace falta el contrato oficial de esa API para adaptar el adaptador institucional.' },
    ok: { titulo: 'Conexión y API compatibles', solucion: '' },
  };

  /**
   * Prueba la conectividad y, si corresponde, la compatibilidad de una dirección.
   * No asume nada que `fetch()` no pueda confirmar: cuando el navegador no distingue la
   * causa exacta de un fallo de red, se informa como "red_indeterminada" en vez de adivinar.
   * `fetchImpl` es inyectable para poder probar esta función con respuestas simuladas.
   */
  async function diagnosticar(direccionBase, { timeoutMs = 8000, fetchImpl, path = '/health' } = {}) {
    const fetchFn = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    const inicio = Date.now();
    const v = UrlBuilder.validar(direccionBase, { permitirHttp: typeof window !== 'undefined' && window.CJ_HTTP });
    if (!v.valido) return { ok: false, conectividad: false, compatible: false, categoria: 'url_invalida', ...CATEGORIAS.url_invalida, mensaje: v.mensaje, tiempoMs: 0 };
    if (!fetchFn) return { ok: false, conectividad: null, compatible: null, categoria: 'red_indeterminada', ...CATEGORIAS.red_indeterminada, mensaje: 'No hay forma de hacer la petición en este entorno.', tiempoMs: 0 };

    const objetivo = UrlBuilder.urlApi(v.base, path);
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let resp;
    try {
      resp = await fetchFn(objetivo, ctrl ? { signal: ctrl.signal } : {});
    } catch (e) {
      const tiempoMs = Date.now() - inicio;
      if (e && e.name === 'AbortError') return { ok: false, conectividad: false, compatible: false, categoria: 'timeout', ...CATEGORIAS.timeout, objetivo, tiempoMs };
      // El navegador funde en un mismo error genérico: DNS, TLS, conexión rechazada y CORS. No se puede separar desde JS.
      return { ok: false, conectividad: false, compatible: false, categoria: 'red_indeterminada', ...CATEGORIAS.red_indeterminada, objetivo, tiempoMs, detalleTecnico: e && e.message };
    } finally { if (timer) clearTimeout(timer); }
    const tiempoMs = Date.now() - inicio;

    if (!resp.ok) {
      const cat = ({ 400: 'http_400', 401: 'http_401', 403: 'http_403', 404: 'http_404', 405: 'http_405', 500: 'http_500', 502: 'http_502_503', 503: 'http_502_503' })[resp.status] || 'http_otro';
      return { ok: false, conectividad: true, compatible: false, categoria: cat, ...CATEGORIAS[cat], objetivo, tiempoMs, codigoHttp: resp.status };
    }
    let texto; try { texto = await resp.text(); } catch { texto = ''; }
    let datos; try { datos = JSON.parse(texto); } catch { return { ok: false, conectividad: true, compatible: false, categoria: 'formato_inesperado', ...CATEGORIAS.formato_inesperado, objetivo, tiempoMs, codigoHttp: resp.status }; }
    if (!datos || datos.ok !== true) return { ok: false, conectividad: true, compatible: false, categoria: 'api_incompatible', ...CATEGORIAS.api_incompatible, objetivo, tiempoMs, codigoHttp: resp.status, datos };
    return { ok: true, conectividad: true, compatible: true, categoria: 'ok', ...CATEGORIAS.ok, objetivo, tiempoMs, codigoHttp: resp.status, modo: datos.modo };
  }

  /** Arma el texto de diagnóstico para copiar — sin PIN, token, datos de pacientes ni información clínica. */
  function textoDiagnostico(resultado, { modo, direccion }) {
    const l = [];
    l.push('Diagnóstico de conexión — Camilleros Juncal');
    l.push(`Modalidad: ${modo}`); l.push(`Dirección: ${direccion || '(sin configurar)'}`);
    l.push(`Conectividad: ${resultado.conectividad == null ? 'indeterminada' : resultado.conectividad ? 'sí' : 'no'}`);
    l.push(`Compatibilidad: ${resultado.compatible == null ? 'indeterminada' : resultado.compatible ? 'sí' : 'no'}`);
    if (resultado.codigoHttp) l.push(`Código HTTP: ${resultado.codigoHttp}`);
    l.push(`Tiempo de respuesta: ${resultado.tiempoMs} ms`);
    l.push(`Categoría: ${resultado.categoria}`); l.push(`Descripción: ${resultado.titulo}`);
    if (resultado.solucion) l.push(`Posible solución: ${resultado.solucion}`);
    return l.join('\n');
  }

  const api = { MODOS, modoActual, setModo, institucional, guardarInstitucional, registrarResultadoInstitucional, diagnosticar, textoDiagnostico, CATEGORIAS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
if (typeof window !== 'undefined') window.Conexion = Conexion;
