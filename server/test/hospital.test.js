'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { lanzar } = require('./helpers');
const { crear, PACIENTES } = require('../tools/hospital-simulado');

const MAPEO = JSON.stringify({ lista: 'datos.items', dni: 'documento', nombre: 'apellidoNombre', historia: 'hc', cama: 'ubicacion.cama', sector: 'ubicacion.servicio', pulsera: 'pulsera',
  oxigeno: 'oxigeno', aislamiento: 'aislamiento', movilidad: 'movilidad', numero_admision: 'admision' });
const levantar = (pacientes) => { const h = crear(pacientes ? { pacientes } : {}); return new Promise((ok) => h.srv.listen(0, '127.0.0.1', () => ok({ ...h, url: `http://127.0.0.1:${h.srv.address().port}/pacientes` }))); };
const env = (url, extra = {}) => ({ MODO: 'integracion', ADMIN_PIN: '482916', HOSPITAL_HABILITADO: '1', HOSPITAL_PERMITIR_HTTP: '1', HOSPITAL_URL: url, HOSPITAL_TOKEN: 'token-simulado', HOSPITAL_MAPEO: MAPEO, HOSPITAL_TIMEOUT_MS: '800', ...extra });
const sincro = async (s, tok) => { let r; for (let i = 0; i < 30; i++) { r = await s.api('/integracion/sincronizar', { metodo: 'POST', token: tok }); if (!/en curso/.test(JSON.stringify(r.body))) break; await new Promise((x) => setTimeout(x, 100)); } return r; };
const admin = (s) => s.login('admin', '482916');

test('nunca se conecta si no corresponde: modos demo/propio, integración sin habilitar o URL http sin permiso', async (t) => {
  const h = await levantar(); t.after(() => h.srv.close());
  const casos = [
    { MODO: 'demo', HOSPITAL_HABILITADO: '1', HOSPITAL_URL: h.url, HOSPITAL_PERMITIR_HTTP: '1', HOSPITAL_TOKEN: 'token-simulado' },
    { MODO: 'propio', ADMIN_PIN: '482916', HOSPITAL_HABILITADO: '1', HOSPITAL_URL: h.url, HOSPITAL_PERMITIR_HTTP: '1' },
    { MODO: 'integracion', ADMIN_PIN: '482916', HOSPITAL_URL: h.url, HOSPITAL_PERMITIR_HTTP: '1', HOSPITAL_TOKEN: 'token-simulado' },            // sin HOSPITAL_HABILITADO
    { MODO: 'integracion', ADMIN_PIN: '482916', HOSPITAL_HABILITADO: '1', HOSPITAL_URL: h.url, HOSPITAL_TOKEN: 'token-simulado' },            // http sin permiso
  ];
  for (const c of casos) {
    const s = await lanzar(c); const tok = await s.login('admin', c.ADMIN_PIN || '1234');
    const e = (await s.api('/integracion/estado', { token: tok })).body;
    assert.equal(e.habilitado, false, JSON.stringify(c)); assert.ok(e.motivo);
    assert.equal((await s.api('/integracion/sincronizar', { metodo: 'POST', token: tok })).status, 409); s.parar();
  }
  assert.equal(h.visto.pedidos, 0, 'el servidor hospitalario no recibió ningún pedido');
});

