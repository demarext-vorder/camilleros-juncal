'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { lanzar } = require('./helpers');

const PULSERA = '3122244401'; // paciente ficticio de la semilla demo (Sosa)
async function base(s) {
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111'), adm = await s.login('admin', '1234');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  const L = (await s.api('/lugares', { token: cm })).body, cat = (await s.api('/catalogos', { token: cm })).body;
  return { cm, c1, adm, pac, cat, por: (n) => L.find((l) => l.nombre === n), tipo: (c) => cat.tipos_traslado.find((x) => x.codigo === c) };
}
const post = (s, tok, id, ruta, cuerpo) => s.api(`/traslados/${id}/${ruta}`, { metodo: 'POST', token: tok, cuerpo });

test('circuito SIMPLE: aceptar → verificar paciente → EN_TRASLADO (macro compatible con la v1) → destino → FINALIZADO', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, por } = await base(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  assert.equal(tr.fase, 'PENDIENTE'); assert.equal(tr.estado, 'EMITIDA');
  assert.equal((await post(s, c1, tr.id, 'completar', { codigo: 'LUG-TC01' })).status, 409, 'no se completa sin haber retirado');
  const a = (await post(s, c1, tr.id, 'aceptar')).body; assert.equal(a.fase, 'ACEPTADO'); assert.equal(a.proximo_paso, 'paciente');
  const mal = await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: 'XXXX' }); assert.equal(mal.status, 404);
  const r = (await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA })).body;
  assert.equal(r.fase, 'EN_TRASLADO'); assert.equal(r.estado, 'EN_TRASLADO'); assert.ok(r.retirado_en && r.desplazamiento_seg !== null);
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA })).status, 409, 'no se verifica dos veces');
  const f = (await post(s, c1, tr.id, 'completar', { codigo: 'LUG-TC01' })).body; assert.equal(f.fase, 'FINALIZADO'); assert.equal(f.estado, 'COMPLETADA'); assert.ok(f.total_seg >= 0);
});

test('circuito COMPLETO: medio → origen → paciente → accesorios → destino → recepción, en ese orden', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, adm, pac, por, cat, tipo } = await base(s);
  await s.api('/medios-transporte', { metodo: 'POST', token: adm, cuerpo: { codigo: 'CAMILLA-V', nombre: 'Camilla verificable', requiere_validacion: true } });
  const med = (await s.api('/catalogos', { token: cm })).body.medios_transporte.find((m) => m.codigo === 'CAMILLA-V');
  const oxi = cat.accesorios.find((x) => x.nombre === 'Oxígeno');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id, origen_lugar_id: por('Terapia Intensiva').id,
    tipo_traslado_id: tipo('COMPLETO').id, medio_transporte_id: med.id, accesorios: [oxi.id] } })).body;
  const aceptado = (await post(s, c1, tr.id, 'aceptar')).body;
  assert.deepEqual(aceptado.pasos.map((p) => p.k), ['medio', 'origen', 'paciente', 'accesorios']); assert.equal(aceptado.proximo_paso, 'medio');
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA })).body.codigo, 'ORDEN', 'no se puede saltar al paciente');
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'medio', codigo: 'OTRO' })).status, 409);
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'medio', codigo: 'CAMILLA-V' })).status, 200);
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'origen', codigo: 'LUG-TC01' })).status, 409, 'origen equivocado');
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'origen', codigo: 'LUG-UTI1' })).body.fase, 'ORIGEN_VERIFICADO');
  const p = (await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA })).body;
  assert.equal(p.fase, 'PACIENTE_VERIFICADO', 'faltan accesorios: todavía no sale'); assert.equal(p.proximo_paso, 'accesorios'); assert.equal(p.retirado_en, null);
  const ac = (await s.api(`/traslados/${tr.id}/accesorios/${oxi.id}/verificar`, { metodo: 'POST', token: c1, cuerpo: { codigo: 'ACC-OXIGENO' } })).body;
  assert.equal(ac.fase, 'EN_TRASLADO'); assert.ok(ac.retirado_en);
  const llegada = (await post(s, c1, tr.id, 'completar', { codigo: 'LUG-TC01' })).body;
  assert.equal(llegada.fase, 'EN_DESTINO'); assert.equal(llegada.estado, 'EN_TRASLADO', 'sigue activo hasta que alguien lo reciba');
  assert.equal((await post(s, c1, tr.id, 'recepcion', { receptor: 'x' })).status, 400, 'se exige quién recibió');
  const fin = (await post(s, c1, tr.id, 'recepcion', { receptor: 'Enf. Ficticia', nota: 'sin novedades' })).body;
  assert.equal(fin.fase, 'FINALIZADO'); assert.equal(fin.estado, 'COMPLETADA');
});

test('pausa/demora/reanudar conservan la fase y no rompen el estado macro', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, por } = await base(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  await post(s, c1, tr.id, 'aceptar');
  const p1 = (await post(s, c1, tr.id, 'pausar', { motivo: 'OTRO', observacion: 'ascensor ocupado' })).body;
  assert.equal(p1.fase, 'PAUSADO'); assert.equal(p1.estado, 'ACEPTADA'); assert.equal((await post(s, c1, tr.id, 'pausar', { motivo: 'OTRO', observacion: 'otra vez' })).status, 409);
  assert.equal((await post(s, c1, tr.id, 'reanudar')).body.fase, 'ACEPTADO');
  await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  const d = (await post(s, c1, tr.id, 'pausar', { motivo: 'OTRO', observacion: 'espera de ascensor', tipo: 'DEMORA' })).body;
  assert.equal(d.fase, 'DEMORADO'); assert.equal(d.estado, 'EN_TRASLADO');
  assert.equal((await post(s, c1, tr.id, 'reanudar')).body.fase, 'REANUDADO');
  assert.equal((await post(s, c1, tr.id, 'completar', { codigo: 'LUG-TC01' })).body.fase, 'FINALIZADO');
});

