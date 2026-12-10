'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { lanzar } = require('./helpers');

async function base(s) {
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111'), adm = await s.login('admin', '1234');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  const L = (await s.api('/lugares', { token: cm })).body; const por = (n) => L.find((l) => l.nombre === n);
  const cat = (await s.api('/catalogos', { token: cm })).body;
  return { cm, c1, adm, pac, por, cat };
}
const ir = async (s, c1, trId, codigo, extra = {}) => s.api(`/traslados/${trId}/completar`, { metodo: 'POST', token: c1, cuerpo: { codigo, ...extra } });
async function hastaEnTraslado(s, { cm, c1, pac }, cuerpo) {
  const tr = await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, ...cuerpo } });
  assert.equal(tr.status, 200, JSON.stringify(tr.body));
  await s.api(`/traslados/${tr.body.id}/aceptar`, { metodo: 'POST', token: c1 });
  assert.equal((await s.api(`/traslados/${tr.body.id}/retirar`, { metodo: 'POST', token: c1, cuerpo: { codigo: '3122244401' } })).status, 200);
  return tr.body;
}

test('catálogos: vienen cargados, son configurables solo por admin y el camillero no ve códigos de accesorios', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, adm, cat } = await base(s);
  assert.ok(cat.tipos_sitio.length >= 9 && cat.medios_transporte.length >= 3 && cat.accesorios.length >= 6 && cat.motivos_pausa.length === 8);
  assert.ok(cat.medios_transporte.some((m) => m.nombre === 'Silla de ruedas'));
  assert.equal((await s.api('/medios-transporte', { metodo: 'POST', token: cm, cuerpo: { nombre: 'Camilla bariátrica' } })).status, 403);
  assert.equal((await s.api('/medios-transporte', { metodo: 'POST', token: adm, cuerpo: { nombre: 'Camilla bariátrica', requiere_validacion: true } })).status, 200);
  assert.equal((await s.api('/accesorios', { metodo: 'POST', token: adm, cuerpo: { nombre: 'Bomba de infusión', requiere_verificacion: true } })).status, 200);
  const c2 = (await s.api('/catalogos', { token: c1 })).body;
  assert.ok(c2.medios_transporte.some((m) => m.nombre === 'Camilla bariátrica'));
  assert.ok(c2.accesorios.every((a) => !('codigo' in a)), 'el camillero no recibe los códigos de verificación');
  const lug = (await s.api('/lugares', { token: adm })).body[0];
  assert.equal((await s.api(`/lugares/${lug.id}`, { metodo: 'PATCH', token: adm, cuerpo: { tipo_sitio_id: cat.tipos_sitio.find((x) => x.codigo === 'consultorio').id } })).status, 200);
  assert.equal((await s.api(`/lugares/${lug.id}`, { metodo: 'PATCH', token: adm, cuerpo: { tipo_sitio_id: 9999 } })).status, 400);
});

test('destinos múltiples: se verifican uno por uno y en orden; solo el último finaliza', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const ctx = await base(s); const { c1, por } = ctx;
  const tr = await hastaEnTraslado(s, ctx, { destinos: [por('Tomografía').id, por('Rayos X').id, por('Laboratorio').id], medio_transporte_id: ctx.cat.medios_transporte[0].id });
  assert.equal(tr.destinos_total, 3); assert.equal(tr.destino, 'Tomografía'); assert.equal(tr.destino_num, 1);
  assert.equal((await ir(s, c1, tr.id, 'LUG-RX01')).status, 409, 'no se puede saltar un destino');
  assert.equal((await ir(s, c1, tr.id, 'LUG-LAB1')).status, 409);
  const a = await ir(s, c1, tr.id, 'LUG-TC01'); assert.equal(a.status, 200);
  assert.equal(a.body.estado, 'EN_TRASLADO'); assert.equal(a.body.destino, 'Rayos X'); assert.equal(a.body.destino_num, 2);
  assert.equal((await ir(s, c1, tr.id, 'LUG-TC01')).status, 409, 'un destino ya verificado no se repite');
  assert.equal((await ir(s, c1, tr.id, 'LUG-RX01')).body.destino, 'Laboratorio');
  const fin = await ir(s, c1, tr.id, 'LUG-LAB1', { nota: 'ok' }); assert.equal(fin.body.estado, 'COMPLETADA');
  const ev = (await s.api(`/traslados/${tr.id}/eventos`, { token: ctx.cm })).body.map((e) => e.tipo);
  assert.equal(ev.filter((x) => x === 'DESTINO_VERIFICADO').length, 2); assert.ok(ev.includes('COMPLETADA'));
});

test('ida y vuelta: exige lugar de origen y termina con el retorno verificado', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const ctx = await base(s); const { cm, c1, pac, por } = ctx;
  assert.equal((await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id, ida_y_vuelta: true } })).status, 400);
  assert.equal((await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destinos: [por('Tomografía').id, por('Tomografía').id] } })).status, 400, 'destinos consecutivos repetidos');
  const tr = await hastaEnTraslado(s, ctx, { destino_id: por('Tomografía').id, ida_y_vuelta: true, origen_lugar_id: por('Terapia Intensiva').id });
  assert.equal(tr.destinos_total, 2); assert.equal(tr.destinos[1].es_retorno, true);
  const ida = await ir(s, c1, tr.id, 'LUG-TC01'); assert.equal(ida.body.estado, 'EN_TRASLADO'); assert.equal(ida.body.destino, 'Terapia Intensiva');
  assert.equal((await ir(s, c1, tr.id, 'LUG-UTI1')).body.estado, 'COMPLETADA');
});

