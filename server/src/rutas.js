'use strict';
const express = require('express');
const QRCode = require('qrcode');
const V = require('./vistas');

const norm = (s) => String(s ?? '').trim().toUpperCase();
const txt = (v, max) => String(v ?? '').trim().slice(0, max);
const entero = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : null);
const ACTIVOS = "('EMITIDA','ACEPTADA','EN_TRASLADO')";

module.exports = function rutas(app, { db, seg, ws, cfg, backups }) {
  const SQL_TR = `SELECT t.*, p.nombre AS paciente, p.dni, p.historia, p.cama, p.sector AS paciente_sector,
    p.aislamiento, p.oxigeno, p.movilidad, l.nombre AS destino, l.codigo AS destino_codigo,
    c.nombre AS camillero, e.nombre AS emisor, mt.nombre AS medio_transporte
    FROM traslados t JOIN pacientes p ON p.id=t.paciente_id JOIN lugares l ON l.id=t.destino_id
    LEFT JOIN usuarios c ON c.id=t.camillero_id LEFT JOIN usuarios e ON e.id=t.emitido_por
    LEFT JOIN medios_transporte mt ON mt.id=t.medio_transporte_id`;
  /** Agrega destinos en orden, accesorios y pausa activa (sin códigos QR). */
  const enr = (t) => {
    if (!t) return t;
    const ds = db.prepare('SELECT d.orden,d.estado,d.es_retorno,l.nombre FROM traslado_destinos d JOIN lugares l ON l.id=d.lugar_id WHERE d.traslado_id=? ORDER BY d.orden').all(t.id);
    t.destinos = ds.map((d) => ({ orden: d.orden, nombre: d.nombre, estado: d.estado, es_retorno: !!d.es_retorno }));
    t.destinos_total = ds.length || 1;
    t.destino_num = Math.min(ds.filter((d) => d.estado === 'VERIFICADO').length + 1, t.destinos_total);
    t.accesorios = db.prepare(`SELECT a.id,a.nombre,a.requiere_verificacion,x.verificado_en FROM traslado_accesorios x
      JOIN accesorios_cuidados a ON a.id=x.accesorio_id WHERE x.traslado_id=? ORDER BY a.nombre`).all(t.id)
      .map((a) => ({ id: a.id, nombre: a.nombre, requiere_verificacion: !!a.requiere_verificacion, verificado: !!a.verificado_en }));
    t.pausa_activa = db.prepare(`SELECT p.inicio, m.nombre AS motivo FROM traslado_pausas p JOIN motivos_pausa m ON m.id=p.motivo_id
      WHERE p.traslado_id=? AND p.fin IS NULL`).get(t.id) || null;
    t.ida_y_vuelta = !!t.ida_y_vuelta;
    return t;
  };
  const getTraslado = (id) => enr(db.prepare(`${SQL_TR} WHERE t.id=?`).get(id));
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
    db.prepare('UPDATE usuarios SET en_turno=? WHERE id=?').run(v, req.user.id);
    seg.audit(v ? 'TURNO_INICIO' : 'TURNO_FIN', req.user.id, null, req.ip);
    ws.emitir('equipo', null); res.json({ en_turno: !!v });
  });
  app.get('/api/equipo', auth('conmutador', 'admin'), (req, res) => {
    const rows = db.prepare(`SELECT u.id,u.nombre,u.en_turno,
      (SELECT COUNT(*) FROM traslados t WHERE t.camillero_id=u.id AND t.estado IN ('ACEPTADA','EN_TRASLADO')) AS ocupado
      FROM usuarios u WHERE u.rol='camillero' AND u.activo=1 ORDER BY u.nombre`).all();
    res.json(rows.map((r) => ({ ...r, en_turno: !!r.en_turno, ocupado: !!r.ocupado })));
  });

  /* ---------- pacientes y lugares ---------- */
  function upsertPacientes(lista) {
    const ins = db.prepare(`INSERT INTO pacientes (dni,historia,nombre,cama,sector,pulsera,aislamiento,oxigeno,movilidad,actualizado,numero_admision,habitacion,piso)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(dni) DO UPDATE SET numero_admision=excluded.numero_admision, habitacion=excluded.habitacion, piso=excluded.piso, historia=excluded.historia, nombre=excluded.nombre, cama=excluded.cama,
      sector=excluded.sector, pulsera=excluded.pulsera, aislamiento=excluded.aislamiento, oxigeno=excluded.oxigeno,
      movilidad=excluded.movilidad, actualizado=excluded.actualizado`);
    let n = 0;
    tx(() => {
      for (const r of lista.slice(0, 20000)) {
        const dni = String(r.dni ?? r.documento ?? '').replace(/\D/g, '').slice(0, 12);
        const nombre = txt(r.nombre ?? r.apellido_nombre ?? r.paciente, 120);
        if (!dni || !nombre) continue;
        const bool = (v) => (['1', 'true', 'si', 'sí', 's', 'x'].includes(String(v ?? '').toLowerCase()) ? 1 : 0);
        const mov = String(r.movilidad).toLowerCase();
        ins.run(dni, txt(r.historia ?? r.hc, 30) || null, nombre, txt(r.cama, 20) || null, txt(r.sector ?? r.servicio, 60) || null,
          norm(r.pulsera ?? r.codigo).slice(0, 64) || null, bool(r.aislamiento), bool(r.oxigeno), ['silla', 'camilla'].includes(mov) ? mov : 'camilla', seg.ahora(),
          txt(r.numeroAdmision ?? r.numero_admision, 20) || null, txt(r.habitacion, 20) || null, txt(r.piso, 10) || null);
        n++;
      }
    });
    return n;
  }
  async function syncIngresos() {
    if (!cfg.INGRESOS_URL || cfg.MODO === 'demo') return;
    try {
      const r = await fetch(cfg.INGRESOS_URL, { headers: cfg.INGRESOS_TOKEN ? { Authorization: `Bearer ${cfg.INGRESOS_TOKEN}` } : {} });
      const j = await r.json();
      console.log(`[ingresos] ${upsertPacientes(Array.isArray(j) ? j : j.pacientes || [])} pacientes sincronizados`);
    } catch (e) { console.error('[ingresos] error:', e.message); }
  }
  if (cfg.INGRESOS_URL) { syncIngresos(); setInterval(syncIngresos, cfg.INGRESOS_SYNC_MIN * 60000).unref(); }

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
    const n = upsertPacientes(lista);
    seg.audit('PACIENTES_IMPORTADOS', req.user.id, `${n} registros`, req.ip);
    res.json({ importados: n });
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
  }));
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

  /* ---------- traslados ---------- */
  app.get('/api/traslados', auth(), (req, res) => {
    const u = req.user, hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    let rows;
    if (u.rol === 'camillero') {
      rows = req.query.historial
        ? db.prepare(`${SQL_TR} WHERE t.camillero_id=? AND t.estado='COMPLETADA' ORDER BY t.completado_en DESC LIMIT 30`).all(u.id)
        : db.prepare(`${SQL_TR} WHERE (t.estado='EMITIDA' AND ?=1) OR (t.camillero_id=? AND t.estado IN ('ACEPTADA','EN_TRASLADO'))
            ORDER BY (t.prioridad='urgente') DESC, t.emitido_en`).all(u.en_turno ? 1 : 0, u.id);
    } else {
      rows = db.prepare(`${SQL_TR} WHERE t.estado IN ${ACTIVOS} OR t.emitido_en >= ?
        ORDER BY (t.estado IN ${ACTIVOS}) DESC, t.emitido_en DESC LIMIT 100`).all(hoy.toISOString());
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
    if (ida) {
      retorno = db.prepare('SELECT * FROM lugares WHERE id=? AND activo=1').get(entero(b.origen_lugar_id));
      if (!retorno) return err(res, 400, 'Para un traslado de ida y vuelta indicá el lugar de origen al que se vuelve');
    }
    let medio = null;
    if (b.medio_transporte_id !== undefined && b.medio_transporte_id !== null) {
      medio = db.prepare('SELECT * FROM medios_transporte WHERE id=? AND activo=1').get(entero(b.medio_transporte_id));
      if (!medio) return err(res, 400, 'Medio de transporte inválido');
    }
    const accs = [...new Set((Array.isArray(b.accesorios) ? b.accesorios : []).map(entero))];
    if (accs.length > 10 || accs.some((x) => !x || !db.prepare('SELECT 1 FROM accesorios_cuidados WHERE id=? AND activo=1').get(x))) return err(res, 400, 'Accesorio inválido');
    const out = tx(() => {
      if (db.prepare(`SELECT 1 FROM traslados WHERE paciente_id=? AND estado IN ${ACTIVOS}`).get(p.id)) return { code: 409, error: 'Ese paciente ya tiene un traslado en curso' };
      const r = db.prepare(`INSERT INTO traslados (paciente_id,origen,destino_id,prioridad,requisitos,nota_emision,emitido_por,emitido_en,medio_transporte_id,ida_y_vuelta,origen_lugar_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(p.id, txt(b.origen, 80) || [p.sector, p.cama].filter(Boolean).join(' · '), lugares[0].id,
        b.prioridad === 'urgente' ? 'urgente' : 'normal', txt(b.requisitos, 200), txt(b.nota, 300), req.user.id, seg.ahora(),
        medio ? medio.id : null, ida ? 1 : 0, retorno ? retorno.id : null);
      const id = Number(r.lastInsertRowid);
      const D = db.prepare('INSERT INTO traslado_destinos (traslado_id,orden,lugar_id,es_retorno) VALUES (?,?,?,?)');
      lugares.forEach((l, i) => D.run(id, i + 1, l.id, 0));
      if (retorno) D.run(id, lugares.length + 1, retorno.id, 1);
      for (const a of accs) db.prepare('INSERT INTO traslado_accesorios (traslado_id,accesorio_id) VALUES (?,?)').run(id, a);
      ev(id, req.user.nombre, 'EMITIDA', txt(b.nota, 300)); return { id };
    });
    if (out.error) return err(res, out.code, out.error);
    const t = getTraslado(out.id); ws.emitir('nueva', t); res.json(V.para(req.user, t));
  });

  app.post('/api/traslados/:id/aceptar', auth('camillero'), (req, res) => {
    const u = req.user, id = entero(req.params.id);
    if (!u.en_turno) return err(res, 409, 'Activá "En turno" para aceptar traslados');
    const out = tx(() => {
      if (db.prepare(`SELECT 1 FROM traslados WHERE camillero_id=? AND estado IN ('ACEPTADA','EN_TRASLADO')`).get(u.id)) return { code: 409, error: 'Ya tenés un traslado en curso' };
      const r = db.prepare(`UPDATE traslados SET estado='ACEPTADA', camillero_id=?, aceptado_en=? WHERE id=? AND estado='EMITIDA'`).run(u.id, seg.ahora(), id);
      if (r.changes === 0) return { code: 409, error: 'Otro camillero ya tomó este traslado' };
      ev(id, u.nombre, 'ACEPTADA'); return { ok: true };
    });
    if (!out.ok) return err(res, out.code, out.error);
    const t = getTraslado(id); ws.emitir('actualizada', t); res.json(V.para(u, t));
  });

  app.post('/api/traslados/:id/liberar', auth('camillero'), (req, res) => {
    const id = entero(req.params.id);
    const r = db.prepare(`UPDATE traslados SET estado='EMITIDA', camillero_id=NULL, aceptado_en=NULL WHERE id=? AND camillero_id=? AND estado='ACEPTADA'`).run(id, req.user.id);
    if (!r.changes) return err(res, 409, 'No se puede devolver (ya retiraste al paciente o no es tuyo)');
    ev(id, req.user.nombre, 'DEVUELTA', txt(req.body?.motivo, 200));
    const t = getTraslado(id); ws.emitir('nueva', t, { devuelta: true }); res.json(V.para(req.user, t));
  });

  /**
   * Verificación de pulsera: coincidencia EXACTA con el código de pulsera cargado para el paciente.
   * Formatos autorizados: "<pulsera>" o "PAC:<pulsera>" (QR). No se aceptan fragmentos, DNI ni historia clínica.
   * Si más de un paciente comparte el código, se rechaza (ambiguo) y no se retira a nadie.
   */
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
  const MSG_PULSERA = {
    FORMATO: 'Código con formato no válido. Escaneá la pulsera de nuevo.',
    NO_RECONOCIDA: 'Pulsera no reconocida. Probá de nuevo.',
    AMBIGUA: 'La pulsera coincide con más de un paciente. No retires al paciente y avisá al conmutador.',
  };
  app.post('/api/traslados/:id/retirar', auth('camillero'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id);
    if (!t || t.camillero_id !== req.user.id || t.estado !== 'ACEPTADA') return err(res, 409, 'Traslado no disponible para retirar');
    const manual = req.body?.manual === true;
    const v = verificarPulsera(req.body?.codigo);
    if (v.error) { ev(id, req.user.nombre, 'PULSERA_RECHAZADA', v.error); return err(res, v.error === 'NO_RECONOCIDA' ? 404 : 409, MSG_PULSERA[v.error], { codigo: v.error }); }
    if (v.paciente.id !== t.paciente_id) {
      ev(id, req.user.nombre, 'PACIENTE_INCORRECTO', null); // no se informa a quién pertenece la otra pulsera
      return err(res, 409, '⚠ PACIENTE INCORRECTO: la pulsera no corresponde al paciente de esta orden. No lo retires.', { codigo: 'PACIENTE_INCORRECTO' });
    }
    db.prepare(`UPDATE traslados SET estado='EN_TRASLADO', retirado_en=? WHERE id=?`).run(seg.ahora(), id);
    ev(id, req.user.nombre, manual ? 'PACIENTE_VERIFICADO_MANUAL' : 'PACIENTE_VERIFICADO', manual ? 'ingreso manual del código de pulsera' : null);
    if (manual) seg.audit('VERIFICACION_MANUAL', req.user.id, `traslado ${id}`, req.ip);
    const n = getTraslado(id); ws.emitir('actualizada', n); res.json(V.para(req.user, n));
  });

  // Cada destino se verifica por separado y en orden. Con el último (incluido el retorno al origen en ida y vuelta) se finaliza.
  app.post('/api/traslados/:id/completar', auth('camillero'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id);
    if (!t || t.camillero_id !== req.user.id || t.estado !== 'EN_TRASLADO') return err(res, 409, 'Traslado no está en curso');
    if (t.pausa_activa) return err(res, 409, 'El traslado está pausado: reanudalo antes de verificar el destino.', { codigo: 'PAUSADO' });
    const cod = norm(req.body?.codigo);
    const actual = db.prepare(`SELECT d.*, l.codigo AS lcodigo FROM traslado_destinos d JOIN lugares l ON l.id=d.lugar_id
      WHERE d.traslado_id=? AND d.estado='PENDIENTE' ORDER BY d.orden LIMIT 1`).get(id);
    const esperado = actual ? actual.lcodigo : t.destino_codigo;
    if (!cod || cod.length > 64 || cod !== norm(esperado)) {
      const otro = cod && cod.length <= 64 && db.prepare('SELECT nombre FROM lugares WHERE codigo=?').get(cod);
      ev(id, req.user.nombre, 'DESTINO_RECHAZADO', otro ? `leyó ${otro.nombre}` : 'código no reconocido');
      return err(res, 409, otro ? `⚠ Ese es el QR de "${otro.nombre}". El destino es "${t.destino}".` : 'QR de destino no reconocido.');
    }
    const nota = txt(req.body?.nota, 500);
    const sig = tx(() => {
      const ahora = seg.ahora();
      if (actual) db.prepare(`UPDATE traslado_destinos SET estado='VERIFICADO', entrada_en=?, verificado_por=? WHERE id=?`).run(ahora, req.user.id, actual.id);
      const prox = actual && db.prepare(`SELECT lugar_id FROM traslado_destinos WHERE traslado_id=? AND estado='PENDIENTE' ORDER BY orden LIMIT 1`).get(id);
      if (prox) {
        db.prepare('UPDATE traslados SET destino_id=? WHERE id=?').run(prox.lugar_id, id);
        ev(id, req.user.nombre, 'DESTINO_VERIFICADO', `${actual.orden}/${t.destinos_total}${nota ? ' · ' + nota : ''}`);
        return true;
      }
      db.prepare(`UPDATE traslados SET estado='COMPLETADA', completado_en=?, nota_final=? WHERE id=?`).run(ahora, nota, id);
      ev(id, req.user.nombre, 'COMPLETADA', nota); return false;
    });
    const n = getTraslado(id); ws.emitir('actualizada', n, sig ? { destino_verificado: true } : {}); res.json(V.para(req.user, n));
  });

  /* ---------- pausas y demoras ---------- */
  app.post('/api/traslados/:id/pausar', auth('camillero'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id);
    if (!t || t.camillero_id !== req.user.id || !['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)) return err(res, 409, 'No tenés un traslado activo para pausar');
    if (t.pausa_activa) return err(res, 409, 'El traslado ya está pausado');
    const m = db.prepare('SELECT * FROM motivos_pausa WHERE codigo=? AND activo=1').get(norm(req.body?.motivo));
    if (!m) return err(res, 400, 'Motivo de pausa inválido');
    const obs = txt(req.body?.observacion, 300);
    if (m.codigo === 'OTRO' && obs.length < 3) return err(res, 400, 'Describí el motivo');
    db.prepare('INSERT INTO traslado_pausas (traslado_id,camillero_id,motivo_id,inicio,observacion) VALUES (?,?,?,?,?)').run(id, req.user.id, m.id, seg.ahora(), obs || null);
    ev(id, req.user.nombre, 'PAUSA_INICIADA', `${m.nombre}${obs ? ' · ' + obs : ''}`);
    const n = getTraslado(id); ws.emitir('actualizada', n, { pausada: true }); res.json(V.para(req.user, n));
  });
  app.post('/api/traslados/:id/reanudar', auth('camillero'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id);
    if (!t || t.camillero_id !== req.user.id || !t.pausa_activa) return err(res, 409, 'No hay una pausa para reanudar');
    const ahora = seg.ahora(), p = db.prepare('SELECT * FROM traslado_pausas WHERE traslado_id=? AND fin IS NULL').get(id);
    const dur = Math.max(0, Math.round((Date.parse(ahora) - Date.parse(p.inicio)) / 1000));
    tx(() => {
      db.prepare('UPDATE traslado_pausas SET fin=?, duracion_seg=? WHERE id=?').run(ahora, dur, p.id);
      db.prepare('UPDATE traslados SET pausa_acumulada_seg=pausa_acumulada_seg+? WHERE id=?').run(dur, id);
      ev(id, req.user.nombre, 'PAUSA_FINALIZADA', `${dur} s`);
    });
    const n = getTraslado(id); ws.emitir('actualizada', n); res.json(V.para(req.user, n));
  });
  app.get('/api/traslados/:id/pausas', auth('conmutador', 'admin'), (req, res) =>
    res.json(db.prepare(`SELECT p.id,p.inicio,p.fin,p.duracion_seg,p.observacion,m.nombre AS motivo,u.nombre AS camillero FROM traslado_pausas p
      JOIN motivos_pausa m ON m.id=p.motivo_id JOIN usuarios u ON u.id=p.camillero_id WHERE p.traslado_id=? ORDER BY p.id`).all(entero(req.params.id))));

  /* ---------- verificación de accesorios y requerimientos ---------- */
  app.post('/api/traslados/:id/accesorios/:aid/verificar', auth('camillero'), (req, res) => {
    const id = entero(req.params.id), aid = entero(req.params.aid), t = id && getTraslado(id);
    if (!t || t.camillero_id !== req.user.id || !['ACEPTADA', 'EN_TRASLADO'].includes(t.estado)) return err(res, 409, 'No tenés un traslado activo');
    const a = aid && db.prepare(`SELECT a.* FROM traslado_accesorios x JOIN accesorios_cuidados a ON a.id=x.accesorio_id WHERE x.traslado_id=? AND a.id=?`).get(id, aid);
    if (!a) return err(res, 404, 'Ese accesorio no corresponde al traslado');
    if (a.requiere_verificacion && norm(req.body?.codigo) !== norm(a.codigo)) { ev(id, req.user.nombre, 'ACCESORIO_RECHAZADO', a.nombre); return err(res, 409, `El código leído no corresponde a "${a.nombre}".`); }
    db.prepare('UPDATE traslado_accesorios SET verificado_en=?, verificado_por=? WHERE traslado_id=? AND accesorio_id=?').run(seg.ahora(), req.user.id, id, aid);
    ev(id, req.user.nombre, 'ACCESORIO_VERIFICADO', a.nombre);
    const n = getTraslado(id); ws.emitir('actualizada', n); res.json(V.para(req.user, n));
  });

  /* ---------- cancelación segura ---------- */
  // Antes de retirar al paciente: cancelación directa. Con el paciente retirado nunca se cancela de golpe:
  //   1) el conmutador solicita la cancelación, 2) el camillero confirma que entregó/retornó al paciente,
  //   3) el conmutador confirma la recepción. Solo un admin puede forzarla, con motivo y auditoría.
  app.post('/api/traslados/:id/cancelar', auth('conmutador', 'admin'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id);
    const motivo = txt(req.body?.motivo, 300);
    if (!t || !['EMITIDA', 'ACEPTADA', 'EN_TRASLADO'].includes(t.estado)) return err(res, 409, 'No se puede cancelar');
    if (t.estado === 'EN_TRASLADO') {
      if (!(req.body?.forzar === true && req.user.rol === 'admin' && motivo.length >= 10))
        return err(res, 409, 'El paciente ya fue retirado: usá "Solicitar cancelación" para que el camillero confirme la entrega.', { codigo: 'PACIENTE_RETIRADO' });
      seg.audit('CANCELACION_FORZADA', req.user.id, `traslado ${id}: ${motivo}`, req.ip);
    }
    db.prepare(`UPDATE traslados SET estado='CANCELADA', motivo_cancelacion=? WHERE id=?`).run(motivo, id);
    ev(id, req.user.nombre, t.estado === 'EN_TRASLADO' ? 'CANCELADA_FORZADA' : 'CANCELADA', motivo);
    const n = getTraslado(id); ws.emitir('actualizada', n, { cancelada: true }); res.json(V.para(req.user, n));
  });
  app.post('/api/traslados/:id/solicitar-cancelacion', auth('conmutador', 'admin'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id), motivo = txt(req.body?.motivo, 300);
    if (!t || t.estado !== 'EN_TRASLADO') return err(res, 409, 'Solo aplica a traslados con el paciente ya retirado');
    if (motivo.length < 5) return err(res, 400, 'Indicá el motivo');
    db.prepare('UPDATE traslados SET cancelacion_solicitada_en=?, motivo_cancelacion=? WHERE id=?').run(seg.ahora(), motivo, id);
    ev(id, req.user.nombre, 'CANCELACION_SOLICITADA', motivo);
    const n = getTraslado(id); ws.emitir('actualizada', n, { cancelacion_solicitada: true }); res.json(V.para(req.user, n));
  });
  app.post('/api/traslados/:id/resolver-cancelacion', auth('camillero'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id), nota = txt(req.body?.nota, 300);
    if (!t || t.camillero_id !== req.user.id || t.estado !== 'EN_TRASLADO' || !t.cancelacion_solicitada_en) return err(res, 409, 'No hay una cancelación pendiente en tu traslado');
    if (nota.length < 5) return err(res, 400, 'Indicá dónde y a quién quedó entregado el paciente');
    db.prepare('UPDATE traslados SET cancelacion_resuelta_en=?, nota_final=? WHERE id=?').run(seg.ahora(), nota, id);
    ev(id, req.user.nombre, 'ENTREGA_CONFIRMADA_POR_CAMILLERO', nota);
    const n = getTraslado(id); ws.emitir('actualizada', n); res.json(V.para(req.user, n));
  });
  app.post('/api/traslados/:id/confirmar-cancelacion', auth('conmutador', 'admin'), (req, res) => {
    const id = entero(req.params.id), t = id && getTraslado(id);
    if (!t || t.estado !== 'EN_TRASLADO' || !t.cancelacion_resuelta_en) return err(res, 409, 'El camillero todavía no confirmó la entrega');
    db.prepare(`UPDATE traslados SET estado='CANCELADA' WHERE id=?`).run(id);
    ev(id, req.user.nombre, 'CANCELADA_CONFIRMADA', t.motivo_cancelacion);
    const n = getTraslado(id); ws.emitir('actualizada', n, { cancelada: true }); res.json(V.para(req.user, n));
  });

  app.get('/api/traslados/:id/eventos', auth('conmutador', 'admin'), (req, res) =>
    res.json(db.prepare('SELECT id,traslado_id,ts,usuario,tipo,detalle FROM eventos WHERE traslado_id=? ORDER BY id').all(entero(req.params.id))));

  app.get('/api/estadisticas', auth('conmutador', 'admin'), (req, res) => {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const rows = db.prepare('SELECT estado, emitido_en, aceptado_en, completado_en FROM traslados WHERE emitido_en >= ?').all(hoy.toISOString());
    const min = (a, b) => (new Date(b) - new Date(a)) / 60000;
    const resp = rows.filter((r) => r.aceptado_en).map((r) => min(r.emitido_en, r.aceptado_en));
    const dur = rows.filter((r) => r.completado_en).map((r) => min(r.aceptado_en, r.completado_en));
    const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
    res.json({ total: rows.length, completados: rows.filter((r) => r.estado === 'COMPLETADA').length,
      pendientes: rows.filter((r) => r.estado === 'EMITIDA').length,
      en_curso: rows.filter((r) => ['ACEPTADA', 'EN_TRASLADO'].includes(r.estado)).length, min_respuesta: avg(resp), min_traslado: avg(dur) });
  });

  /* ---------- auditoría y respaldo (admin) ---------- */
  app.get('/api/auditoria', auth('admin'), (req, res) =>
    res.json(db.prepare('SELECT a.*, u.usuario FROM auditoria a LEFT JOIN usuarios u ON u.id=a.usuario_id ORDER BY a.id DESC LIMIT 200').all()));
  app.get('/api/auditoria/verificar', auth('admin'), (req, res) => res.json(seg.verificarCadena()));
  app.post('/api/respaldo', auth('admin'), (req, res) => {
    const f = backups.hacer(); seg.audit('RESPALDO_MANUAL', req.user.id, null, req.ip);
    res.json({ ok: !!f, archivo: f ? require('path').basename(f) : null });
  });
};
