'use strict';
/** Rutas de traslados: ciclo de vida con máquina de estados (estados.js) y circuito configurable por tipo de traslado. */
const E = require('./estados');
const V = require('./vistas');

const MIN = 60000;
module.exports = function rutasTraslados(app, { db, seg, ws, cfg, auth, err, tx, entero, txt, norm, push }) {
  const ev = seg.evento;
  const SQL_TR = `SELECT t.*, p.nombre AS paciente, p.dni, p.historia, p.cama, p.sector AS paciente_sector,
    p.aislamiento, p.oxigeno, p.movilidad, l.nombre AS destino, l.codigo AS destino_codigo,
    c.nombre AS camillero, e.nombre AS emisor, mt.nombre AS medio_transporte, tt.codigo AS tipo_codigo, tt.nombre AS tipo_traslado, tt.pasos AS tipo_pasos,
    mt.codigo AS medio_codigo, mt.requiere_validacion AS medio_valida, lo.codigo AS origen_codigo
    FROM traslados t JOIN pacientes p ON p.id=t.paciente_id JOIN lugares l ON l.id=t.destino_id
    LEFT JOIN usuarios c ON c.id=t.camillero_id LEFT JOIN usuarios e ON e.id=t.emitido_por
    LEFT JOIN medios_transporte mt ON mt.id=t.medio_transporte_id LEFT JOIN tipos_traslado tt ON tt.id=t.tipo_traslado_id
    LEFT JOIN lugares lo ON lo.id=t.origen_lugar_id`;
  const VIVOS = "('EMITIDA','ACEPTADA','EN_TRASLADO','POSTERGADA')";

  /* ---------- circuito configurable ---------- */
  const pasosCfg = (t) => { try { return new Set(JSON.parse(t.tipo_pasos || '["paciente"]')); } catch { return new Set(['paciente']); } };
  /** Pasos del circuito de este traslado, en orden, y cuáles están hechos. */
  function circuito(t) {
    const cfgp = pasosCfg(t);
    const hechos = new Set(db.prepare('SELECT paso FROM traslado_pasos WHERE traslado_id=?').all(t.id).map((x) => x.paso));
    const accs = db.prepare(`SELECT a.id,a.nombre,a.requiere_verificacion,x.verificado_en FROM traslado_accesorios x JOIN accesorios_cuidados a ON a.id=x.accesorio_id
      WHERE x.traslado_id=? ORDER BY a.nombre`).all(t.id);
    const pasos = [];
    if (cfgp.has('medio') && t.medio_transporte_id && t.medio_valida) pasos.push({ k: 'medio', etiqueta: `Verificar ${t.medio_transporte}`, hecho: hechos.has('medio') });
    if (cfgp.has('origen') && t.origen_lugar_id) pasos.push({ k: 'origen', etiqueta: 'Escanear el QR del origen', hecho: hechos.has('origen') });
    pasos.push({ k: 'paciente', etiqueta: 'Escanear la pulsera del paciente', hecho: hechos.has('paciente') });
    const obligatorios = cfgp.has('accesorios') ? accs.filter((a) => a.requiere_verificacion) : [];
    if (obligatorios.length) pasos.push({ k: 'accesorios', etiqueta: 'Verificar accesorios y requerimientos', hecho: obligatorios.every((a) => a.verificado_en) });
    return { pasos, recepcion: cfgp.has('recepcion'), hechos, accs };
  }
  const proximoPaso = (c) => (c.pasos.find((p) => !p.hecho) || {}).k || null;

  /** Vista completa (con destinos, accesorios, circuito, pausas y tiempos) de un traslado. Sin códigos QR. */
  function enr(t) {
    if (!t) return t;
    const ds = db.prepare('SELECT d.orden,d.estado,d.es_retorno,l.nombre FROM traslado_destinos d JOIN lugares l ON l.id=d.lugar_id WHERE d.traslado_id=? ORDER BY d.orden').all(t.id);
    t.destinos = ds.map((d) => ({ orden: d.orden, nombre: d.nombre, estado: d.estado, es_retorno: !!d.es_retorno }));
    t.destinos_total = ds.length || 1;
    t.destino_num = Math.min(ds.filter((d) => d.estado === 'VERIFICADO').length + 1, t.destinos_total);
    const c = circuito(t);
    t.accesorios = c.accs.map((a) => ({ id: a.id, nombre: a.nombre, requiere_verificacion: !!a.requiere_verificacion, verificado: !!a.verificado_en }));
    t.pasos = c.pasos; t.proximo_paso = E.ANTES_DE_RETIRAR.includes(t.fase) || t.fase === 'PAUSADO' || t.fase === 'DEMORADO' ? proximoPaso(c) : null;
    t.requiere_recepcion = c.recepcion;
    t.pausa_activa = db.prepare(`SELECT p.inicio, p.tipo, m.nombre AS motivo FROM traslado_pausas p JOIN motivos_pausa m ON m.id=p.motivo_id
      WHERE p.traslado_id=? AND p.fin IS NULL`).get(t.id) || null;
    t.ida_y_vuelta = !!t.ida_y_vuelta;
    const ms = (iso) => (iso ? Date.parse(iso) : null), ahora = Date.now();
    const dif = (a, b) => (a != null && b != null ? Math.max(0, Math.round((b - a) / 1000)) : null);
    const espera = (t.pausa_acumulada_seg || 0) + (t.pausa_activa ? dif(ms(t.pausa_activa.inicio), ahora) : 0);
    const fin = ms(t.completado_en);
    t.respuesta_seg = dif(ms(t.emitido_en), ms(t.aceptado_en));          // emisión → aceptación
    t.desplazamiento_seg = dif(ms(t.aceptado_en), ms(t.retirado_en));    // aceptación → paciente retirado
    t.espera_seg = espera;                                                // pausas y demoras
    t.total_seg = dif(ms(t.emitido_en), fin ?? (['COMPLETADA', 'CANCELADA'].includes(t.estado) ? null : ahora));
    t.efectivo_seg = t.retirado_en && fin ? Math.max(0, dif(ms(t.retirado_en), fin) - espera) : null;
    const umbral = { PENDIENTE: cfg.DEMORA_PEND_MIN, ASIGNADO: cfg.DEMORA_PEND_MIN };
    const lim = (umbral[t.fase] ?? (E.ANTES_DE_RETIRAR.includes(t.fase) ? cfg.DEMORA_ASIG_MIN : E.EN_MOVIMIENTO.includes(t.fase) ? cfg.DEMORA_TRAS_MIN : null));
    t.alerta_demora = !!lim && ahora - Date.parse(t.fase_desde || t.emitido_en) > lim * MIN;
    return t;
  }
  const getTraslado = (id) => enr(db.prepare(`${SQL_TR} WHERE t.id=?`).get(id));
  const crudo = (id) => db.prepare('SELECT * FROM traslados WHERE id=?').get(id); // fila para mover()
  const seguro = (fn) => (req, res) => { try { return fn(req, res); } catch (e) { if (e.http) return err(res, e.http, e.message, { codigo: e.codigo }); throw e; } };
  const duenio = (req, t) => t && t.camillero_id === req.user.id;
  const emitir = (tipo, id, extra) => { const t = getTraslado(id); ws.emitir(tipo, t, extra); if (tipo === 'nueva' && push && t) push.alNuevo(t).catch(() => {}); };

  /* ---------- listado y emisión ---------- */
  app.get('/api/traslados', auth(), (req, res) => {
    const u = req.user, hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    let rows;
    if (u.rol === 'camillero') {
      rows = req.query.historial
        ? db.prepare(`${SQL_TR} WHERE t.camillero_id=? AND t.estado='COMPLETADA' ORDER BY t.completado_en DESC LIMIT 30`).all(u.id)
        : db.prepare(`${SQL_TR} WHERE (t.fase IN ('PENDIENTE','ASIGNADO') AND ?=1 AND (t.asignado_a IS NULL OR t.asignado_a=?))
            OR (t.camillero_id=? AND t.estado IN ('ACEPTADA','EN_TRASLADO')) ORDER BY (t.prioridad='urgente') DESC, t.emitido_en`).all(u.en_turno ? 1 : 0, u.id, u.id);
    } else {
      rows = db.prepare(`${SQL_TR} WHERE t.estado IN ${VIVOS} OR t.emitido_en >= ?
        ORDER BY (t.estado IN ${VIVOS}) DESC, t.emitido_en DESC LIMIT 100`).all(hoy.toISOString());
    }
    res.json(rows.map((t) => V.para(u, enr(t))));
  });

  app.post('/api/traslados', auth('conmutador', 'admin'), (req, res) => {
    const b = req.body || {};
    const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(entero(b.paciente_id));
    const idsDestino = (Array.isArray(b.destinos) && b.destinos.length ? b.destinos : [b.destino_id]).map(entero);
    if (!p || !idsDestino.length || idsDestino.length > 6 || idsDestino.some((x) => !x)) return err(res, 400, 'Paciente o destino inválido');
    const lugares = idsDestino.map((id) => db.prepare('SELECT * FROM lugares WHERE id=? AND activo=1').get(id));
    if (lugares.some((l) => !l)) return err(res, 400, 'Paciente o destino inválido');
    if (lugares.some((l, i) => i > 0 && l.id === lugares[i - 1].id)) return err(res, 400, 'Dos destinos consecutivos no pueden ser el mismo lugar');
    const ida = b.ida_y_vuelta === true;
    let retorno = null;
    if (ida) { retorno = db.prepare('SELECT * FROM lugares WHERE id=? AND activo=1').get(entero(b.origen_lugar_id)); if (!retorno) return err(res, 400, 'Para un traslado de ida y vuelta indicá el lugar de origen al que se vuelve'); }
    let origenLugar = retorno;
    if (!origenLugar && b.origen_lugar_id) { origenLugar = db.prepare('SELECT * FROM lugares WHERE id=? AND activo=1').get(entero(b.origen_lugar_id)); if (!origenLugar) return err(res, 400, 'Lugar de origen inválido'); }
    let medio = null;
    if (b.medio_transporte_id !== undefined && b.medio_transporte_id !== null) { medio = db.prepare('SELECT * FROM medios_transporte WHERE id=? AND activo=1').get(entero(b.medio_transporte_id)); if (!medio) return err(res, 400, 'Medio de transporte inválido'); }
    const accs = [...new Set((Array.isArray(b.accesorios) ? b.accesorios : []).map(entero))];
    if (accs.length > 10 || accs.some((x) => !x || !db.prepare('SELECT 1 FROM accesorios_cuidados WHERE id=? AND activo=1').get(x))) return err(res, 400, 'Accesorio inválido');
    const tipo = b.tipo_traslado_id === undefined ? db.prepare("SELECT * FROM tipos_traslado WHERE codigo='SIMPLE'").get() : db.prepare('SELECT * FROM tipos_traslado WHERE id=? AND activo=1').get(entero(b.tipo_traslado_id));
    if (!tipo) return err(res, 400, 'Tipo de traslado inválido');
    let asignado = null;
    if (b.asignado_a !== undefined && b.asignado_a !== null) {
      asignado = db.prepare("SELECT id,nombre FROM usuarios WHERE id=? AND rol='camillero' AND activo=1").get(entero(b.asignado_a));
      if (!asignado) return err(res, 400, 'Camillero inválido');
    }
    const out = tx(() => {
      if (db.prepare(`SELECT 1 FROM traslados WHERE paciente_id=? AND estado IN ${VIVOS}`).get(p.id)) return { code: 409, error: 'Ese paciente ya tiene un traslado en curso' };
      const ahora = seg.ahora();
      const r = db.prepare(`INSERT INTO traslados (paciente_id,origen,destino_id,prioridad,requisitos,nota_emision,emitido_por,emitido_en,medio_transporte_id,ida_y_vuelta,origen_lugar_id,
        fase,fase_desde,tipo_traslado_id,asignado_a) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(p.id, txt(b.origen, 80) || [p.sector, p.cama].filter(Boolean).join(' · '), lugares[0].id,
        b.prioridad === 'urgente' ? 'urgente' : 'normal', txt(b.requisitos, 200), txt(b.nota, 300), req.user.id, ahora, medio ? medio.id : null, ida ? 1 : 0, origenLugar ? origenLugar.id : null,
        asignado ? 'ASIGNADO' : 'PENDIENTE', ahora, tipo.id, asignado ? asignado.id : null);
      const id = Number(r.lastInsertRowid);
      const D = db.prepare('INSERT INTO traslado_destinos (traslado_id,orden,lugar_id,es_retorno) VALUES (?,?,?,?)');
      lugares.forEach((l, i) => D.run(id, i + 1, l.id, 0));
      if (retorno) D.run(id, lugares.length + 1, retorno.id, 1);
      for (const a of accs) db.prepare('INSERT INTO traslado_accesorios (traslado_id,accesorio_id) VALUES (?,?)').run(id, a);
      ev(id, req.user.nombre, 'EMITIDA', `${txt(b.nota, 300)}${asignado ? ` · asignado a ${asignado.nombre}` : ''}`.replace(/^ · /, '')); return { id };
    });
    if (out.error) return err(res, out.code, out.error);
    emitir('nueva', out.id); res.json(V.para(req.user, getTraslado(out.id)));
  });

  /* ---------- toma, devolución y reasignación ---------- */
  app.post('/api/traslados/:id/aceptar', auth('camillero'), seguro((req, res) => {
    const u = req.user, id = entero(req.params.id);
    if (!u.en_turno) return err(res, 409, 'Activá "En turno" para aceptar traslados');
    const out = tx(() => {
      if (db.prepare(`SELECT 1 FROM traslados WHERE camillero_id=? AND estado IN ('ACEPTADA','EN_TRASLADO')`).get(u.id)) return { code: 409, error: 'Ya tenés un traslado en curso' };
      const t = id && crudo(id);
      if (!t || !['PENDIENTE', 'ASIGNADO'].includes(t.fase)) return { code: 409, error: 'Otro camillero ya tomó este traslado' };
      if (t.asignado_a && t.asignado_a !== u.id) return { code: 409, error: 'Este traslado fue asignado a otro camillero' };
      E.mover(db, t, 'ACEPTADO', seg.ahora(), { camillero_id: u.id, aceptado_en: seg.ahora() });
      ev(id, u.nombre, 'ACEPTADA'); return { ok: true };
    });
    if (!out.ok) return err(res, out.code, out.error);
    emitir('actualizada', id); res.json(V.para(u, getTraslado(id)));
  }));

  app.post('/api/traslados/:id/en-camino', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!duenio(req, t)) return err(res, 409, 'Traslado no disponible');
    E.mover(db, t, 'EN_CAMINO_ORIGEN', seg.ahora()); ev(id, req.user.nombre, 'EN_CAMINO_ORIGEN');
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));

  app.post('/api/traslados/:id/liberar', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!duenio(req, t) || !E.ANTES_DE_RETIRAR.includes(t.fase)) return err(res, 409, 'No se puede devolver (ya retiraste al paciente o no es tuyo)');
    tx(() => { E.mover(db, t, 'PENDIENTE', seg.ahora(), { camillero_id: null, aceptado_en: null, asignado_a: null }); db.prepare('DELETE FROM traslado_pasos WHERE traslado_id=?').run(id); });
    ev(id, req.user.nombre, 'DEVUELTA', txt(req.body?.motivo, 200));
    emitir('nueva', id, { devuelta: true }); res.json(V.para(req.user, getTraslado(id)));
  }));

  app.post('/api/traslados/:id/asignar', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!t || !['PENDIENTE', 'ASIGNADO'].includes(t.fase)) return err(res, 409, 'Solo se asigna un traslado pendiente');
    const cam = req.body?.camillero_id == null ? null : db.prepare("SELECT id,nombre FROM usuarios WHERE id=? AND rol='camillero' AND activo=1").get(entero(req.body.camillero_id));
    if (req.body?.camillero_id != null && !cam) return err(res, 400, 'Camillero inválido');
    if (!cam && t.fase === 'PENDIENTE') return res.json(V.para(req.user, getTraslado(id))); // ya estaba sin asignar: no hay nada que cambiar
    E.mover(db, t, cam ? 'ASIGNADO' : 'PENDIENTE', seg.ahora(), { asignado_a: cam ? cam.id : null });
    ev(id, req.user.nombre, cam ? 'ASIGNADO' : 'ASIGNACION_QUITADA', cam ? cam.nombre : null);
    emitir('nueva', id, { reasignada: true }); res.json(V.para(req.user, getTraslado(id)));
  }));
  // Transferencia de responsabilidad: para cuando el paciente YA está retirado (o en pausa/demora) y el
  // camillero en curso no puede continuar (emergencia, fin de turno forzado, etc.). A diferencia de
  // reasignar, no reinicia el circuito: conserva los pasos ya verificados. La autoriza el conmutador y
  // queda auditada con motivo obligatorio.
  app.post('/api/traslados/:id/transferir-responsabilidad', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id), motivo = txt(req.body?.motivo, 200);
    if (!t || E.TERMINALES.includes(t.fase) || ['PENDIENTE', 'ASIGNADO'].includes(t.fase)) return err(res, 409, 'Este traslado no tiene un responsable para transferir');
    if (motivo.length < 3) return err(res, 400, 'Indicá el motivo de la transferencia');
    const cam = db.prepare("SELECT id,nombre FROM usuarios WHERE id=? AND rol='camillero' AND activo=1 AND en_turno=1").get(entero(req.body?.camillero_id));
    if (!cam) return err(res, 400, 'Elegí un camillero en turno');
    if (cam.id === t.camillero_id) return err(res, 400, 'Ya es el responsable actual');
    const anterior = t.camillero_id;
    const r = db.prepare('UPDATE traslados SET camillero_id=? WHERE id=? AND fase=?').run(cam.id, id, t.fase);
    if (r.changes === 0) return err(res, 409, 'El traslado cambió mientras lo operabas. Actualizá e intentá de nuevo.', { codigo: 'CONCURRENCIA' });
    ev(id, req.user.nombre, 'RESPONSABILIDAD_TRANSFERIDA', `${motivo} · a ${cam.nombre}`);
    seg.audit('TRASLADO_TRANSFERIDO', req.user.id, `traslado ${id}: ${anterior} → ${cam.id} (${motivo})`, req.ip);
    emitir('actualizada', id); emitir('nueva', id, { transferida: true }); res.json(V.para(req.user, getTraslado(id)));
  }));
  // Reasignar solo es seguro mientras NO se verificó al paciente.
  app.post('/api/traslados/:id/reasignar', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!t || !['ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO'].includes(t.fase)) return err(res, 409, 'No es seguro reasignar: el camillero ya tiene al paciente o el traslado no está aceptado', { codigo: 'REASIGNACION_INSEGURA' });
    const cam = db.prepare("SELECT id,nombre FROM usuarios WHERE id=? AND rol='camillero' AND activo=1").get(entero(req.body?.camillero_id));
    if (!cam) return err(res, 400, 'Camillero inválido');
    const anterior = t.camillero_id;
    tx(() => { E.mover(db, t, 'ASIGNADO', seg.ahora(), { camillero_id: null, aceptado_en: null, asignado_a: cam.id }); db.prepare('DELETE FROM traslado_pasos WHERE traslado_id=?').run(id); });
    ev(id, req.user.nombre, 'REASIGNADO', `a ${cam.nombre}`); seg.audit('TRASLADO_REASIGNADO', req.user.id, `traslado ${id}: ${anterior} → ${cam.id}`, req.ip);
    emitir('actualizada', id); emitir('nueva', id, { reasignada: true }); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/postergar', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id), motivo = txt(req.body?.motivo, 200);
    if (!t || !['PENDIENTE', 'ASIGNADO'].includes(t.fase)) return err(res, 409, 'Solo se posterga un traslado que nadie aceptó');
    if (motivo.length < 3) return err(res, 400, 'Indicá el motivo');
    E.mover(db, t, 'POSTERGADO', seg.ahora(), { postergado_motivo: motivo, asignado_a: null }); ev(id, req.user.nombre, 'POSTERGADO', motivo);
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/reactivar', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!t || t.fase !== 'POSTERGADO') return err(res, 409, 'El traslado no está postergado');
    E.mover(db, t, 'PENDIENTE', seg.ahora(), { postergado_motivo: null }); ev(id, req.user.nombre, 'REACTIVADO');
    emitir('nueva', id); res.json(V.para(req.user, getTraslado(id)));
  }));

  /* ---------- verificaciones (circuito) ---------- */
  /** Coincidencia EXACTA con la pulsera ("<pulsera>" o "PAC:<pulsera>"); sin fragmentos, DNI ni historia; ambiguas rechazadas. */
  function verificarPulsera(codigo) {
    const raw = norm(codigo);
    if (!raw || raw.length > 64 || !/^[A-Z0-9:_.\-]+$/.test(raw)) return { error: 'FORMATO' };
    const val = raw.startsWith('PAC:') ? raw.slice(4) : raw;
    if (!val) return { error: 'FORMATO' };
    const filas = db.prepare('SELECT * FROM pacientes WHERE UPPER(pulsera)=? LIMIT 2').all(val);
    if (filas.length === 0) return { error: 'NO_RECONOCIDA' };
    if (filas.length > 1) return { error: 'AMBIGUA' };
    return { paciente: filas[0] };
  }
  const MSG_PULSERA = { FORMATO: 'Código con formato no válido. Escaneá la pulsera de nuevo.', NO_RECONOCIDA: 'Pulsera no reconocida. Probá de nuevo.',
    AMBIGUA: 'La pulsera coincide con más de un paciente. No retires al paciente y avisá al conmutador.' };

  function verificarPaso(req, res, paso) {
    const id = entero(req.params.id), t0 = id && db.prepare(`${SQL_TR} WHERE t.id=?`).get(id);
    if (!duenio(req, t0) || !E.ANTES_DE_RETIRAR.includes(t0.fase) || (paso === 'paciente' && t0.fase === 'PACIENTE_VERIFICADO')) return err(res, 409, 'Traslado no disponible para esta verificación');
    const c = circuito(t0), p = c.pasos.find((x) => x.k === paso);
    if (!p) return err(res, 400, 'Este traslado no requiere ese paso');
    if (p.hecho) return err(res, 409, 'Ese paso ya fue verificado');
    const previo = c.pasos.find((x) => !x.hecho && x.k !== 'accesorios');
    if (previo && previo.k !== paso) return err(res, 409, `Primero: ${previo.etiqueta.toLowerCase()}`, { codigo: 'ORDEN', proximo_paso: previo.k });
    const manual = req.body?.manual === true, motivoManual = txt(req.body?.motivo_manual, 200);
    if (manual && motivoManual.length < 5) return err(res, 400, 'El ingreso manual es excepcional: indicá el motivo (por ejemplo, la cámara no lee la pulsera).', { codigo: 'MOTIVO_MANUAL' });
    const cod = norm(req.body?.codigo);
    let detalle = null;
    if (paso === 'paciente') {
      const v = verificarPulsera(req.body?.codigo);
      if (v.error) { ev(id, req.user.nombre, 'PULSERA_RECHAZADA', v.error); return err(res, v.error === 'NO_RECONOCIDA' ? 404 : 409, MSG_PULSERA[v.error], { codigo: v.error }); }
      if (v.paciente.id !== t0.paciente_id) { ev(id, req.user.nombre, 'PACIENTE_INCORRECTO', null); return err(res, 409, '⚠ PACIENTE INCORRECTO: la pulsera no corresponde al paciente de esta orden. No lo retires.', { codigo: 'PACIENTE_INCORRECTO' }); }
    } else {
      const esperado = paso === 'medio' ? t0.medio_codigo : t0.origen_codigo;
      if (!cod || cod.length > 64 || cod !== norm(esperado)) { ev(id, req.user.nombre, `${paso.toUpperCase()}_RECHAZADO`, null); return err(res, 409, paso === 'medio' ? 'El código no corresponde al medio de transporte indicado.' : 'El QR no corresponde al origen indicado.'); }
    }
    if (manual) detalle = `manual: ${motivoManual}`;
    const ahora = seg.ahora();
    tx(() => {
      db.prepare('INSERT INTO traslado_pasos (traslado_id,paso,hecho_en,hecho_por,manual,detalle) VALUES (?,?,?,?,?,?)').run(id, paso, ahora, req.user.id, manual ? 1 : 0, detalle);
      const t = crudo(id);
      if (paso === 'origen') E.mover(db, t, 'ORIGEN_VERIFICADO', ahora);
      if (paso === 'paciente') {
        E.mover(db, t, 'PACIENTE_VERIFICADO', ahora, { paciente_verificado_en: ahora });
        if (!circuito(db.prepare(`${SQL_TR} WHERE t.id=?`).get(id)).pasos.some((x) => !x.hecho)) E.mover(db, crudo(id), 'EN_TRASLADO', ahora, { retirado_en: ahora });
      }
      ev(id, req.user.nombre, { medio: 'MEDIO_VERIFICADO', origen: 'ORIGEN_VERIFICADO', paciente: manual ? 'PACIENTE_VERIFICADO_MANUAL' : 'PACIENTE_VERIFICADO' }[paso], detalle);
    });
    if (manual) seg.audit('VERIFICACION_MANUAL', req.user.id, `traslado ${id} · ${paso} · ${motivoManual}`, req.ip);
    emitir('actualizada', id, manual ? { verificacion_manual: true } : {}); res.json(V.para(req.user, getTraslado(id)));
  }
  app.post('/api/traslados/:id/verificar', auth('camillero'), seguro((req, res) => {
    const paso = String(req.body?.paso || ''); if (!['medio', 'origen', 'paciente'].includes(paso)) return err(res, 400, 'Paso inválido');
    return verificarPaso(req, res, paso);
  }));
  app.post('/api/traslados/:id/retirar', auth('camillero'), seguro((req, res) => verificarPaso(req, res, 'paciente'))); // compatibilidad con la v1

  app.post('/api/traslados/:id/accesorios/:aid/verificar', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), aid = entero(req.params.aid), t = id && crudo(id);
    if (!duenio(req, t) || t.estado === 'COMPLETADA' || !['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)) return err(res, 409, 'No tenés un traslado activo');
    const a = aid && db.prepare(`SELECT a.* FROM traslado_accesorios x JOIN accesorios_cuidados a ON a.id=x.accesorio_id WHERE x.traslado_id=? AND a.id=?`).get(id, aid);
    if (!a) return err(res, 404, 'Ese accesorio no corresponde al traslado');
    if (t.fase === 'ACEPTADO' || t.fase === 'EN_CAMINO_ORIGEN' || t.fase === 'ORIGEN_VERIFICADO') return err(res, 409, 'Primero verificá al paciente', { codigo: 'ORDEN' });
    if (a.requiere_verificacion && norm(req.body?.codigo) !== norm(a.codigo)) { ev(id, req.user.nombre, 'ACCESORIO_RECHAZADO', a.nombre); return err(res, 409, `El código leído no corresponde a "${a.nombre}".`); }
    const ahora = seg.ahora();
    tx(() => {
      db.prepare('UPDATE traslado_accesorios SET verificado_en=?, verificado_por=? WHERE traslado_id=? AND accesorio_id=?').run(ahora, req.user.id, id, aid);
      ev(id, req.user.nombre, 'ACCESORIO_VERIFICADO', a.nombre);
      const t2 = crudo(id);
      if (t2.fase === 'PACIENTE_VERIFICADO' && !circuito(db.prepare(`${SQL_TR} WHERE t.id=?`).get(id)).pasos.some((x) => !x.hecho)) E.mover(db, t2, 'EN_TRASLADO', ahora, { retirado_en: ahora });
    });
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));

  /* ---------- destinos y recepción ---------- */
  // Cada destino se verifica por separado y en orden. Con el último se finaliza, o se pasa a la recepción si el circuito la exige.
  app.post('/api/traslados/:id/completar', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t0 = id && db.prepare(`${SQL_TR} WHERE t.id=?`).get(id);
    if (!duenio(req, t0) || t0.estado !== 'EN_TRASLADO') return err(res, 409, 'Traslado no está en curso');
    if (t0.fase === 'PAUSADO') return err(res, 409, 'El traslado está pausado: reanudalo antes de verificar el destino.', { codigo: 'PAUSADO' });
    if (!['EN_TRASLADO', 'REANUDADO', 'RETORNANDO', 'DEMORADO'].includes(t0.fase)) return err(res, 409, 'El traslado no está en camino a un destino', { codigo: 'FASE' });
    const cod = norm(req.body?.codigo);
    const actual = db.prepare(`SELECT d.*, l.codigo AS lcodigo FROM traslado_destinos d JOIN lugares l ON l.id=d.lugar_id WHERE d.traslado_id=? AND d.estado='PENDIENTE' ORDER BY d.orden LIMIT 1`).get(id);
    const esperado = actual ? actual.lcodigo : t0.destino_codigo;
    if (!cod || cod.length > 64 || cod !== norm(esperado)) {
      const otro = cod && cod.length <= 64 && db.prepare('SELECT nombre FROM lugares WHERE codigo=?').get(cod);
      ev(id, req.user.nombre, 'DESTINO_RECHAZADO', otro ? `leyó ${otro.nombre}` : 'código no reconocido');
      return err(res, 409, otro ? `⚠ Ese es el QR de "${otro.nombre}". El destino es "${t0.destino}".` : 'QR de destino no reconocido.');
    }
    const nota = txt(req.body?.nota, 500), c = circuito(t0);
    const siguiente = tx(() => {
      const ahora = seg.ahora(), t = crudo(id);
      if (actual) db.prepare(`UPDATE traslado_destinos SET estado='VERIFICADO', entrada_en=?, verificado_por=? WHERE id=?`).run(ahora, req.user.id, actual.id);
      const prox = actual && db.prepare(`SELECT d.lugar_id, d.es_retorno FROM traslado_destinos d WHERE d.traslado_id=? AND d.estado='PENDIENTE' ORDER BY d.orden LIMIT 1`).get(id);
      if (prox) {
        E.mover(db, t, prox.es_retorno ? 'RETORNANDO' : 'EN_TRASLADO', ahora, { destino_id: prox.lugar_id });
        ev(id, req.user.nombre, 'DESTINO_VERIFICADO', `${actual.orden}/${t0.destinos_total}${nota ? ' · ' + nota : ''}`); return true;
      }
      if (c.recepcion) { E.mover(db, t, 'EN_DESTINO', ahora, { llegada_en: ahora, nota_final: nota }); ev(id, req.user.nombre, 'LLEGADA', nota); return true; }
      E.mover(db, t, 'FINALIZADO', ahora, { completado_en: ahora, llegada_en: ahora, nota_final: nota }); ev(id, req.user.nombre, 'COMPLETADA', nota); return false;
    });
    emitir('actualizada', id, siguiente ? { destino_verificado: true } : {}); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/esperar-recepcion', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!duenio(req, t)) return err(res, 409, 'Traslado no disponible');
    E.mover(db, t, 'ESPERANDO_RECEPCION', seg.ahora()); ev(id, req.user.nombre, 'ESPERANDO_RECEPCION');
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/recepcion', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id), receptor = txt(req.body?.receptor, 80), nota = txt(req.body?.nota, 300);
    if (!duenio(req, t) || !['EN_DESTINO', 'ESPERANDO_RECEPCION'].includes(t.fase)) return err(res, 409, 'No hay una recepción pendiente en tu traslado');
    if (receptor.length < 3) return err(res, 400, 'Indicá quién recibió al paciente');
    const ahora = seg.ahora();
    tx(() => {
      db.prepare('INSERT OR REPLACE INTO traslado_pasos (traslado_id,paso,hecho_en,hecho_por,detalle) VALUES (?,?,?,?,?)').run(id, 'recepcion', ahora, req.user.id, receptor);
      E.mover(db, t, 'FINALIZADO', ahora, { completado_en: ahora, nota_final: [t.nota_final, nota].filter(Boolean).join(' · ').slice(0, 500) });
      ev(id, req.user.nombre, 'RECEPCION_REGISTRADA', `Recibió: ${receptor}${nota ? ' · ' + nota : ''}`);
    });
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));

  /* ---------- pausas y demoras ---------- */
  app.post('/api/traslados/:id/pausar', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!duenio(req, t) || !['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)) return err(res, 409, 'No tenés un traslado activo para pausar');
    if (E.SUSPENDIDAS.includes(t.fase)) return err(res, 409, 'El traslado ya está pausado o demorado');
    const m = db.prepare('SELECT * FROM motivos_pausa WHERE codigo=? AND activo=1').get(norm(req.body?.motivo));
    if (!m) return err(res, 400, 'Motivo inválido');
    const obs = txt(req.body?.observacion, 300);
    if (m.codigo === 'OTRO' && obs.length < 3) return err(res, 400, 'Describí el motivo');
    const demora = String(req.body?.tipo || '').toUpperCase() === 'DEMORA';
    tx(() => {
      E.mover(db, t, demora ? 'DEMORADO' : 'PAUSADO', seg.ahora());
      db.prepare('INSERT INTO traslado_pausas (traslado_id,camillero_id,motivo_id,inicio,observacion,tipo) VALUES (?,?,?,?,?,?)').run(id, req.user.id, m.id, seg.ahora(), obs || null, demora ? 'DEMORA' : 'PAUSA');
      ev(id, req.user.nombre, demora ? 'DEMORA_INFORMADA' : 'PAUSA_INICIADA', `${m.nombre}${obs ? ' · ' + obs : ''}`);
    });
    emitir('actualizada', id, { pausada: true }); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/reanudar', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!duenio(req, t) || !E.SUSPENDIDAS.includes(t.fase)) return err(res, 409, 'No hay una pausa para reanudar');
    const ahora = seg.ahora(), p = db.prepare('SELECT * FROM traslado_pausas WHERE traslado_id=? AND fin IS NULL').get(id);
    const dur = p ? Math.max(0, Math.round((Date.parse(ahora) - Date.parse(p.inicio)) / 1000)) : 0;
    tx(() => {
      if (p) db.prepare('UPDATE traslado_pausas SET fin=?, duracion_seg=? WHERE id=?').run(ahora, dur, p.id);
      db.prepare('UPDATE traslados SET pausa_acumulada_seg=pausa_acumulada_seg+? WHERE id=?').run(dur, id);
      E.mover(db, t, E.alReanudar(t.fase_previa), ahora);
      ev(id, req.user.nombre, 'PAUSA_FINALIZADA', `${dur} s`);
    });
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.get('/api/traslados/:id/pausas', auth('conmutador', 'admin'), (req, res) =>
    res.json(db.prepare(`SELECT p.id,p.tipo,p.inicio,p.fin,p.duracion_seg,p.observacion,m.nombre AS motivo,u.nombre AS camillero FROM traslado_pausas p
      JOIN motivos_pausa m ON m.id=p.motivo_id JOIN usuarios u ON u.id=p.camillero_id WHERE p.traslado_id=? ORDER BY p.id`).all(entero(req.params.id))));

  /* ---------- cancelación segura ---------- */
  // Antes de retirar al paciente: cancelación directa. Con el paciente retirado: solicitud → entrega confirmada por el camillero → recepción confirmada
  // por el conmutador. Solo un admin puede forzarla (motivo detallado, auditado).
  app.post('/api/traslados/:id/cancelar', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id), motivo = txt(req.body?.motivo, 300);
    if (!t || E.TERMINALES.includes(t.fase)) return err(res, 409, 'No se puede cancelar');
    const retirado = t.estado === 'EN_TRASLADO';
    if (retirado) {
      if (!(req.body?.forzar === true && req.user.rol === 'admin' && motivo.length >= 10))
        return err(res, 409, 'El paciente ya fue retirado: usá "Solicitar cancelación" para que el camillero confirme la entrega.', { codigo: 'PACIENTE_RETIRADO' });
      seg.audit('CANCELACION_FORZADA', req.user.id, `traslado ${id}: ${motivo}`, req.ip);
    }
    E.mover(db, t, 'CANCELADO', seg.ahora(), { motivo_cancelacion: motivo });
    ev(id, req.user.nombre, retirado ? 'CANCELADA_FORZADA' : 'CANCELADA', motivo);
    emitir('actualizada', id, { cancelada: true }); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/solicitar-cancelacion', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id), motivo = txt(req.body?.motivo, 300);
    if (!t || t.estado !== 'EN_TRASLADO') return err(res, 409, 'Solo aplica a traslados con el paciente ya retirado');
    if (motivo.length < 5) return err(res, 400, 'Indicá el motivo');
    db.prepare('UPDATE traslados SET cancelacion_solicitada_en=?, motivo_cancelacion=? WHERE id=?').run(seg.ahora(), motivo, id);
    ev(id, req.user.nombre, 'CANCELACION_SOLICITADA', motivo);
    emitir('actualizada', id, { cancelacion_solicitada: true }); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/resolver-cancelacion', auth('camillero'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id), nota = txt(req.body?.nota, 300);
    if (!duenio(req, t) || t.estado !== 'EN_TRASLADO' || !t.cancelacion_solicitada_en) return err(res, 409, 'No hay una cancelación pendiente en tu traslado');
    if (nota.length < 5) return err(res, 400, 'Indicá dónde y a quién quedó entregado el paciente');
    db.prepare('UPDATE traslados SET cancelacion_resuelta_en=?, nota_final=? WHERE id=?').run(seg.ahora(), nota, id);
    ev(id, req.user.nombre, 'ENTREGA_CONFIRMADA_POR_CAMILLERO', nota);
    emitir('actualizada', id); res.json(V.para(req.user, getTraslado(id)));
  }));
  app.post('/api/traslados/:id/confirmar-cancelacion', auth('conmutador', 'admin'), seguro((req, res) => {
    const id = entero(req.params.id), t = id && crudo(id);
    if (!t || t.estado !== 'EN_TRASLADO' || !t.cancelacion_resuelta_en) return err(res, 409, 'El camillero todavía no confirmó la entrega');
    E.mover(db, t, 'CANCELADO', seg.ahora()); ev(id, req.user.nombre, 'CANCELADA_CONFIRMADA', t.motivo_cancelacion);
    emitir('actualizada', id, { cancelada: true }); res.json(V.para(req.user, getTraslado(id)));
  }));

  app.get('/api/traslados/:id/eventos', auth('conmutador', 'admin'), (req, res) =>
    res.json(db.prepare('SELECT id,traslado_id,ts,usuario,tipo,detalle FROM eventos WHERE traslado_id=? ORDER BY id').all(entero(req.params.id))));

  return { getTraslado };
};