test('pausas: un traslado pausado sigue activo y con responsable; no se verifica destino en pausa', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const ctx = await base(s); const { cm, c1, por } = ctx;
  const w = await s.conectarWs(cm); await w.esperar(() => w.msgs.length);
  const tr = await hastaEnTraslado(s, ctx, { destino_id: por('Tomografía').id });
  const pz = (cuerpo) => s.api(`/traslados/${tr.id}/pausar`, { metodo: 'POST', token: c1, cuerpo });
  assert.equal((await pz({ motivo: 'INVENTADO' })).status, 400);
  assert.equal((await pz({ motivo: 'OTRO' })).status, 400, 'OTRO exige descripción');
  const p = await pz({ motivo: 'ASCENSOR' }); assert.equal(p.status, 200); assert.equal(p.body.pausa_activa.motivo, 'Espera de ascensor');
  assert.equal(p.body.estado, 'EN_TRASLADO'); assert.ok(p.body.camillero_id);
  assert.equal((await pz({ motivo: 'ASCENSOR' })).status, 409, 'no se pausa dos veces');
  assert.equal((await ir(s, c1, tr.id, 'LUG-TC01')).body.codigo, 'PAUSADO');
  assert.ok(await w.esperar(() => w.msgs.some((m) => m.pausada && m.traslado.pausa_activa)), 'el conmutador recibe la pausa al instante');
  assert.equal((await s.api('/traslados', { token: cm })).body.find((x) => x.id === tr.id).pausa_activa.motivo, 'Espera de ascensor');
  await new Promise((r) => setTimeout(r, 1100));
  const r = await s.api(`/traslados/${tr.id}/reanudar`, { metodo: 'POST', token: c1 });
  assert.equal(r.status, 200); assert.equal(r.body.pausa_activa, null); assert.ok(r.body.pausa_acumulada_seg >= 1);
  assert.equal((await s.api(`/traslados/${tr.id}/reanudar`, { metodo: 'POST', token: c1 })).status, 409);
  const hist = (await s.api(`/traslados/${tr.id}/pausas`, { token: cm })).body; assert.equal(hist.length, 1); assert.ok(hist[0].duracion_seg >= 1 && hist[0].fin);
  assert.equal((await ir(s, c1, tr.id, 'LUG-TC01')).body.estado, 'COMPLETADA');
  w.ws.close();
});

test('accesorios: se asocian al traslado y los que requieren verificación se validan por su código', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const ctx = await base(s); const { cm, c1, pac, por, cat } = ctx;
  const oxi = cat.accesorios.find((a) => a.nombre === 'Oxígeno'), suero = cat.accesorios.find((a) => a.nombre === 'Suero');
  assert.equal((await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id, accesorios: [99999] } })).status, 400);
  const tr = await hastaEnTraslado(s, ctx, { destino_id: por('Tomografía').id, accesorios: [oxi.id, suero.id] });
  assert.deepEqual(tr.accesorios.map((a) => [a.nombre, a.verificado]).sort(), [['Oxígeno', false], ['Suero', false]]);
  const v = (id, codigo) => s.api(`/traslados/${tr.id}/accesorios/${id}/verificar`, { metodo: 'POST', token: c1, cuerpo: { codigo } });
  assert.equal((await v(oxi.id, 'ACC-MONITOR')).status, 409, 'código de otro accesorio');
  assert.equal((await v(oxi.id, 'ACC-OXIGENO')).status, 200);
  assert.equal((await v(suero.id)).status, 200, 'sin verificación obligatoria alcanza con confirmar');
  assert.equal((await v(12345)).status, 404);
  const n = (await s.api('/traslados', { token: c1 })).body.find((x) => x.id === tr.id);
  assert.ok(n.accesorios.every((a) => a.verificado));
});

test('pacientes y usuarios: identificadores diferenciados, legajo y último ingreso', async (t) => {
  const s = await lanzar({ MODO: 'demo', INGRESOS_API_KEY: 'k-de-prueba-123' }); t.after(s.parar);
  const { cm, adm } = await base(s);
  await s.api('/pacientes/import', { metodo: 'POST', cabeceras: { 'X-Api-Key': 'k-de-prueba-123' }, cuerpo: [{ dni: '777', nombre: 'Nuevo, Pac', pulsera: 'PUL-777', historia: 'HC-777', numeroAdmision: 'ADM-5', habitacion: '210', piso: '2' }] });
  const p = (await s.api('/pacientes?q=777', { token: cm })).body[0];
  assert.equal(p.numero_admision, 'ADM-5'); assert.equal(p.habitacion, '210'); assert.equal(p.piso, '2'); assert.equal(p.historia, 'HC-777'); assert.ok(!('pulsera' in p), 'la pulsera no se expone en las búsquedas');
  await s.api('/usuarios', { metodo: 'POST', token: adm, cuerpo: { usuario: 'nuevo1', nombre: 'Nuevo Camillero', rol: 'camillero', pin: '5827', legajo: 'L-2201', contacto: '1155550000' } });
  await s.login('nuevo1', '5827');
  const u = (await s.api('/usuarios', { token: adm })).body.find((x) => x.usuario === 'nuevo1');
  assert.equal(u.legajo, 'L-2201'); assert.ok(u.ultimo_login);
});
