'use strict';
/**
 * Adaptador hospitalario (importa pacientes internados desde un sistema externo).
 *  - DEMO y PROPIO: no se conecta a nada.
 *  - INTEGRACION: solo si HOSPITAL_HABILITADO=1 y hay HOSPITAL_URL. Por defecto está DESHABILITADO.
 * El contrato es PROPIO de esta app (docs/INTEGRACION-HOSPITALARIA.md): los nombres de campos del sistema real se
 * configuran con HOSPITAL_MAPEO cuando exista documentación oficial y credenciales legítimas. No se asume ningún endpoint real.
 */
const MAX_BYTES = 5 * 1024 * 1024, MAX_REGISTROS = 20000;
const CAMPOS = ['dni', 'nombre', 'historia', 'cama', 'sector', 'pulsera', 'aislamiento', 'oxigeno', 'movilidad', 'numero_admision', 'habitacion', 'piso'];

const camino = (obj, ruta) => String(ruta || '').split('.').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), obj);

module.exports = function crearAdaptador(cfg, { db, seg, upsert, log = console.log }) {
  const estado = { modo: cfg.MODO, habilitado: false, motivo: '', ultimo_intento: null, ultimo_ok: null, ultimo_error: null, recibidos: 0, importados: 0, descartados: 0, fallos_seguidos: 0 };
  let mapeo = { lista: 'pacientes' };
  for (const c of CAMPOS) mapeo[c] = c;
  let timer = null, enCurso = false;

  // ---- ¿Corresponde conectarse? ----
  if (cfg.MODO !== 'integracion') estado.motivo = `Modo ${cfg.MODO}: sin conexión externa`;
  else if (cfg.HOSPITAL_HABILITADO !== '1') estado.motivo = 'Integración deshabilitada (HOSPITAL_HABILITADO≠1)';
  else if (!cfg.HOSPITAL_URL) estado.motivo = 'Falta HOSPITAL_URL';
  else {
    let u; try { u = new URL(cfg.HOSPITAL_URL); } catch { u = null; }
    if (!u) estado.motivo = 'HOSPITAL_URL inválida';
    else if (u.protocol !== 'https:' && cfg.HOSPITAL_PERMITIR_HTTP !== '1') estado.motivo = 'HOSPITAL_URL debe ser https:// (HOSPITAL_PERMITIR_HTTP=1 solo para pruebas con un servidor simulado)';
    else {
      try { if (cfg.HOSPITAL_MAPEO) mapeo = { ...mapeo, ...JSON.parse(cfg.HOSPITAL_MAPEO) }; estado.habilitado = true; }
      catch { estado.motivo = 'HOSPITAL_MAPEO no es un JSON válido'; }
    }
  }

  /** Convierte un registro externo al formato interno y descarta lo inválido (nunca confía en el origen). */
  function normalizar(r) {
    if (!r || typeof r !== 'object') return null;
    const o = {}; for (const c of CAMPOS) o[c] = camino(r, mapeo[c]);
    const dni = String(o.dni ?? '').replace(/\D/g, ''), nombre = String(o.nombre ?? '').trim();
    if (dni.length < 6 || dni.length > 12 || !nombre) return null;
    return { ...o, dni, numeroAdmision: o.numero_admision };
  }

  async function traer() {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), cfg.HOSPITAL_TIMEOUT_MS);
    try {
      const h = { Accept: 'application/json' };
      if (cfg.HOSPITAL_TOKEN) h[cfg.HOSPITAL_HEADER_AUTH || 'Authorization'] = cfg.HOSPITAL_HEADER_AUTH ? cfg.HOSPITAL_TOKEN : `Bearer ${cfg.HOSPITAL_TOKEN}`;
      const r = await fetch(cfg.HOSPITAL_URL, { headers: h, signal: ctl.signal, redirect: 'error' });
      if (!r.ok) throw new Error(`El sistema respondió ${r.status}`);
      const largo = Number(r.headers.get('content-length') || 0); if (largo > MAX_BYTES) throw new Error('Respuesta demasiado grande');
      const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > MAX_BYTES) throw new Error('Respuesta demasiado grande');
      let j; try { j = JSON.parse(buf.toString('utf8')); } catch { throw new Error('Respuesta que no es JSON'); }
      const lista = Array.isArray(j) ? j : camino(j, mapeo.lista);
      if (!Array.isArray(lista)) throw new Error('La respuesta no contiene la lista de pacientes esperada');
      return lista.slice(0, MAX_REGISTROS);
    } finally { clearTimeout(t); }
  }

  /** Una sincronización. Nunca borra pacientes; no pisa la pulsera de un paciente con traslado activo (seguridad de identidad). */
  async function sincronizar(origen = 'programada') {
    if (!estado.habilitado) return { ok: false, motivo: estado.motivo };
    if (enCurso) return { ok: false, motivo: 'Ya hay una sincronización en curso' };
    enCurso = true; estado.ultimo_intento = new Date().toISOString();
    try {
      const crudos = await traer(), validos = crudos.map(normalizar).filter(Boolean);
      const activos = new Map(db.prepare("SELECT p.dni, p.pulsera FROM pacientes p JOIN traslados t ON t.paciente_id=p.id WHERE t.estado IN ('EMITIDA','ACEPTADA','EN_TRASLADO','POSTERGADA')").all().map((x) => [x.dni, x.pulsera]));
      let conflictos = 0;
      for (const v of validos) {
        if (activos.has(v.dni) && v.pulsera && String(v.pulsera).toUpperCase() !== String(activos.get(v.dni) || '').toUpperCase()) { v.pulsera = activos.get(v.dni); conflictos++; }
      }
      const n = upsert(validos);
      Object.assign(estado, { ultimo_ok: new Date().toISOString(), ultimo_error: null, recibidos: crudos.length, importados: n, descartados: crudos.length - validos.length, fallos_seguidos: 0 });
      seg.audit('INTEGRACION_SYNC', null, `${origen}: ${n} importados, ${estado.descartados} descartados${conflictos ? `, ${conflictos} pulseras no modificadas por traslado activo` : ''}`, null);
      return { ok: true, ...estado };
    } catch (e) {
      estado.ultimo_error = e.name === 'AbortError' ? 'Tiempo de espera agotado' : e.message; estado.fallos_seguidos++;
      seg.audit('INTEGRACION_ERROR', null, estado.ultimo_error, null); log(`[hospital] ${estado.ultimo_error}`);
      return { ok: false, motivo: estado.ultimo_error };
    } finally { enCurso = false; }
  }

  function iniciar() {
    if (!estado.habilitado) { log(`[hospital] ${estado.motivo}`); return; }
    const ciclo = async () => { await sincronizar(); const espera = Math.min(cfg.HOSPITAL_SYNC_MIN * 60000 * 2 ** Math.min(estado.fallos_seguidos, 4), 60 * 60000); timer = setTimeout(ciclo, espera); timer.unref(); };
    ciclo();
  }
  return { estado: () => ({ ...estado, url: estado.habilitado ? new URL(cfg.HOSPITAL_URL).origin : null }), sincronizar, iniciar, detener: () => clearTimeout(timer) };
};
