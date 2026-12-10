'use strict';
const { WebSocketServer } = require('ws');
const cfg = require('./config');
const V = require('./vistas');

/**
 * WebSocket seguro:
 *  - sin token en la URL: el cliente pide un ticket de un solo uso por HTTPS y lo manda como primer mensaje;
 *  - cada mensaje se filtra por rol/turno/asignación;
 *  - la sesión se revalida periódicamente y al revocarla se cierra el socket.
 */
module.exports = function crear(server, db, seg, origenPermitido) {
  const tickets = new Map(); // ticket -> {userId, sesionId, exp}
  const clientes = new Set(); // {ws, userId, sesionId, auth}
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096,
    verifyClient: ({ origin, req }) => origenPermitido(origin, req.headers.host) });

  function emitirTicket(user, sesion) {
    const t = seg.rnd(24);
    tickets.set(t, { userId: user.id, sesionId: sesion.id, exp: Date.now() + cfg.TICKET_SEG * 1000 });
    return t;
  }
  setInterval(() => { const n = Date.now(); for (const [k, v] of tickets) if (v.exp < n) tickets.delete(k); }, 15000).unref();

  wss.on('connection', (ws) => {
    const c = { ws, userId: null, sesionId: null, auth: false };
    clientes.add(c);
    ws.isAlive = true;
    const plazo = setTimeout(() => { if (!c.auth) ws.close(4001, 'auth'); }, 5000);
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => { clearTimeout(plazo); clientes.delete(c); });
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      if (c.auth) return; // el cliente no manda nada más; se ignora
      let m; try { m = JSON.parse(raw.toString()); } catch { return ws.close(4001, 'auth'); }
      const tk = m && m.tipo === 'auth' ? tickets.get(String(m.ticket)) : null;
      if (!tk || tk.exp < Date.now() || !seg.sesionVigente(tk.sesionId)) return ws.close(4001, 'auth');
      tickets.delete(m.ticket); // un solo uso
      c.userId = tk.userId; c.sesionId = tk.sesionId; c.auth = true;
      ws.send(JSON.stringify({ tipo: 'listo' }));
    });
  });

  const usuario = (id) => db.prepare('SELECT * FROM usuarios WHERE id=? AND activo=1').get(id);

  /** Envía un evento a cada conexión según lo que le corresponde ver. */
  function emitir(tipo, traslado, extra = {}) {
    for (const c of clientes) {
      if (!c.auth || c.ws.readyState !== 1) continue;
      if (!seg.sesionVigente(c.sesionId)) { c.ws.close(4001, 'sesion'); continue; }
      const u = usuario(c.userId); if (!u) { c.ws.close(4003, 'usuario'); continue; }
      let payload = null;
      if (u.rol !== 'camillero') {
        if (tipo === 'mensaje') continue;
        payload = { tipo, traslado: traslado ? V.paraConmutador(traslado) : null, ...extra };
      } else if (!traslado) {
        continue; // 'equipo' y similares no le interesan al camillero
      } else if (traslado.camillero_id === u.id) {
        payload = { tipo, traslado: V.paraCamillero(traslado), ...extra };
      } else if (tipo === 'nueva') {
        if (u.en_turno && ['PENDIENTE', 'ASIGNADO'].includes(traslado.fase) && (!traslado.asignado_a || traslado.asignado_a === u.id)) payload = { tipo, traslado: V.paraCamillero(traslado), ...extra };
      } else if (u.en_turno) {
        payload = { tipo, traslado: V.minimo(traslado), ...(extra.cancelada ? { cancelada: true } : {}) };
      }
      if (payload) c.ws.send(JSON.stringify(payload));
    }
  }
  function cerrarSesion(sesionId, code = 4001, motivo = 'sesion') { for (const c of clientes) if (c.sesionId === sesionId) c.ws.close(code, motivo); }
  function cerrarUsuario(userId, code = 4003, motivo = 'revocada') { for (const c of clientes) if (c.userId === userId) c.ws.close(code, motivo); }

  setInterval(() => {
    for (const c of clientes) {
      if (c.auth && !seg.sesionVigente(c.sesionId)) { c.ws.close(4001, 'sesion'); continue; }
      if (!c.ws.isAlive) { c.ws.terminate(); continue; }
      c.ws.isAlive = false; try { c.ws.ping(); } catch {}
    }
  }, 20000).unref();

  /** Envía un mensaje directo solo a las conexiones de usuarios concretos (ids) y/o de un rol. */
  function enviarA({ ids = [], rol = null }, payload) {
    for (const c of clientes) {
      if (!c.auth || c.ws.readyState !== 1) continue;
      if (!seg.sesionVigente(c.sesionId)) { c.ws.close(4001, 'sesion'); continue; }
      const u = usuario(c.userId); if (!u) continue;
      if (ids.includes(u.id) || (rol && u.rol === rol) || (rol === 'conmutador' && u.rol === 'admin')) c.ws.send(JSON.stringify(payload));
    }
  }
  function conectado(userId) { for (const c of clientes) if (c.auth && c.userId === userId) return true; return false; }
  return { emitir, enviarA, emitirTicket, cerrarSesion, cerrarUsuario, conectado, wss, total: () => clientes.size };
};