test('integración con servidor simulado: importa, valida, descarta basura, audita y protege el estado', async (t) => {
  const h = await levantar(); t.after(() => h.srv.close());
  const s = await lanzar(env(h.url)); t.after(s.parar);
  const tok = await admin(s);
  const e = (await s.api('/integracion/estado', { token: tok })).body; assert.equal(e.habilitado, true);
  assert.ok(!JSON.stringify(e).includes('token-simulado') && !('url' in e && e.url.includes('pacientes')), 'el estado no expone credenciales ni la ruta completa');
  const r = await sincro(s, tok); assert.equal(r.status, 200);
  assert.equal(r.body.importados, 2); assert.equal(r.body.descartados, 1); assert.equal(h.visto.ultimaAuth, 'Bearer token-simulado');
  const pacs = (await s.api('/pacientes?q=Ficticio', { token: tok })).body; assert.equal(pacs.length, 2);
  assert.ok(pacs.every((p) => String(p.dni).startsWith('9000')));
  assert.ok((await s.api('/auditoria', { token: tok })).body.some((a) => a.tipo === 'INTEGRACION_SYNC'));
  await s.api('/usuarios', { metodo: 'POST', token: tok, cuerpo: { usuario: 'cam1', nombre: 'Cam Uno', rol: 'camillero', pin: '739204' } });
  const c1 = await s.login('cam1', '739204');
  assert.equal((await s.api('/integracion/estado', { token: c1 })).status, 403); assert.equal((await s.api('/integracion/sincronizar', { metodo: 'POST', token: c1 })).status, 403);
});

test('fallas del sistema externo: error visible, sin borrar datos ya importados ni caerse', async (t) => {
  const h = await levantar(); t.after(() => h.srv.close());
  const s = await lanzar(env(h.url)); t.after(s.parar); const tok = await admin(s);
  await sincro(s, tok);
  for (const modo of ['500', 'basura', 'sinlista', 'enorme', 'lento']) {
    const s2 = await lanzar(env(`${h.url}?modo=${modo}`)); const t2 = await admin(s2);
    await s2.api('/integracion/sincronizar', { metodo: 'POST', token: t2 }); // puede responder "en curso" si la de arranque aún corre
    let e; for (let i = 0; i < 40; i++) { e = (await s2.api('/integracion/estado', { token: t2 })).body; if (e.ultimo_error) break; await new Promise((r) => setTimeout(r, 100)); }
    assert.equal((await s2.api('/integracion/sincronizar', { metodo: 'POST', token: t2 })).status, 409, `modo ${modo}`);
    assert.ok(e.ultimo_error, `modo ${modo}: debe registrar el error`); assert.equal(e.importados, 0); s2.parar();
  }
  assert.equal((await s.api('/pacientes?q=Ficticio', { token: tok })).body.length, 2, 'los pacientes ya importados siguen ahí');
  const mal = await lanzar(env(h.url, { HOSPITAL_TOKEN: 'token-incorrecto' })); const tm = await admin(mal);
  assert.equal((await mal.api('/integracion/sincronizar', { metodo: 'POST', token: tm })).status, 409); mal.parar();
});

test('seguridad de identidad: si cambia la pulsera de un paciente con traslado activo, no se pisa', async (t) => {
  const datos = PACIENTES.map((p) => ({ ...p, ubicacion: { ...p.ubicacion } }));
  const h = await levantar(datos); t.after(() => h.srv.close());
  const s = await lanzar(env(h.url)); t.after(s.parar); const tok = await admin(s);
  await sincro(s, tok);
  await s.api('/lugares', { metodo: 'POST', token: tok, cuerpo: { nombre: 'Destino X', codigo: 'LUG-X' } });
  await s.api('/usuarios', { metodo: 'POST', token: tok, cuerpo: { usuario: 'cm1', nombre: 'Conm Uno', rol: 'conmutador', pin: '739204' } });
  const cm = await s.login('cm1', '739204');
  const pac = (await s.api('/pacientes?q=Ana', { token: cm })).body[0], dest = (await s.api('/lugares', { token: cm })).body.find((l) => l.codigo === 'LUG-X');
  assert.equal((await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: dest.id } })).status, 200);
  datos[0].pulsera = 'SIM9999999'; // el sistema externo "cambia" la pulsera
  await sincro(s, tok);
  const aud = (await s.api('/auditoria', { token: tok })).body.find((a) => a.tipo === 'INTEGRACION_SYNC' && /no modificadas/.test(a.detalle || ''));
  assert.ok(aud, 'queda registrado el conflicto');
});
