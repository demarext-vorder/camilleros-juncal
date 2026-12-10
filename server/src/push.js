'use strict';
/**
 * Notificaciones push por Firebase Cloud Messaging (API HTTP v1). DESHABILITADO por defecto.
 * Se activa solo con FCM_CREDENCIALES = ruta al JSON de la cuenta de servicio del proyecto Firebase PROPIO del sanatorio.
 * El mensaje es de datos y genérico (solo el tipo de evento): nunca lleva nombre, DNI, cama ni destino; la app consulta el detalle al servidor.
 */
const crypto = require('crypto');
const fs = require('fs');

module.exports = function crearPush(db, cfg, log = () => {}) {
  let cuenta = null;
  if (cfg.FCM_CREDENCIALES) {
    try { cuenta = JSON.parse(fs.readFileSync(cfg.FCM_CREDENCIALES, 'utf8')); if (!cuenta.private_key || !cuenta.client_email || !cuenta.project_id) throw new Error('faltan campos'); }
    catch (e) { log(`FCM: credenciales inválidas (${e.message}); push deshabilitado`); cuenta = null; }
  }
  const habilitado = () => !!cuenta;
  const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
  let acceso = null; // { token, vence }

  async function tokenAcceso() {
    if (acceso && acceso.vence > Date.now() + 60000) return acceso.token;
    const ahora = Math.floor(Date.now() / 1000), uri = cuenta.token_uri || 'https://oauth2.googleapis.com/token';
    const cuerpo = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: cuenta.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: uri, iat: ahora, exp: ahora + 3600 })}`;
    const firma = crypto.sign('RSA-SHA256', Buffer.from(cuerpo), cuenta.private_key).toString('base64url');
    const r = await fetch(uri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${cuerpo}.${firma}` }) });
    if (!r.ok) throw new Error(`OAuth ${r.status}`);
    const j = await r.json(); acceso = { token: j.access_token, vence: Date.now() + (j.expires_in || 3600) * 1000 }; return acceso.token;
  }

  async function enviar(token, tipo) {
    const base = cfg.FCM_URL_BASE || 'https://fcm.googleapis.com';
    const r = await fetch(`${base}/v1/projects/${cuenta.project_id}/messages:send`, { method: 'POST', headers: { Authorization: `Bearer ${await tokenAcceso()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token, data: { tipo }, android: { priority: 'HIGH', ttl: '60s' } } }) });
    if (r.status === 404 || r.status === 400) { db.prepare('DELETE FROM dispositivos WHERE token=?').run(token); return 'descartado'; } // token vencido o inválido
    if (!r.ok) throw new Error(`FCM ${r.status}`);
    db.prepare('UPDATE dispositivos SET ultimo_uso=? WHERE token=?').run(new Date().toISOString(), token); return 'ok';
  }

  /** Avisa a una lista de usuarios (ids). No bloquea ni rompe la operación si FCM falla. */
  async function avisar(usuarioIds, tipo) {
    if (!habilitado() || !usuarioIds.length) return;
    const toks = db.prepare(`SELECT token FROM dispositivos WHERE usuario_id IN (${usuarioIds.map(() => '?').join(',')})`).all(...usuarioIds);
    await Promise.allSettled(toks.map((t) => enviar(t.token, tipo).catch((e) => log(`FCM: ${e.message}`))));
  }
  /** Camilleros en turno a quienes les corresponde un traslado nuevo (respeta la asignación). */
  const alNuevo = (t) => avisar(db.prepare("SELECT id FROM usuarios WHERE rol='camillero' AND activo=1 AND en_turno=1" + (t.asignado_a ? ' AND id=?' : '')).all(...(t.asignado_a ? [t.asignado_a] : [])).map((u) => u.id), 'nueva');
  return { habilitado, avisar, alNuevo };
};
