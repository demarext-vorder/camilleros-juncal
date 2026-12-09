'use strict';
const crypto = require('crypto');
const cfg = require('./config');

const ahora = () => new Date().toISOString();
const rnd = (n = 24) => crypto.randomBytes(n).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const PINES_DEBILES = new Set(['0000', '1111', '1234', '4321', '123456', '000000', '111111', '654321', '12345678', '123456789', '1234567890']);

function hashPin(pin, salt) { return crypto.scryptSync(String(pin ?? ''), salt, 32).toString('hex'); }
function igual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
/** Devuelve null si el PIN es válido, o el motivo. */
function validarPin(pin) {
  const p = String(pin ?? '');
  if (!new RegExp(`^\\d{${cfg.PIN_MIN},${cfg.PIN_MAX}}$`).test(p)) return `El PIN debe tener entre ${cfg.PIN_MIN} y ${cfg.PIN_MAX} números`;
  if (cfg.MODO !== 'demo' && (PINES_DEBILES.has(p) || /^(\d)\1+$/.test(p))) return 'PIN demasiado fácil de adivinar';
  return null;
}

module.exports = function crear(db) {
  /* ---------- auditoría ---------- */
  const audit = (tipo, usuarioId, detalle, ip) =>
    db.prepare('INSERT INTO auditoria (ts,usuario_id,tipo,detalle,ip) VALUES (?,?,?,?,?)').run(ahora(), usuarioId ?? null, tipo, detalle ? String(detalle).slice(0, 500) : null, ip || null);

  /* eventos de traslado con cadena de hashes: cualquier alteración posterior se detecta */
  function evento(trasladoId, usuario, tipo, detalle) {
    const ts = ahora();
    const prev = db.prepare('SELECT hash FROM eventos WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1').get()?.hash || '';
    const h = sha([prev, trasladoId, ts, usuario || '', tipo, detalle || ''].join('|'));
    db.prepare('INSERT INTO eventos (traslado_id,ts,usuario,tipo,detalle,prev_hash,hash) VALUES (?,?,?,?,?,?,?)')
      .run(trasladoId, ts, usuario || null, tipo, detalle || null, prev, h);
  }
  function verificarCadena() {
    let prev = '', n = 0;
    for (const e of db.prepare('SELECT * FROM eventos WHERE hash IS NOT NULL ORDER BY id').iterate()) {
      const h = sha([e.prev_hash, e.traslado_id, e.ts, e.usuario || '', e.tipo, e.detalle || ''].join('|'));
      if (e.prev_hash !== prev || h !== e.hash) return { ok: false, evento_id: e.id, verificados: n };
      prev = e.hash; n++;
    }
    return { ok: true, verificados: n };
  }

  /* ---------- sesiones ---------- */
  function crearSesion(usuarioId, { dispositivo, ip } = {}) {
    const token = rnd(32), t = Date.now();
    db.prepare('INSERT INTO sesiones_v2 (token_hash,usuario_id,creado,ultimo_uso,expira,dispositivo,ip) VALUES (?,?,?,?,?,?,?)')
      .run(sha(token), usuarioId, new Date(t).toISOString(), new Date(t).toISOString(),
        new Date(t + cfg.SESION_IDLE_MIN * 60000).toISOString(), String(dispositivo || '').slice(0, 80) || null, ip || null);
    return { token, expira: new Date(t + cfg.SESION_IDLE_MIN * 60000).toISOString() };
  }
  /** Valida y renueva (ventana deslizante con tope absoluto). Devuelve {user, sesion} o null. */
  function validarToken(token, { renovar = true } = {}) {
    if (!token || typeof token !== 'string' || token.length > 200) return null;
    const s = db.prepare('SELECT * FROM sesiones_v2 WHERE token_hash=?').get(sha(token));
    if (!s || s.revocada) return null;
    const t = Date.now();
    if (Date.parse(s.expira) <= t || Date.parse(s.creado) + cfg.SESION_MAX_H * 3600000 <= t) return null;
    const user = db.prepare('SELECT * FROM usuarios WHERE id=? AND activo=1').get(s.usuario_id);
    if (!user) return null;
    if (renovar && t - Date.parse(s.ultimo_uso) > 60000) {
      const exp = Math.min(t + cfg.SESION_IDLE_MIN * 60000, Date.parse(s.creado) + cfg.SESION_MAX_H * 3600000);
      db.prepare('UPDATE sesiones_v2 SET ultimo_uso=?, expira=? WHERE id=?').run(new Date(t).toISOString(), new Date(exp).toISOString(), s.id);
      s.expira = new Date(exp).toISOString();
    }
    return { user, sesion: s };
  }
  const sesionVigente = (id) => {
    const s = db.prepare('SELECT s.*, u.activo FROM sesiones_v2 s JOIN usuarios u ON u.id=s.usuario_id WHERE s.id=?').get(id);
    const t = Date.now();
    return !!s && !s.revocada && s.activo === 1 && Date.parse(s.expira) > t && Date.parse(s.creado) + cfg.SESION_MAX_H * 3600000 > t;
  };
  function revocar(sesionId, motivo) {
    db.prepare('UPDATE sesiones_v2 SET revocada=1, motivo_revocacion=? WHERE id=? AND revocada=0').run(motivo || null, sesionId);
  }
  function revocarUsuario(usuarioId, motivo, exceptoSesionId = null) {
    db.prepare('UPDATE sesiones_v2 SET revocada=1, motivo_revocacion=? WHERE usuario_id=? AND revocada=0 AND id<>?').run(motivo || null, usuarioId, exceptoSesionId ?? -1);
  }

  /* ---------- límite de intentos de login ---------- */
  const porIp = new Map();
  function limiteIp(ip, max = 30, ventanaMs = 60000) {
    const t = Date.now(), r = porIp.get(ip);
    if (!r || t - r.t > ventanaMs) { porIp.set(ip, { n: 1, t }); return true; }
    r.n++; return r.n <= max;
  }
  setInterval(() => { const t = Date.now(); for (const [k, v] of porIp) if (t - v.t > 120000) porIp.delete(k); }, 60000).unref();
  const bloqueado = (u) => !!u && !!u.bloqueado_hasta && Date.parse(u.bloqueado_hasta) > Date.now();
  function fallo(u) {
    const n = (u.intentos || 0) + 1;
    const seg = n >= 10 ? 900 : n >= 5 ? 60 : 0;
    db.prepare('UPDATE usuarios SET intentos=?, bloqueado_hasta=? WHERE id=?').run(n, seg ? new Date(Date.now() + seg * 1000).toISOString() : null, u.id);
  }
  const exito = (u) => db.prepare('UPDATE usuarios SET intentos=0, bloqueado_hasta=NULL WHERE id=?').run(u.id);

  function crearUsuario(usuario, nombre, rol, pin) {
    const salt = rnd(8);
    db.prepare('INSERT INTO usuarios (usuario,nombre,rol,salt,pin_hash) VALUES (?,?,?,?,?)').run(String(usuario).toLowerCase(), nombre, rol, salt, hashPin(pin, salt));
  }
  const falsoSalt = rnd(8), falsoHash = hashPin('x', falsoSalt);
  return { ahora, rnd, sha, audit, evento, verificarCadena, crearSesion, validarToken, sesionVigente, revocar, revocarUsuario,
    limiteIp, bloqueado, fallo, exito, crearUsuario, hashPin, igual, validarPin, falso: { salt: falsoSalt, hash: falsoHash } };
};
module.exports.hashPin = hashPin; module.exports.validarPin = validarPin; module.exports.igual = igual;
