'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { lanzar } = require('./helpers');

const TOKEN_A = 'tokenCarlosCarlosCarlosCarlos0001', TOKEN_B = 'tokenLuciaLuciaLuciaLuciaLucia02', TOKEN_MAL = 'tokenVencidoVencidoVencido00003';
function fcmSimulado() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const recibidos = []; let jwtOk = false;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      if (req.url === '/token') {
        const as = new URLSearchParams(b).get('assertion') || '', [h, c, f] = as.split('.');
        jwtOk = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(f, 'base64url')); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ access_token: 'acceso-simulado', expires_in: 3600 }));
      }
      const j = JSON.parse(b); recibidos.push({ url: req.url, auth: req.headers.authorization, cuerpo: j });
      res.statusCode = j.message.token === TOKEN_MAL ? 404 : 200; res.setHeader('Content-Type', 'application/json'); res.end('{}');
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${srv.address().port}`;
    const cred = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fcm-')), 'cuenta.json');
    fs.writeFileSync(cred, JSON.stringify({ project_id: 'proyecto-prueba', client_email: 'prueba@proyecto-prueba.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: `${base}/token` }));
    ok({ base, cred, recibidos, jwtOk: () => jwtOk, cerrar: () => srv.close() });
  }));
}
const esperar = async (fn, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 30)); } return false; };

test('push deshabilitado por defecto: se registran dispositivos pero no se envía nada', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const c1 = await s.login('carlos', '1111');
  const r = await s.api('/dispositivos', { metodo: 'POST', token: c1, cuerpo: { token: TOKEN_A } });
  assert.equal(r.status, 200); assert.equal(r.body.push, false);
  assert.equal((await s.api('/dispositivos', { metodo: 'POST', token: c1, cuerpo: { token: 'corto' } })).status, 400);
  assert.equal((await s.api('/dispositivos', { metodo: 'POST', cuerpo: { token: TOKEN_A } })).status, 401);
});

test('push con FCM simulado: aviso genérico solo a quien corresponde, sin datos del paciente, y descarta tokens vencidos', async (t) => {
  const f = await fcmSimulado(); t.after(f.cerrar);
  const s = await lanzar({ MODO: 'demo', FCM_CREDENCIALES: f.cred, FCM_URL_BASE: f.base }); t.after(s.parar);
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111'), c2 = await s.login('lucia', '1111'), adm = await s.login('admin', '1234');
  for (const [tok, tk] of [[c1, TOKEN_A], [c2, TOKEN_B]]) { await s.api('/turno', { metodo: 'POST', token: tok, cuerpo: { en_turno: true } }); assert.equal((await s.api('/dispositivos', { metodo: 'POST', token: tok, cuerpo: { token: tk } })).body.push, true); }
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0], dest = (await s.api('/lugares', { token: cm })).body.find((l) => l.nombre === 'Tomografía');
  const usuarios = (await s.api('/usuarios', { token: adm })).body, lucia = usuarios.find((u) => u.usuario === 'lucia');

  // traslado asignado a Lucía: solo su dispositivo recibe el aviso
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: dest.id, asignado_a: lucia.id } })).body;
  assert.ok(await esperar(() => f.recibidos.length >= 1));
  assert.equal(f.recibidos.length, 1); assert.equal(f.recibidos[0].cuerpo.message.token, TOKEN_B);
  assert.equal(f.recibidos[0].auth, 'Bearer acceso-simulado'); assert.ok(f.jwtOk(), 'el JWT está firmado con la clave de la cuenta de servicio');
  assert.equal(f.recibidos[0].url, '/v1/projects/proyecto-prueba/messages:send');
  const crudo = JSON.stringify(f.recibidos[0].cuerpo);
  assert.deepEqual(f.recibidos[0].cuerpo.message.data, { tipo: 'nueva' });
  for (const prohibido of [pac.nombre, String(pac.dni), pac.cama, dest.nombre, 'Tomograf']) assert.ok(!crudo.includes(prohibido), `el push no debe incluir "${prohibido}"`);
  assert.equal(f.recibidos[0].cuerpo.message.android.priority, 'HIGH');

  // sin asignación: les llega a todos los que están en turno
  await s.api(`/traslados/${tr.id}/asignar`, { metodo: 'POST', token: cm, cuerpo: { camillero_id: null } });
  assert.ok(await esperar(() => f.recibidos.length >= 3));
  assert.deepEqual(f.recibidos.slice(1).map((x) => x.cuerpo.message.token).sort(), [TOKEN_A, TOKEN_B]);

  // mensaje del conmutador: push 'mensaje' solo al destinatario
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 }); const antes = f.recibidos.length;
  await s.api('/mensajes', { metodo: 'POST', token: cm, cuerpo: { traslado_id: tr.id, texto: 'hola' } });
  assert.ok(await esperar(() => f.recibidos.length > antes)); const u = f.recibidos[f.recibidos.length - 1];
  assert.equal(u.cuerpo.message.token, TOKEN_A); assert.deepEqual(u.cuerpo.message.data, { tipo: 'mensaje' });

  // token vencido: FCM responde 404 y el servidor lo descarta
  await s.api('/dispositivos', { metodo: 'POST', token: c1, cuerpo: { token: TOKEN_MAL } });
  await s.api(`/traslados/${tr.id}/liberar`, { metodo: 'POST', token: c1 });
  assert.ok(await esperar(() => f.recibidos.some((x) => x.cuerpo.message.token === TOKEN_MAL)));
  await new Promise((r) => setTimeout(r, 300));
  await s.api('/dispositivos', { metodo: 'DELETE', token: c1, cuerpo: { token: TOKEN_A } });
});

test('credenciales de FCM inválidas: el servidor arranca igual con push deshabilitado', async (t) => {
  const mal = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fcm-')), 'mal.json'); fs.writeFileSync(mal, '{"no":"sirve"}');
  const s = await lanzar({ MODO: 'demo', FCM_CREDENCIALES: mal }); t.after(s.parar);
  const c1 = await s.login('carlos', '1111');
  assert.equal((await s.api('/dispositivos', { metodo: 'POST', token: c1, cuerpo: { token: TOKEN_A } })).body.push, false);
  assert.ok(s.salida().includes('push deshabilitado'));
});
