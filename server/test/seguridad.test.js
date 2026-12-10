'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { lanzar } = require('./helpers');

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('sesiones: token por URL rechazado, logout revoca, expiración efectiva', async (t) => {
  const s = await lanzar({ MODO: 'demo', SESION_IDLE_MIN: '0.03' }); t.after(s.parar);
  const tok = await s.login('conmutador', '1234'); assert.ok(tok);
  assert.equal((await s.api('/me', { token: tok })).status, 200);
  const r = await fetch(`${s.base}/api/me?token=${tok}`); assert.equal(r.status, 401, 'el token por query string no debe aceptarse');
  await pausa(2200);
  assert.equal((await s.api('/me', { token: tok })).status, 401, 'la sesión inactiva debe vencer');
  const t2 = await s.login('conmutador', '1234');
  await s.api('/logout', { metodo: 'POST', token: t2 });
  assert.equal((await s.api('/me', { token: t2 })).status, 401, 'tras el logout el token queda revocado');
});

test('login: bloqueo tras intentos fallidos y mensajes uniformes', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const a = await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'noexiste', pin: '1234' } });
  const b = await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'carlos', pin: '9999' } });
  assert.equal(a.status, 401); assert.equal(b.status, 401); assert.equal(a.body.error, b.body.error);
  for (let i = 0; i < 5; i++) await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'lucia', pin: '0000' } });
  const bloq = await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'lucia', pin: '1111' } });
  assert.equal(bloq.status, 429, 'tras 5 fallos la cuenta se bloquea aunque el PIN sea correcto');
});

test('WebSocket: sin ticket no entra, ticket de un solo uso, no acepta token en la URL', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const tok = await s.login('carlos', '1111');
  const sin = await s.conectarWs(tok, { enviarAuth: false });
  assert.ok(await sin.esperar(() => sin.cierre === 4001, 7000), 'sin auth en 5 s se cierra');
  const malo = await s.conectarWs(tok, { ticket: 'inventado' });
  assert.ok(await malo.esperar(() => malo.cierre === 4001), 'ticket inválido');
  const ok = await s.conectarWs(tok);
  assert.ok(await ok.esperar(() => ok.msgs.some((m) => m.tipo === 'listo')), 'ticket válido entra');
  const reuso = await s.conectarWs(tok, { ticket: ok.ticket });
  assert.ok(await reuso.esperar(() => reuso.cierre === 4001), 'el ticket no se puede reutilizar');
  const WebSocket = require('ws');
  const viejo = new WebSocket(`ws://127.0.0.1:${s.port}/ws?token=${tok}`); const cod = [];
  viejo.on('close', (c) => cod.push(c)); viejo.on('message', () => cod.push('msg'));
  await pausa(300); assert.ok(!cod.includes('msg'), 'el token en la URL ya no autentica');
  ok.ws.close(); reuso.ws.close(); viejo.close();
});

async function preparar(s) {
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111'), c2 = await s.login('lucia', '1111'), c3 = await s.login('marcos', '1111');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  await s.api('/turno', { metodo: 'POST', token: c2, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  const lug = (await s.api('/lugares', { token: cm })).body.find((l) => l.nombre === 'Tomografía');
  return { cm, c1, c2, c3, pac, lug };
}

test('WebSocket: filtrado por rol/turno/asignación y sin datos de más', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, c2, c3, pac, lug } = await preparar(s);
  const w1 = await s.conectarWs(c1), w2 = await s.conectarWs(c2), w3 = await s.conectarWs(c3), wc = await s.conectarWs(cm);
  await Promise.all([w1, w2, w3, wc].map((w) => w.esperar(() => w.msgs.length > 0)));
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  await w1.esperar(() => w1.msgs.some((m) => m.tipo === 'nueva'));
  assert.ok(w1.msgs.some((m) => m.tipo === 'nueva') && w2.msgs.some((m) => m.tipo === 'nueva'), 'camilleros en turno reciben la nueva');
  assert.ok(!w3.msgs.some((m) => m.tipo === 'nueva'), 'camillero fuera de turno no recibe nada');
  const n = w1.msgs.find((m) => m.tipo === 'nueva').traslado;
  for (const k of ['historia', 'destino_codigo', 'emisor']) assert.ok(!(k in n), `el camillero no debe recibir ${k}`);
  assert.notEqual(n.dni, pac.dni, 'DNI enmascarado para el camillero');
  const nc = wc.msgs.find((m) => m.tipo === 'nueva').traslado;
  assert.ok(!('destino_codigo' in nc), 'ni el conmutador recibe el código QR esperado');
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 });
  await w2.esperar(() => w2.msgs.some((m) => m.tipo === 'actualizada'));
  const para2 = w2.msgs.find((m) => m.tipo === 'actualizada').traslado;
  assert.deepEqual(Object.keys(para2).sort(), ['camillero', 'camillero_id', 'estado', 'id'], 'otro camillero recibe solo lo mínimo para cerrar su alerta');
  assert.ok(!w3.msgs.some((m) => m.tipo === 'actualizada'), 'camillero fuera de turno sigue sin recibir');
  const hdr = await s.api('/traslados', { token: c2 }); assert.ok(!JSON.stringify(hdr.body).includes('"destino_codigo"'));
  [w1, w2, w3, wc].forEach((w) => w.ws.close());
});

