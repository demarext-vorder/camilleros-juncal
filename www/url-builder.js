'use strict';
/* Camilleros Juncal — constructor centralizado de URL (Fase 2.2).
   Antes, la app armaba las direcciones a mano en varios lugares (`S.server + '/api' + path`,
   `fetch(v + '/api/health')`, la URL del WebSocket), así que si alguien cargaba una dirección
   que ya terminaba en "/api" (como la candidata de producción del sanatorio,
   ".../camillerosapi/api"), terminaba pidiendo ".../camillerosapi/api/api/health" y fallaba
   siempre, con un mensaje genérico de "no se pudo conectar" que no decía por qué.
   Este módulo es el único lugar que arma direcciones a partir de lo que el usuario escribe. */
const UrlBuilder = (() => {
  /** Saca barras finales (una o varias). */
  const sinBarraFinal = (s) => s.replace(/\/+$/, '');

  /**
   * Normaliza la dirección base del servidor que escribió el usuario.
   * - Quita espacios y barras finales.
   * - Si termina en "/api" (con mayúsculas/minúsculas, con o sin barra final), lo saca:
   *   esa parte la agrega siempre `urlApi()`, así no importa si el usuario la escribió o no.
   * - No toca ningún otro subdirectorio (ej. "/camillerosapi" se conserva tal cual).
   * Devuelve { ok:true, base, url:URL } o { ok:false, motivo }.
   */
  function normalizarBase(entrada) {
    const texto = sinBarraFinal(String(entrada ?? '').trim());
    if (!texto) return { ok: false, motivo: 'vacia' };
    let url;
    try { url = new URL(texto); } catch { return { ok: false, motivo: 'formato_invalido' }; }
    if (!/^https?:$/.test(url.protocol)) return { ok: false, motivo: 'protocolo_invalido' };
    if (!url.hostname) return { ok: false, motivo: 'sin_dominio' };
    // Reconstruye sin query/hash (no tienen sentido en una dirección base) y sin barra final.
    let base = sinBarraFinal(`${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}`);
    base = base.replace(/\/api$/i, ''); // evita la duplicación de "/api" sin tocar otros subdirectorios
    return { ok: true, base, esIp: /^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) };
  }

  /** Valida sin construir nada; útil para la pantalla antes de guardar. */
  function validar(entrada, { permitirHttp = false } = {}) {
    const r = normalizarBase(entrada);
    if (!r.ok) {
      const mensajes = {
        vacia: 'Escribí una dirección.',
        formato_invalido: 'Esa dirección no tiene un formato válido (ej. https://10.0.0.5:4000 o https://servidor.sanatorio.com.ar/api).',
        protocolo_invalido: 'La dirección debe empezar con http:// o https://.',
        sin_dominio: 'Falta el dominio o la IP del servidor.',
      };
      return { valido: false, motivo: r.motivo, mensaje: mensajes[r.motivo] || 'Dirección inválida.' };
    }
    if (!permitirHttp && !r.base.startsWith('https://')) return { valido: false, motivo: 'https_requerido', mensaje: 'La dirección debe empezar con https:// (conexión segura) en un dispositivo real.' };
    return { valido: true, base: r.base, esIp: r.esIp };
  }

  /** URL base de la API REST (siempre con "/api" una sola vez, sin importar cómo se haya escrito la base). */
  function urlApi(baseNormalizada, path = '') {
    const p = path ? (path.startsWith('/') ? path : `/${path}`) : '';
    return `${sinBarraFinal(baseNormalizada)}/api${p}`;
  }

  /** URL del servidor "tal cual" (sin "/api"), para health-checks genéricos o mostrar al usuario. */
  function urlServidor(baseNormalizada, path = '') {
    const p = path ? (path.startsWith('/') ? path : `/${path}`) : '';
    return `${sinBarraFinal(baseNormalizada)}${p}`;
  }

  /** URL de WebSocket: mismo host/puerto/base que el servidor, con http→ws y https→wss.
      `normalizarBase` siempre deja el protocolo en minúscula (lo hace el propio `URL` del navegador). */
  function urlWs(baseNormalizada, path = '/ws') {
    const p = path.startsWith('/') ? path : `/${path}`;
    return `${sinBarraFinal(baseNormalizada).replace(/^http/, 'ws')}${p}`;
  }

  const api = { normalizarBase, validar, urlApi, urlServidor, urlWs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; // para las pruebas con Node
  return api;
})();
if (typeof window !== 'undefined') window.UrlBuilder = UrlBuilder;
