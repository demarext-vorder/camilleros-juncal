'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { lanzar } = require('./helpers');

const PULSERA = '3122244401';
const post = (s, tok, id, ruta, cuerpo) => s.api(`/traslados/${id}/${ruta}`, { metodo: 'POST', token: tok, cuerpo });

test('importación centralizada de pacientes: protege pulseras activas, descarta duplicadas y no borra datos por una actualización parcial', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const admin = await s.login('admin', '1234'), cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: (await s.api('/lugares', { token: cm })).body[0].id } })).body;
  await post(s, c1, tr.id, 'aceptar'); // el paciente queda con traslado activo (ACEPTADA)

  // Importación CSV/JSON genérica (misma vía que usaría Ingresos): intenta pisar la pulsera de un paciente activo.
  const r1 = (await s.api('/pacientes/import', { metodo: 'POST', token: admin, cuerpo: [
    { dni: pac.dni, nombre: pac.nombre, pulsera: 'INTENTO-PISAR', cama: 'NUEVA-CAMA' },
    { dni: '99988877', nombre: 'Paciente Nuevo', pulsera: 'DUP-001' },
    { dni: '99988878', nombre: 'Paciente Nuevo Dos', pulsera: 'DUP-001' }, // misma pulsera que el anterior: ambiguo
  ] })).body;
  assert.equal(r1.protegidos, 1, 'no pisa la pulsera de un paciente con traslado activo');
  assert.equal(r1.duplicados, 1, 'descarta la pulsera repetida dentro del mismo lote');
  const actualizado = (await s.api('/pacientes?q=' + pac.dni, { token: cm })).body[0];
  assert.equal(actualizado.pulsera !== 'INTENTO-PISAR', true, 'la pulsera real no cambió');
  assert.equal(actualizado.cama, 'NUEVA-CAMA', 'los demás campos sí se actualizan normalmente');

  // Actualización parcial: un campo vacío no debe borrar lo ya cargado.
  await s.api('/pacientes/import', { metodo: 'POST', token: admin, cuerpo: [{ dni: pac.dni, nombre: pac.nombre, cama: '' }] });
  const tras = (await s.api('/pacientes?q=' + pac.dni, { token: cm })).body[0];
  assert.equal(tras.cama, 'NUEVA-CAMA', 'un campo vacío en la actualización no borra el valor existente');

  // Registros inválidos (sin DNI o sin nombre) se cuentan como rechazados, no rompen el lote.
  const r2 = (await s.api('/pacientes/import', { metodo: 'POST', token: admin, cuerpo: [{ dni: '', nombre: 'Sin DNI' }, { dni: '12345678', nombre: '' }] })).body;
  assert.equal(r2.rechazados, 2);
});

test('logout con paciente ya retirado se bloquea; con paciente a cargo sin retirar se devuelve el traslado', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111'), c2 = await s.login('lucia', '1111');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  await s.api('/turno', { metodo: 'POST', token: c2, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0], dest = (await s.api('/lugares', { token: cm })).body.find((l) => l.nombre === 'Tomografía');
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: dest.id } })).body;
  await post(s, c1, tr.id, 'aceptar'); // aceptado, paciente aún no retirado
  const r1 = await s.api('/logout', { metodo: 'POST', token: c1 });
  assert.equal(r1.status, 200, 'sin paciente retirado, el logout se permite');
  const t1 = (await s.api('/traslados', { token: cm })).body.find((x) => x.id === tr.id);
  assert.equal(t1.fase, 'PENDIENTE', 'lo aceptado sin retirar vuelve a pendientes al cerrar sesión');
  assert.equal(t1.camillero_id, null);

  const c1b = await s.login('carlos', '1111'); await s.api('/turno', { metodo: 'POST', token: c1b, cuerpo: { en_turno: true } });
  await post(s, c1b, tr.id, 'aceptar'); await post(s, c1b, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA }); // ya retirado
  const r2 = await s.api('/logout', { metodo: 'POST', token: c1b });
  assert.equal(r2.status, 409, 'con el paciente ya retirado, el logout se bloquea');
  assert.equal(r2.body.codigo, 'PACIENTE_A_CARGO');
  assert.equal((await s.api('/me', { token: c1b })).status, 200, 'la sesión sigue activa: no se cerró a la fuerza');

  const r3 = await s.api(`/traslados/${tr.id}/transferir-responsabilidad`, { metodo: 'POST', token: cm, cuerpo: { camillero_id: 0, motivo: 'x' } });
  assert.equal(r3.status, 400, 'rechaza un camillero inválido');
  const camLucia = (await s.api('/equipo', { token: cm })).body.find((x) => x.nombre.startsWith('Lucía'));
  const r4 = await s.api(`/traslados/${tr.id}/transferir-responsabilidad`, { metodo: 'POST', token: cm, cuerpo: { camillero_id: camLucia.id, motivo: 'malestar súbito del camillero' } });
  assert.equal(r4.status, 200, 'el conmutador transfiere la responsabilidad, autorizada y con motivo');
  assert.equal(r4.body.camillero_id, camLucia.id);
  assert.equal(r4.body.fase, 'EN_TRASLADO', 'conserva el circuito ya avanzado: no reinicia los pasos ni retrocede de fase');
  const r5 = await s.api('/logout', { metodo: 'POST', token: c1b });
  assert.equal(r5.status, 200, 'al anterior camillero ya no le queda paciente a cargo: ahora sí puede cerrar sesión');
});


