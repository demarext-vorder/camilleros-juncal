'use strict';
/** Mensajería operativa conmutador ↔ camillero. Texto corto, sin datos clínicos; cada usuario solo ve lo suyo. */
module.exports = function rutasMensajes(app, { db, seg, ws, auth, err, entero, txt, push }) {
  const limites = new Map(); // usuario -> marcas de tiempo (máx. 20 por minuto)
  const permitido = (uid) => { const ahora = Date.now(), v = (limites.get(uid) || []).filter((t) => ahora - t < 60000); if (v.length >= 20) return false; v.push(ahora); limites.set(uid, v); return true; };
  const vista = (m) => ({ id: m.id, traslado_id: m.traslado_id, de_id: m.de_id, de: m.de, a_id: m.a_id, texto: m.texto, ts: m.ts, leido_en: m.leido_en });
  const SQL = 'SELECT m.*, u.nombre AS de FROM mensajes m JOIN usuarios u ON u.id=m.de_id';

  app.get('/api/mensajes-rapidos', auth(), (req, res) =>
    res.json(db.prepare('SELECT id,texto FROM mensajes_rapidos WHERE activo=1 AND para=? ORDER BY id').all(req.user.rol === 'camillero' ? 'camillero' : 'conmutador')));

  app.post('/api/mensajes', auth(), (req, res) => {
    const u = req.user, b = req.body || {};
    if (!permitido(u.id)) return err(res, 429, 'Demasiados mensajes. Esperá un momento.');
    let texto = txt(b.texto, 300);
    if (b.rapido_id !== undefined) { const r = db.prepare('SELECT texto FROM mensajes_rapidos WHERE id=? AND activo=1').get(entero(b.rapido_id)); if (!r) return err(res, 400, 'Mensaje rápido inválido'); texto = r.texto; }
    if (texto.length < 1) return err(res, 400, 'El mensaje está vacío');
    const tid = b.traslado_id == null ? null : entero(b.traslado_id);
    const t = tid && db.prepare('SELECT id,camillero_id,asignado_a FROM traslados WHERE id=?').get(tid);
    if (b.traslado_id != null && !t) return err(res, 404, 'Traslado inexistente');
    let aId = null;
    if (u.rol === 'camillero') {
      if (t && t.camillero_id !== u.id) return err(res, 403, 'Ese traslado no es tuyo'); // solo escribe sobre su propio traslado
    } else {
      aId = b.a_id != null ? entero(b.a_id) : (t && (t.camillero_id || t.asignado_a));
      if (!aId || !db.prepare("SELECT 1 FROM usuarios WHERE id=? AND rol='camillero' AND activo=1").get(aId)) return err(res, 400, 'Indicá a qué camillero va el mensaje');
    }
    const ts = seg.ahora();
    const id = Number(db.prepare('INSERT INTO mensajes (traslado_id,de_id,a_id,texto,ts) VALUES (?,?,?,?,?)').run(tid, u.id, aId, texto, ts).lastInsertRowid);
    const m = vista({ ...db.prepare(`${SQL} WHERE m.id=?`).get(id) });
    ws.enviarA(aId ? { ids: [aId] } : { rol: 'conmutador' }, { tipo: 'mensaje', mensaje: m });
    if (push) push.avisar(aId ? [aId] : db.prepare("SELECT id FROM usuarios WHERE rol IN ('conmutador','admin') AND activo=1").all().map((x) => x.id), 'mensaje').catch(() => {});
    res.json(m);
  });

  /** Camillero: lo que le escribieron o escribió. Conmutador/admin: todo lo de un traslado o lo dirigido al conmutador. */
  app.get('/api/mensajes', auth(), (req, res) => {
    const u = req.user, tid = req.query.traslado_id ? entero(req.query.traslado_id) : null;
    const filas = u.rol === 'camillero'
      ? db.prepare(`${SQL} WHERE (m.a_id=? OR m.de_id=?) ${tid ? 'AND m.traslado_id=?' : ''} ORDER BY m.id DESC LIMIT 50`).all(...[u.id, u.id].concat(tid ? [tid] : []))
      : db.prepare(`${SQL} WHERE ${tid ? 'm.traslado_id=?' : '1=1'} ORDER BY m.id DESC LIMIT 100`).all(...(tid ? [tid] : []));
    res.json(filas.reverse().map(vista));
  });
  app.get('/api/mensajes/sin-leer', auth(), (req, res) => {
    const u = req.user;
    res.json({ total: u.rol === 'camillero' ? db.prepare('SELECT COUNT(*) c FROM mensajes WHERE a_id=? AND leido_en IS NULL').get(u.id).c
      : db.prepare('SELECT COUNT(*) c FROM mensajes WHERE a_id IS NULL AND leido_en IS NULL').get().c });
  });
  app.post('/api/mensajes/:id/leido', auth(), (req, res) => {
    const u = req.user, m = db.prepare('SELECT * FROM mensajes WHERE id=?').get(entero(req.params.id));
    const mio = m && (u.rol === 'camillero' ? m.a_id === u.id : m.a_id === null);
    if (!mio) return err(res, 404, 'Mensaje inexistente');
    db.prepare('UPDATE mensajes SET leido_en=COALESCE(leido_en,?) WHERE id=?').run(seg.ahora(), m.id); res.json({ ok: true });
  });
};