test('asignar, reasignar (solo antes de retirar al paciente), postergar y reactivar', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, adm, pac, por } = await base(s);
  const us = (await s.api('/usuarios', { token: adm })).body.filter((u) => u.rol === 'camillero');
  const cam = us.find((u) => u.usuario === 'carlos'), otro = us.find((u) => u.usuario !== 'carlos');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  assert.equal((await post(s, cm, tr.id, 'postergar', { motivo: 'x' })).status, 400);
  assert.equal((await post(s, cm, tr.id, 'postergar', { motivo: 'paciente en estudio' })).body.estado, 'POSTERGADA');
  assert.equal((await post(s, c1, tr.id, 'aceptar')).status, 409, 'un postergado no se acepta');
  assert.equal((await post(s, cm, tr.id, 'reactivar')).body.fase, 'PENDIENTE');
  if (otro) { await post(s, cm, tr.id, 'asignar', { camillero_id: otro.id }); assert.equal((await post(s, c1, tr.id, 'aceptar')).status, 409, 'asignado a otro'); }
  assert.equal((await post(s, cm, tr.id, 'asignar', { camillero_id: null })).body.fase, 'PENDIENTE', 'quitar la asignación de algo sin asignar no falla');
  assert.equal((await post(s, cm, tr.id, 'asignar', { camillero_id: cam.id })).body.fase, 'ASIGNADO');
  await post(s, c1, tr.id, 'aceptar');
  const re = (await post(s, cm, tr.id, 'reasignar', { camillero_id: otro ? otro.id : cam.id })).body;
  assert.equal(re.fase, 'ASIGNADO'); assert.equal(re.camillero_id, null);
  await post(s, c1, tr.id, 'aceptar').catch(() => {});
  const mia = (await s.api('/traslados', { token: c1 })).body.find((x) => x.id === tr.id);
  if (mia && mia.fase === 'ASIGNADO' && (!otro || mia.asignado_a === cam.id)) {
    await post(s, c1, tr.id, 'aceptar'); await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
    const r = await post(s, cm, tr.id, 'reasignar', { camillero_id: cam.id });
    assert.equal(r.status, 409); assert.equal(r.body.codigo, 'REASIGNACION_INSEGURA');
  }
});

test('verificación manual exige motivo y queda auditada; el paciente equivocado se rechaza', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, adm, pac, por } = await base(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  await post(s, c1, tr.id, 'aceptar');
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA, manual: true })).body.codigo, 'MOTIVO_MANUAL');
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA, manual: true, motivo_manual: 'la cámara no lee la pulsera' })).body.fase, 'EN_TRASLADO');
  const ev = (await s.api(`/traslados/${tr.id}/eventos`, { token: cm })).body.map((e) => e.tipo);
  assert.ok(ev.includes('PACIENTE_VERIFICADO_MANUAL'));
  assert.ok((await s.api('/auditoria', { token: adm })).body.some((a) => a.tipo === 'VERIFICACION_MANUAL'));
});

test('un tipo de traslado nuevo lo crea solo el admin y siempre incluye al paciente', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, adm } = await base(s);
  assert.equal((await s.api('/tipos-traslado', { metodo: 'POST', token: cm, cuerpo: { codigo: 'X', nombre: 'X' } })).status, 403);
  assert.equal((await s.api('/tipos-traslado', { metodo: 'POST', token: adm, cuerpo: { codigo: 'RX', nombre: 'Con origen', pasos: ['origen'] } })).body.pasos.includes('paciente'), true);
  assert.equal((await s.api('/tipos-traslado', { metodo: 'POST', token: adm, cuerpo: { codigo: 'MAL', nombre: 'Mal', pasos: ['inventado'] } })).status, 400);
});

test('con el paciente ya verificado no se puede reasignar ni devolver ni apagar el turno', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, adm, pac, por } = await base(s);
  const cam = (await s.api('/usuarios', { token: adm })).body.find((u) => u.usuario === 'carlos');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  await post(s, c1, tr.id, 'aceptar'); await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  const r = await post(s, cm, tr.id, 'reasignar', { camillero_id: cam.id });
  assert.equal(r.status, 409); assert.equal(r.body.codigo, 'REASIGNACION_INSEGURA');
  assert.equal((await post(s, c1, tr.id, 'liberar')).status, 409);
  assert.equal((await post(s, cm, tr.id, 'postergar', { motivo: 'no corresponde' })).status, 409);
});

test('turno: no se sale con un paciente a cargo; lo aceptado sin retirar vuelve a pendientes', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const { cm, c1, pac, por } = await base(s);
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: por('Tomografía').id } })).body;
  await post(s, c1, tr.id, 'aceptar');
  assert.equal((await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: false } })).status, 200);
  assert.equal((await s.api('/traslados', { token: cm })).body.find((x) => x.id === tr.id).fase, 'PENDIENTE', 'se liberó solo');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  await post(s, c1, tr.id, 'aceptar'); await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  const r = await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: false } });
  assert.equal(r.status, 409); assert.equal(r.body.codigo, 'PACIENTE_A_CARGO');
});