test('inicio/cierre de sesión y turno: el logout revoca, el turno se activa y se baja', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const tok = await s.login('carlos', '1111');
  assert.equal((await s.api('/me', { token: tok })).body.usuario, 'carlos');
  assert.equal((await s.api('/turno', { metodo: 'POST', token: tok, cuerpo: { en_turno: true } })).body.en_turno, true);
  const eq = (await s.api('/equipo', { token: await s.login('conmutador', '1234') })).body; assert.equal(eq.find((e) => e.nombre.startsWith('Carlos')).en_turno, true);
  assert.equal((await s.api('/logout', { metodo: 'POST', token: tok })).status, 200);
  assert.equal((await s.api('/me', { token: tok })).status, 401, 'el token revocado ya no sirve');
  const eq2 = (await s.api('/equipo', { token: await s.login('conmutador', '1234') })).body; assert.equal(eq2.find((e) => e.nombre.startsWith('Carlos')).en_turno, false, 'logout sin paciente a cargo baja el turno');
});

test('reinicio del servidor y de la app: la sesión sigue, el traslado activo se recupera intacto y el WS vuelve a conectar', async (t) => {
  const s1 = await lanzar({ MODO: 'demo' });
  const cm = await s1.login('conmutador', '1234'), c1 = await s1.login('carlos', '1111');
  await s1.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s1.api('/pacientes?q=Sosa', { token: cm })).body[0], dest = (await s1.api('/lugares', { token: cm })).body.find((l) => l.nombre === 'Tomografía');
  const tr = (await s1.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: dest.id } })).body;
  await post(s1, c1, tr.id, 'aceptar'); await post(s1, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  await post(s1, c1, tr.id, 'pausar', { motivo: 'OTRO', observacion: 'prueba' });
  const w1 = await s1.conectarWs(c1); await w1.esperar(() => w1.msgs.some((m) => m.tipo === 'listo'));
  w1.ws.terminate(); await new Promise((r) => setTimeout(r, 200)); // pérdida de conexión
  await s1.api('/mensajes', { metodo: 'POST', token: cm, cuerpo: { traslado_id: tr.id, texto: 'mensaje mientras estabas sin conexión' } });
  const antes = (await s1.api('/traslados', { token: c1 })).body.find((x) => x.id === tr.id);
  s1.parar(); await new Promise((r) => setTimeout(r, 400));

  const s2 = await lanzar({ MODO: 'demo', DB_FILE: path.join(s1.dir, 'test.db') }); t.after(s2.parar);
  const act = (await s2.api('/traslados', { token: c1 })).body.find((x) => x.id === tr.id); // misma sesión, sin volver a iniciar sesión
  assert.ok(act, 'el camillero recupera su traslado activo'); assert.equal(act.fase, 'PAUSADO'); assert.equal(act.estado, 'EN_TRASLADO'); assert.equal(act.camillero_id, antes.camillero_id);
  assert.ok(act.pausa_activa, 'la pausa abierta se conserva');
  const w2 = await s2.conectarWs(c1); assert.ok(await w2.esperar(() => w2.msgs.some((m) => m.tipo === 'listo')), 'el WS se reconecta con un ticket nuevo');
  assert.ok((await s2.api('/mensajes', { token: c1 })).body.some((m) => /sin conexión/.test(m.texto)), 'lo enviado durante el corte está disponible al volver');
  assert.equal((await post(s2, c1, tr.id, 'reanudar')).body.fase, 'REANUDADO');
  assert.equal((await post(s2, c1, tr.id, 'completar', { codigo: 'LUG-TC01' })).body.fase, 'FINALIZADO');
  assert.equal((await s2.api('/auditoria/verificar', { token: await s2.login('admin', '1234') })).body.ok, true, 'la cadena de eventos sobrevive al reinicio');
  w2.ws.close();
});

test('escaneos incorrectos no avanzan el traslado: pulsera inexistente, DNI como pulsera y destino equivocado', async (t) => {
  const s = await lanzar({ MODO: 'demo' }); t.after(s.parar);
  const cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0], L = (await s.api('/lugares', { token: cm })).body;
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: L.find((l) => l.nombre === 'Tomografía').id } })).body;
  await post(s, c1, tr.id, 'aceptar');
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: 'NOEXISTE9' })).status, 404);
  assert.equal((await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: pac.dni })).status, 404, 'el DNI no sirve como pulsera');
  assert.equal((await s.api('/traslados', { token: c1 })).body.find((x) => x.id === tr.id).fase, 'ACEPTADO', 'sigue sin retirar');
  await post(s, c1, tr.id, 'verificar', { paso: 'paciente', codigo: PULSERA });
  const mal = await post(s, c1, tr.id, 'completar', { codigo: L.find((l) => l.nombre !== 'Tomografía').codigo });
  assert.equal(mal.status, 409); assert.match(mal.body.error, /QR de/);
  assert.equal((await s.api('/traslados', { token: c1 })).body.find((x) => x.id === tr.id).estado, 'EN_TRASLADO', 'un destino equivocado no finaliza');
});
