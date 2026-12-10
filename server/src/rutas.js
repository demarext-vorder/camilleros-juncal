'use strict';
const express = require('express');
const QRCode = require('qrcode');
const V = require('./vistas');
const E = require('./estados');

const norm = (s) => String(s ?? '').trim().toUpperCase();
const txt = (v, max) => String(v ?? '').trim().slice(0, max);
const entero = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null);

module.exports = function rutas(app, { db, seg, ws, cfg, backups }) {
  let getTraslado; // lo provee el módulo de traslados
  const push = require('./push')(db, cfg, (m) => console.log(m));
  const tx = (fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const pub = (u) => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol, en_turno: !!u.en_turno });
  const err = (res, code, msg, extra = {}) => res.status(code).json({ error: msg, ...extra });
  const ev = seg.evento;

  /* ---------- autenticación: solo cabecera Authorization (nunca por URL) ---------- */
  function auth(...roles) {
    return (req, res, next) => {
      const h = req.get('Authorization') || '';
      const v = /^Bearer ([A-Za-z0-9]{20,200})$/.exec(h);
      const r = v && seg.validarToken(v[1]);
      if (!r) return err(res, 401, 'Sesión vencida');
      if (roles.length && !roles.includes(r.user.rol)) return err(res, 403, 'Sin permiso');
      req.user = r.user; req.sesion = r.sesion; next();
    };
  }

  app.get('/api/health', (req, res) => res.json({ ok: true, modo: cfg.MODO }));

  app.post('/api/login', (req, res) => {
    const ip = req.ip;
    if (!seg.limiteIp(ip)) return err(res, 429, 'Demasiados intentos. Esperá un momento.');
    const usuario = txt(req.body?.usuario, 40).toLowerCase();
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario=? AND activo=1').get(usuario);
    if (seg.bloqueado(u)) { seg.audit('LOGIN_BLOQUEADO', u.id, null, ip); return err(res, 429, 'Cuenta bloqueada temporalmente. Esperá unos minutos.'); }
    const hash = seg.hashPin(req.body?.pin, u ? u.salt : seg.falso.salt); // mismo costo exista o no el usuario
    if (!u || !seg.igual(hash, u.pin_hash)) {
      if (u) seg.fallo(u);
      seg.audit('LOGIN_FALLIDO', u?.id, usuario, ip);
      return err(res, 401, 'Usuario o PIN incorrecto');
    }
    seg.exito(u); db.prepare('UPDATE usuarios SET ultimo_login=? WHERE id=?').run(seg.ahora(), u.id);
    const s = seg.crearSesion(u.id, { dispositivo: req.get('User-Agent'), ip });
    seg.audit('LOGIN', u.id, null, ip);
    res.json({ token: s.token, expira: s.expira, usuario: pub(u) });
  });

  app.get('/api/me', auth(), (req, res) => res.json(pub(req.user)));
  app.post('/api/ws-ticket', auth(), (req, res) => res.json({ ticket: ws.emitirTicket(req.user, req.sesion), segundos: cfg.TICKET_SEG }));
  app.post('/api/logout', auth(), (req, res) => {
    // Con un paciente ya retirado (EN_TRASLADO) no se cierra sesión sin resolver: la pérdida de conexión
    // tampoco debe liberar al camillero. Hay que terminar el traslado o que el conmutador reasigne
    // la responsabilidad (acción auditada) antes de poder salir.
    if (req.user.rol === 'camillero' && db.prepare("SELECT 1 FROM traslados WHERE camillero_id=? AND estado='EN_TRASLADO'").get(req.user.id))
      return err(res, 409, 'Tenés un paciente a cargo: terminá el traslado o pedile al conmutador que reasigne la responsabilidad antes de cerrar sesión.', { codigo: 'PACIENTE_A_CARGO' });
    if (req.body?.token_push) db.prepare('DELETE FROM dispositivos WHERE token=? AND usuario_id=?').run(String(req.body.token_push), req.user.id);
    // Lo aceptado sin retirar se devuelve a pendientes, igual que al apagar el turno (queda auditado).
    for (const t of db.prepare("SELECT * FROM traslados WHERE camillero_id=? AND estado='ACEPTADA'").all(req.user.id)) {
      tx(() => { E.mover(db, t, 'PENDIENTE', seg.ahora(), { camillero_id: null, aceptado_en: null, asignado_a: null }); db.prepare('DELETE FROM traslado_pasos WHERE traslado_id=?').run(t.id); });
      seg.evento(t.id, req.user.nombre, 'DEVUELTA', 'cerró sesión'); ws.emitir('nueva', getTraslado(t.id), { devuelta: true });
    }
    seg.revocar(req.sesion.id, 'logout');
    db.prepare('UPDATE usuarios SET en_turno=0 WHERE id=?').run(req.user.id);
    seg.audit('LOGOUT', req.user.id, null, req.ip);
    ws.cerrarSesion(req.sesion.id, 4001, 'logout');
    ws.emitir('equipo', null); res.json({ ok: true });
  });
  app.post('/api/pin', auth(), (req, res) => {
    const e = seg.validarPin(req.body?.nuevo);
    if (e) return err(res, 400, e);
    if (!seg.igual(seg.hashPin(req.body?.actual, req.user.salt), req.user.pin_hash)) return err(res, 400, 'PIN actual incorrecto');
    const salt = seg.rnd(8);
    db.prepare('UPDATE usuarios SET salt=?, pin_hash=? WHERE id=?').run(salt, seg.hashPin(req.body.nuevo, salt), req.user.id);
    seg.revocarUsuario(req.user.id, 'cambio de PIN', req.sesion.id); // las demás sesiones se cierran
    ws.cerrarUsuario(req.user.id); seg.audit('PIN_CAMBIADO', req.user.id, null, req.ip);
    res.json({ ok: true });
  });

  /* ---------- turno y equipo ---------- */
  app.post('/api/turno', auth('camillero'), (req, res) => {
    const v = req.body?.en_turno ? 1 : 0;
    if (!v) { // con un paciente a cargo no se sale de turno; lo aceptado sin retirar se devuelve automáticamente
      if (db.prepare("SELECT 1 FROM traslados WHERE camillero_id=? AND estado='EN_TRASLADO'").get(req.user.id))
        return err(res, 409, 'Tenés un paciente a cargo: terminá o resolvé el traslado antes de salir de turno.', { codigo: 'PACIENTE_A_CARGO' });
      for (const t of db.prepare("SELECT * FROM traslados WHERE camillero_id=? AND estado='ACEPTADA'").all(req.user.id)) {
        tx(() => { E.mover(db, t, 'PENDIENTE', seg.ahora(), { camillero_id: null, aceptado_en: null, asignado_a: null }); db.prepare('DELETE FROM traslado_pasos WHERE traslado_id=?').run(t.id); });
        seg.evento(t.id, req.user.nombre, 'DEVUELTA', 'salió de turno'); ws.emitir('nueva', getTraslado(t.id), { devuelta: true });
      }
    }
    db.prepare('UPDATE usuarios SET en_turno=? WHERE id=?').run(v, req.user.id);
    seg.audit(v ? 'TURNO_INICIO' : 'TURNO_FIN', req.user.id, null, req.ip);
    ws.emitir('equipo', null); res.json({ en_turno: !!v });
  });
  app.get('/api/equipo', auth('conmutador', 'admin'), (req, res) => {
    const rows = db.prepare(`SELECT u.id,u.nombre,u.en_turno,
      (SELECT COUNT(*) FROM traslados t WHERE t.camillero_id=u.id AND t.estado IN ('ACEPTADA','EN_TRASLADO')) AS ocupado
      FROM usuarios u WHERE u.rol='camillero' AND u.activo=1 ORDER BY u.nombre`).all();
    res.json(rows.map((r) => ({ ...r, en_turno: !!r.en_turno, ocupado: !!r.ocupado, conectado: r.en_turno ? ws.conectado(r.id) : false })));
  });

  /* ---------- pacientes y lugares ---------- */
  /**
   * Punto ÚNICO de alta/actualización de pacientes: lo usan por igual la importación CSV/JSON, la
   * integración con Ingresos, el adaptador hospitalario y las altas manuales (admin.js). Así ninguna
   * vía puede saltear las mismas validaciones.
   *  - No borra pacientes dados de alta en el sanatorio desde acá (solo agrega/actualiza).
   *  - Nunca pisa la pulsera de un paciente con un traslado activo (EMITIDA/ACEPTADA/EN_TRASLADO/POSTERGADA):
   *    es la protección de identidad que antes solo tenía el adaptador hospitalario.
   *  - Si dos registros del mismo lote traen la misma pulsera para DNI distintos, se descarta la repetida
   *    (ambigüedad) en vez de dejar dos pacientes con el mismo código.
   *  - Una actualización con un campo vacío no borra el valor ya cargado (actualización parcial).
   * Devuelve {importados, protegidos, rechazados, duplicados} para que cada vía pueda auditar e informar.
   */
  function upsertPacientes(lista) {
    const activos = new Map(db.prepare(
      "SELECT p.dni, p.pulsera FROM pacientes p JOIN traslados t ON t.paciente_id=p.id WHERE t.estado IN ('EMITIDA','ACEPTADA','EN_TRASLADO','POSTERGADA')"
    ).all().map((x) => [x.dni, x.pulsera]));
    const existentes = new Map(db.prepare('SELECT dni,historia,cama,sector,aislamiento,oxigeno,movilidad,numero_admision,habitacion,piso,pulsera FROM pacientes').all().map((x) => [x.dni, x]));
    const ins = db.prepare(`INSERT INTO pacientes (dni,historia,nombre,cama,sector,pulsera,aislamiento,oxigeno,movilidad,actualizado,numero_admision,habitacion,piso)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(dni) DO UPDATE SET numero_admision=excluded.numero_admision, habitacion=excluded.habitacion, piso=excluded.piso, historia=excluded.historia, nombre=excluded.nombre, cama=excluded.cama,
      sector=excluded.sector, pulsera=excluded.pulsera, aislamiento=excluded.aislamiento, oxigeno=excluded.oxigeno,
      movilidad=excluded.movilidad, actualizado=excluded.actualizado`);
    let importados = 0, protegidos = 0, rechazados = 0;
    const pulseraUsada = new Map(); // pulsera (en este lote) -> primer dni que la usó
    let duplicados = 0;
    tx(() => {
      for (const r of lista.slice(0, 20000)) {
        const dni = String(r.dni ?? r.documento ?? '').replace(/\D/g, '').slice(0, 12);
        const nombre = txt(r.nombre ?? r.apellido_nombre ?? r.paciente, 120);
        if (!dni || !nombre) { rechazados++; continue; }
        const bool = (v) => (['1', 'true', 'si', 'sí', 's', 'x'].includes(String(v ?? '').toLowerCase()) ? 1 : 0);
        const mov = String(r.movilidad).toLowerCase();
        const prev = existentes.get(dni);
        let pulsera = norm(r.pulsera ?? r.codigo).slice(0, 64) || null;
        if (pulsera && pulseraUsada.has(pulsera) && pulseraUsada.get(pulsera) !== dni) { duplicados++; pulsera = prev ? prev.pulsera : null; }
        else if (pulsera) pulseraUsada.set(pulsera, dni);
        if (activos.has(dni) && pulsera && String(pulsera).toUpperCase() !== String(activos.get(dni) || '').toUpperCase()) { pulsera = activos.get(dni); protegidos++; }
        // Actualización parcial: un campo que llega vacío conserva el valor ya cargado, no lo borra.
        const g = (nuevo, campo) => { const v = (typeof nuevo === 'string' ? txt(nuevo, 30) : nuevo) || null; return v != null && v !== '' ? v : (prev ? prev[campo] : null); };
        ins.run(dni, g(r.historia ?? r.hc, 'historia'), nombre, g(r.cama, 'cama'), g(r.sector ?? r.servicio, 'sector'),
          pulsera != null ? pulsera : (prev ? prev.pulsera : null), bool(r.aislamiento ?? prev?.aislamiento), bool(r.oxigeno ?? prev?.oxigeno),
          ['silla', 'camilla'].includes(mov) ? mov : (prev ? prev.movilidad : 'camilla'), seg.ahora(),
          g(r.numeroAdmision ?? r.numero_admision, 'numero_admision'), g(r.habitacion, 'habitacion'), g(r.piso, 'piso'));
        importados++;
      }
    });
    return { importados, protegidos, rechazados, duplicados };
  }
  const hospital = require('./hospital')(cfg, { db, seg, upsert: upsertPacientes, log: (m) => console.log(m) });
  hospital.iniciar();
  app.get('/api/integracion/estado', auth('admin'), (req, res) => res.json(hospital.estado()));
  app.post('/api/integracion/sincronizar', auth('admin'), async (req, res) => {
    const r = await hospital.sincronizar('manual'); seg.audit('INTEGRACION_SYNC_MANUAL', req.user.id, r.ok ? 'ok' : r.motivo, req.ip);
    res.status(r.ok ? 200 : 409).json(r.ok ? hospital.estado() : { error: r.motivo });
  });

  app.get('/api/pacientes', auth('conmutador', 'admin'), (req, res) => {
    const q = `%${txt(req.query.q, 40).replace(/[%_]/g, '')}%`;
    res.json(db.prepare(`SELECT id,dni,historia,numero_admision,nombre,cama,habitacion,piso,sector,aislamiento,oxigeno,movilidad FROM pacientes
      WHERE nombre LIKE ? OR dni LIKE ? OR cama LIKE ? OR historia LIKE ? ORDER BY nombre LIMIT 30`).all(q, q, q, q));
  });
  app.post('/api/pacientes/import', express.json({ limit: '5mb' }), (req, res, next) => {
    const k = req.get('X-Api-Key');
    if (cfg.INGRESOS_API_KEY && k) {
      if (!seg.limiteIp(`imp|${req.ip}`, 60)) return err(res, 429, 'Demasiados intentos');
      if (!seg.igual(k, cfg.INGRESOS_API_KEY)) return err(res, 401, 'Clave inválida');
      req.user = { id: null, rol: 'admin', nombre: 'Ingresos' }; return next();
    }
    auth('admin')(req, res, next);
  }, (req, res) => {
    const lista = Array.isArray(req.body) ? req.body : req.body?.pacientes || [];
    const r = upsertPacientes(lista);
    seg.audit('PACIENTES_IMPORTADOS', req.user.id,
      `${r.importados} importados, ${r.rechazados} rechazados, ${r.protegidos} pulseras no modificadas por traslado activo, ${r.duplicados} pulseras duplicadas descartadas`, req.ip);
    res.json(r);
  });
  app.get('/api/lugares', auth(), (req, res) => res.json(db.prepare('SELECT id,codigo,nombre,sector,activo,tipo_sitio_id FROM lugares WHERE activo=1 ORDER BY nombre').all()
    .map((l) => (req.user.rol === 'camillero' ? { id: l.id, nombre: l.nombre, sector: l.sector, tipo_sitio_id: l.tipo_sitio_id } : l)))); // el camillero no recibe los códigos QR
  app.post('/api/lugares', auth('admin'), (req, res) => {
    const nombre = txt(req.body?.nombre, 80);
    if (!nombre) return err(res, 400, 'Falta el nombre');
    const codigo = req.body.codigo ? norm(req.body.codigo).slice(0, 40) : `LUG-${seg.rnd(3).toUpperCase()}`;
    try { db.prepare('INSERT INTO lugares (codigo,nombre,sector) VALUES (?,?,?)').run(codigo, nombre, txt(req.body.sector, 60) || null); }
    catch { return err(res, 409, 'Ese código ya existe'); }
    seg.audit('LUGAR_CREADO', req.user.id, codigo, req.ip); res.json({ ok: true });
  });
  app.delete('/api/lugares/:id', auth('admin'), (req, res) => {
    db.prepare('UPDATE lugares SET activo=0 WHERE id=?').run(entero(req.params.id));
    seg.audit('LUGAR_BAJA', req.user.id, req.params.id, req.ip); res.json({ ok: true });
  });
  app.get('/api/lugares/:id/qr', auth('conmutador', 'admin'), async (req, res) => {
    const l = db.prepare('SELECT * FROM lugares WHERE id=?').get(entero(req.params.id));
    if (!l) return res.sendStatus(404);
    res.json({ lugar: l, svg: await QRCode.toString(l.codigo, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) });
  });

  /* ---------- catálogos configurables ---------- */
  app.get('/api/catalogos', auth(), (req, res) => res.json({
    tipos_sitio: db.prepare('SELECT id,codigo,nombre FROM tipos_sitio ORDER BY nombre').all(),
    medios_transporte: db.prepare('SELECT id,codigo,nombre,requiere_validacion FROM medios_transporte WHERE activo=1 ORDER BY nombre').all(),
    accesorios: db.prepare('SELECT id,tipo_id,codigo,nombre,requiere_verificacion FROM accesorios_cuidados WHERE activo=1 ORDER BY nombre').all()
      .map((a) => (req.user.rol === 'camillero' ? { id: a.id, tipo_id: a.tipo_id, nombre: a.nombre, requiere_verificacion: a.requiere_verificacion } : a)),
    motivos_pausa: db.prepare('SELECT id,codigo,nombre FROM motivos_pausa WHERE activo=1 ORDER BY id').all(),
    tipos_traslado: db.prepare('SELECT id,codigo,nombre,pasos FROM tipos_traslado WHERE activo=1 ORDER BY id').all().map((x) => ({ ...x, pasos: JSON.parse(x.pasos) })),
  }));
  // Tipos de traslado configurables (admin): qué pasos exige cada circuito. "paciente" es obligatorio siempre.
  app.post('/api/tipos-traslado', auth('admin'), (req, res) => {
    const b = req.body || {}, codigo = norm(b.codigo).replace(/[^A-Z0-9_]/g, '').slice(0, 30), nombre = txt(b.nombre, 60);
    const validos = ['medio', 'origen', 'paciente', 'accesorios', 'recepcion'];
    const pasos = [...new Set(['paciente', ...(Array.isArray(b.pasos) ? b.pasos : [])])];
    if (!codigo || !nombre || pasos.some((p) => !validos.includes(p))) return err(res, 400, 'Datos inválidos');
    try { const r = db.prepare('INSERT INTO tipos_traslado (codigo,nombre,pasos) VALUES (?,?,?)').run(codigo, nombre, JSON.stringify(pasos)); seg.audit('TIPO_TRASLADO_CREADO', req.user.id, codigo, req.ip); res.json({ id: Number(r.lastInsertRowid), codigo, nombre, pasos }); }
    catch { err(res, 409, 'Ya existe un tipo con ese código'); }
  });
  const bool01 = (v) => (v ? 1 : 0);
  app.post('/api/medios-transporte', auth('admin'), (req, res) => {
    const nombre = txt(req.body?.nombre, 60); if (!nombre) return err(res, 400, 'Falta el nombre');
    const codigo = norm(req.body?.codigo || nombre).replace(/[^A-Z0-9]+/g, '-').slice(0, 30);
    try { db.prepare('INSERT INTO medios_transporte (codigo,nombre,requiere_validacion) VALUES (?,?,?)').run(codigo, nombre, bool01(req.body?.requiere_validacion)); }
    catch { return err(res, 409, 'Ese código ya existe'); }
    seg.audit('MEDIO_CREADO', req.user.id, codigo, req.ip); res.json({ ok: true });
  });
  app.patch('/api/medios-transporte/:id', auth('admin'), (req, res) => {
    const id = entero(req.params.id), m = id && db.prepare('SELECT * FROM medios_transporte WHERE id=?').get(id);
    if (!m) return err(res, 404, 'No existe');
    db.prepare('UPDATE medios_transporte SET nombre=?, requiere_validacion=?, activo=? WHERE id=?').run(txt(req.body?.nombre, 60) || m.nombre,
      req.body?.requiere_validacion === undefined ? m.requiere_validacion : bool01(req.body.requiere_validacion), req.body?.activo === undefined ? m.activo : bool01(req.body.activo), id);
    seg.audit('MEDIO_EDITADO', req.user.id, m.codigo, req.ip); res.json({ ok: true });
  });
  app.post('/api/accesorios', auth('admin'), (req, res) => {
    const nombre = txt(req.body?.nombre, 60), tipo = entero(req.body?.tipo_id) || db.prepare("SELECT id FROM tipos_accesorio WHERE codigo='equipo'").get().id;
    if (!nombre || !db.prepare('SELECT 1 FROM tipos_accesorio WHERE id=?').get(tipo)) return err(res, 400, 'Datos incompletos');
    const codigo = norm(req.body?.codigo || `ACC-${nombre}`).replace(/[^A-Z0-9]+/g, '-').slice(0, 30);
    try { db.prepare('INSERT INTO accesorios_cuidados (tipo_id,codigo,nombre,requiere_verificacion,creado,modificado) VALUES (?,?,?,?,?,?)').run(tipo, codigo, nombre, bool01(req.body?.requiere_verificacion), seg.ahora(), seg.ahora()); }
    catch { return err(res, 409, 'Ese código ya existe'); }
    seg.audit('ACCESORIO_CREADO', req.user.id, codigo, req.ip); res.json({ ok: true });
  });
  app.patch('/api/accesorios/:id', auth('admin'), (req, res) => {
    const id = entero(req.params.id), a = id && db.prepare('SELECT * FROM accesorios_cuidados WHERE id=?').get(id);
    if (!a) return err(res, 404, 'No existe');
    db.prepare('UPDATE accesorios_cuidados SET nombre=?, requiere_verificacion=?, activo=?, modificado=? WHERE id=?').run(txt(req.body?.nombre, 60) || a.nombre,
      req.body?.requiere_verificacion === undefined ? a.requiere_verificacion : bool01(req.body.requiere_verificacion), req.body?.activo === undefined ? a.activo : bool01(req.body.activo), seg.ahora(), id);
    seg.audit('ACCESORIO_EDITADO', req.user.id, a.codigo, req.ip); res.json({ ok: true });
  });
  app.patch('/api/lugares/:id', auth('admin'), (req, res) => {
    const id = entero(req.params.id), l = id && db.prepare('SELECT * FROM lugares WHERE id=?').get(id);
    if (!l) return err(res, 404, 'No existe');
    const tipo = req.body?.tipo_sitio_id === undefined ? l.tipo_sitio_id : entero(req.body.tipo_sitio_id);
    if (tipo && !db.prepare('SELECT 1 FROM tipos_sitio WHERE id=?').get(tipo)) return err(res, 400, 'Tipo de sitio inválido');
    db.prepare('UPDATE lugares SET nombre=?, sector=?, tipo_sitio_id=?, activo=? WHERE id=?').run(txt(req.body?.nombre, 80) || l.nombre,
      req.body?.sector === undefined ? l.sector : txt(req.body.sector, 60) || null, tipo || null, req.body?.activo === undefined ? l.activo : bool01(req.body.activo), id);
    seg.audit('LUGAR_EDITADO', req.user.id, l.codigo, req.ip); res.json({ ok: true });
  });

  /* ---------- usuarios ---------- */
  app.get('/api/usuarios', auth('admin'), (req, res) =>
    res.json(db.prepare('SELECT id,usuario,nombre,rol,activo,legajo,contacto,ultimo_login FROM usuarios ORDER BY rol,nombre').all()));
  app.post('/api/usuarios', auth('admin'), (req, res) => {
    const { usuario, nombre, rol, pin } = req.body || {};
    const e = seg.validarPin(pin);
    if (!/^[a-z0-9._-]{2,30}$/i.test(String(usuario || '')) || !txt(nombre, 80) || !['camillero', 'conmutador', 'admin'].includes(rol) || e)
      return err(res, 400, e || 'Datos incompletos');
    try { seg.crearUsuario(usuario, txt(nombre, 80), rol, pin); } catch { return err(res, 409, 'Ese usuario ya existe'); }
    db.prepare('UPDATE usuarios SET legajo=?, contacto=? WHERE usuario=?').run(txt(req.body.legajo, 20) || null, txt(req.body.contacto, 30) || null, String(usuario).toLowerCase());
    seg.audit('USUARIO_CREADO', req.user.id, `${usuario} (${rol})`, req.ip); res.json({ ok: true });
  });
  app.patch('/api/usuarios/:id', auth('admin'), (req, res) => {
    const id = entero(req.params.id), u = id && db.prepare('SELECT * FROM usuarios WHERE id=?').get(id);
    if (!u) return err(res, 404, 'Usuario inexistente');
    if (req.body?.legajo !== undefined || req.body?.contacto !== undefined)
      db.prepare('UPDATE usuarios SET legajo=?, contacto=? WHERE id=?').run(req.body.legajo === undefined ? u.legajo : txt(req.body.legajo, 20) || null, req.body.contacto === undefined ? u.contacto : txt(req.body.contacto, 30) || null, id);
    if (req.body?.pin !== undefined) {
      const e = seg.validarPin(req.body.pin); if (e) return err(res, 400, e);
      const salt = seg.rnd(8);
      db.prepare('UPDATE usuarios SET salt=?, pin_hash=?, intentos=0, bloqueado_hasta=NULL WHERE id=?').run(salt, seg.hashPin(req.body.pin, salt), id);
      seg.revocarUsuario(id, 'PIN restablecido por admin'); ws.cerrarUsuario(id);
      seg.audit('PIN_RESTABLECIDO', req.user.id, u.usuario, req.ip);
    }
    if (req.body?.activo !== undefined) {
      const act = req.body.activo ? 1 : 0;
      if (!act && u.rol === 'admin' && db.prepare("SELECT COUNT(*) c FROM usuarios WHERE rol='admin' AND activo=1 AND id<>?").get(id).c === 0)
        return err(res, 409, 'No se puede desactivar al único administrador');
      db.prepare('UPDATE usuarios SET activo=?, en_turno=0 WHERE id=?').run(act, id);
      if (!act) { seg.revocarUsuario(id, 'usuario desactivado'); ws.cerrarUsuario(id); }
      seg.audit(act ? 'USUARIO_ACTIVADO' : 'USUARIO_DESACTIVADO', req.user.id, u.usuario, req.ip);
    }
    res.json({ ok: true });
  });


  /* ---------- traslados (máquina de estados y circuito) ---------- */
  ({ getTraslado } = require('./traslados')(app, { db, seg, ws, cfg, auth, err, tx, entero, txt, norm, push }));

  app.post('/api/dispositivos', auth(), (req, res) => {
    const tk = String(req.body?.token || ''); if (tk.length < 20 || tk.length > 400 || /\s/.test(tk)) return err(res, 400, 'Token inválido');
    db.prepare('INSERT INTO dispositivos (token,usuario_id,creado) VALUES (?,?,?) ON CONFLICT(token) DO UPDATE SET usuario_id=excluded.usuario_id').run(tk, req.user.id, seg.ahora());
    res.json({ ok: true, push: push.habilitado() });
  });
  app.delete('/api/dispositivos', auth(), (req, res) => { db.prepare('DELETE FROM dispositivos WHERE token=? AND usuario_id=?').run(String(req.body?.token || ''), req.user.id); res.json({ ok: true }); });
  require('./mensajes')(app, { db, seg, ws, auth, err, entero, txt, push });
  require('./estadisticas')(app, { db, seg, auth, err, txt });

  /* ---------- auditoría y respaldo (admin) ---------- */
  app.get('/api/auditoria', auth('admin'), (req, res) =>
    res.json(db.prepare('SELECT a.*, u.usuario FROM auditoria a LEFT JOIN usuarios u ON u.id=a.usuario_id ORDER BY a.id DESC LIMIT 200').all()));
  app.get('/api/auditoria/verificar', auth('admin'), (req, res) => res.json(seg.verificarCadena()));
  app.post('/api/respaldo', auth('admin'), (req, res) => {
    const f = backups.hacer(); seg.audit('RESPALDO_MANUAL', req.user.id, null, req.ip);
    res.json({ ok: !!f, archivo: f ? require('path').basename(f) : null });
  });
};