test('WS: al desactivar un usuario o revocar la sesión se cierra el socket abierto', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const adm = await s.login('admin', '1234'), c = await s.login('marcos', '1111');
  const w = await s.conectarWs(c); await w.esperar(() => w.msgs.length);
  const id = (await s.api('/usuarios', { token: adm })).body.find((u) => u.usuario === 'marcos').id;
  await s.api(`/usuarios/${id}`, { metodo: 'PATCH', token: adm, cuerpo: { activo: false } });
  assert.ok(await w.esperar(() => w.cierre !== null), 'socket cerrado al desactivar');
  assert.equal((await s.api('/me', { token: c })).status, 401, 'y la sesión ya no sirve');
  const c2 = await s.login('lucia', '1111'); const w2 = await s.conectarWs(c2); await w2.esperar(() => w2.msgs.length);
  await s.api('/logout', { metodo: 'POST', token: c2 });
  assert.ok(await w2.esperar(() => w2.cierre !== null), 'socket cerrado al cerrar sesión');
});

test('pulsera: coincidencia exacta; fragmentos, DNI, historia y ambiguos se rechazan', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, lug } = await preparar(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 });
  const ret = (codigo, extra = {}) => s.api(`/traslados/${tr.id}/retirar`, { metodo: 'POST', token: c1, cuerpo: { codigo, ...extra } });
  for (const mal of ['31222444', 'HC-10250', '312224440', '3122244401-XX', 'x 3122244401', '3122244401;DROP', '']) {
    const r = await ret(mal); assert.ok([404, 409].includes(r.status), `debe rechazar "${mal}" (dio ${r.status})`);
  }
  const otra = await ret('2034567801'); assert.equal(otra.status, 409); assert.equal(otra.body.codigo, 'PACIENTE_INCORRECTO');
  assert.ok(!JSON.stringify(otra.body).includes('González'), 'no revela de quién es la otra pulsera');
  assert.equal((await ret('3122244401')).status, 200);
});

test('pulsera ambigua (dos pacientes con el mismo código) se rechaza', async (t) => {
  const s = await lanzar({ MODO: 'demo', INGRESOS_API_KEY: 'k-de-prueba-123' }); t.after(s.parar);
  const { cm, c1, pac, lug } = await preparar(s);
  const imp = await s.api('/pacientes/import', { metodo: 'POST', cabeceras: { 'X-Api-Key': 'k-de-prueba-123' }, cuerpo: [{ dni: '55555555', nombre: 'Duplicado, Pa', pulsera: '3122244401' }] });
  assert.equal(imp.body.importados, 1);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 });
  const r = await s.api(`/traslados/${tr.id}/retirar`, { metodo: 'POST', token: c1, cuerpo: { codigo: '3122244401' } });
  assert.equal(r.status, 409); assert.equal(r.body.codigo, 'AMBIGUA');
  assert.equal((await s.api('/pacientes/import', { metodo: 'POST', cabeceras: { 'X-Api-Key': 'otra' }, cuerpo: [] })).status, 401);
});

test('destino: el QR esperado no viaja al cliente y la verificación es exacta', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, lug } = await preparar(s);
  assert.ok(!('codigo' in (await s.api('/lugares', { token: c1 })).body[0]), 'el camillero no recibe los códigos de lugar');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 });
  await s.api(`/traslados/${tr.id}/retirar`, { metodo: 'POST', token: c1, cuerpo: { codigo: '3122244401' } });
  const comp = (codigo) => s.api(`/traslados/${tr.id}/completar`, { metodo: 'POST', token: c1, cuerpo: { codigo, nota: 'ok' } });
  assert.equal((await comp('LUG-TC0')).status, 409); assert.equal((await comp('LUG-RX01')).status, 409);
  assert.equal((await comp('LUG-TC01')).status, 200);
});

test('aceptación simultánea: solo un camillero se queda el traslado', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, c2, pac, lug } = await preparar(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  const rs = await Promise.all([c1, c2].map((tk) => s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: tk })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  const dup = await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } });
  assert.equal(dup.status, 409, 'no se emiten dos traslados activos para el mismo paciente');
});

test('cancelación: con el paciente retirado se exige el circuito de confirmación', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, lug } = await preparar(s);
  const adm = await s.login('admin', '1234');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 });
  await s.api(`/traslados/${tr.id}/retirar`, { metodo: 'POST', token: c1, cuerpo: { codigo: '3122244401' } });
  const c = await s.api(`/traslados/${tr.id}/cancelar`, { metodo: 'POST', token: cm, cuerpo: { motivo: 'error de carga' } });
  assert.equal(c.status, 409); assert.equal(c.body.codigo, 'PACIENTE_RETIRADO');
  assert.equal((await s.api(`/traslados/${tr.id}/cancelar`, { metodo: 'POST', token: adm, cuerpo: { motivo: 'x', forzar: true } })).status, 409, 'forzar exige motivo detallado');
  assert.equal((await s.api(`/traslados/${tr.id}/confirmar-cancelacion`, { metodo: 'POST', token: cm })).status, 409, 'no se confirma sin entrega');
  assert.equal((await s.api(`/traslados/${tr.id}/solicitar-cancelacion`, { metodo: 'POST', token: cm, cuerpo: { motivo: 'paciente suspendido' } })).status, 200);
  assert.equal((await s.api(`/traslados/${tr.id}/resolver-cancelacion`, { metodo: 'POST', token: c1, cuerpo: { nota: 'ok' } })).status, 400, 'la nota debe ser descriptiva');
  assert.equal((await s.api(`/traslados/${tr.id}/resolver-cancelacion`, { metodo: 'POST', token: c1, cuerpo: { nota: 'Entregado en 304-A a enfermería' } })).status, 200);
  const fin = await s.api(`/traslados/${tr.id}/confirmar-cancelacion`, { metodo: 'POST', token: cm });
  assert.equal(fin.status, 200); assert.equal(fin.body.estado, 'CANCELADA');
});

test('roles: el camillero no accede a funciones de conmutador/admin', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { c1, cm } = await preparar(s);
  for (const [m, r] of [['GET', '/usuarios'], ['GET', '/pacientes?q=a'], ['GET', '/auditoria'], ['POST', '/traslados'], ['GET', '/equipo']])
    assert.equal((await s.api(r, { metodo: m, token: c1, cuerpo: m === 'POST' ? {} : undefined })).status, 403, `${m} ${r}`);
  assert.equal((await s.api('/usuarios', { token: cm })).status, 403, 'el conmutador tampoco es admin');
  assert.equal((await s.api('/traslados')).status, 401);
});

test('CORS: lista de orígenes autorizados (no *)', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const bien = await s.api('/health', { cabeceras: { Origin: 'https://localhost' } });
  assert.equal(bien.headers.get('access-control-allow-origin'), 'https://localhost');
  const mal = await s.api('/health', { cabeceras: { Origin: 'https://sitio-malo.example' } });
  assert.equal(mal.status, 403); assert.equal(mal.headers.get('access-control-allow-origin'), null);
});

test('auditoría: eventos encadenados detectan alteraciones; hay registro de logins', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, lug } = await preparar(s); const adm = await s.login('admin', '1234');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: lug.id } })).body;
  await s.api(`/traslados/${tr.id}/aceptar`, { metodo: 'POST', token: c1 });
  const v = await s.api('/auditoria/verificar', { token: adm }); assert.equal(v.body.ok, true); assert.ok(v.body.verificados >= 2);
  assert.ok((await s.api('/auditoria', { token: adm })).body.some((a) => a.tipo === 'LOGIN'));
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(require('path').join(s.dir, 'test.db')); db.exec("UPDATE eventos SET detalle='manipulado' WHERE id=1"); db.close();
  assert.equal((await s.api('/auditoria/verificar', { token: adm })).body.ok, false, 'la alteración se detecta');
});
