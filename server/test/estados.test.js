'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/estados');

test('matriz: todas las fases del prompt existen y cada transición apunta a una fase válida', () => {
  const pedidas = ['PENDIENTE', 'ASIGNADO', 'ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'EN_TRASLADO', 'DEMORADO', 'PAUSADO', 'REANUDADO', 'EN_DESTINO', 'ESPERANDO_RECEPCION', 'RETORNANDO', 'FINALIZADO', 'CANCELADO', 'POSTERGADO'];
  assert.deepEqual([...E.FASES].sort(), [...pedidas].sort());
  for (const [de, a] of Object.entries(E.T)) { assert.ok(E.FASES.includes(de)); for (const x of a) assert.ok(E.FASES.includes(x), `${de}→${x}`); }
  for (const f of E.FASES) assert.ok(f in E.T, `${f} sin fila`);
});
test('terminales: FINALIZADO y CANCELADO no tienen salida', () => {
  for (const f of E.TERMINALES) assert.equal(E.T[f].length, 0);
});
test('todo estado activo puede cancelarse y todo estado no terminal es alcanzable', () => {
  for (const f of E.ACTIVAS) assert.ok(E.puede(f, 'CANCELADO'), `${f} debe poder cancelarse`);
  const vistos = new Set(['PENDIENTE']), cola = ['PENDIENTE'];
  while (cola.length) for (const x of E.T[cola.shift()]) if (!vistos.has(x)) { vistos.add(x); cola.push(x); }
  assert.deepEqual([...vistos].sort(), [...E.FASES].sort(), 'toda fase debe poder alcanzarse desde PENDIENTE');
});
test('contradicciones imposibles: sin retroceso tras retirar al paciente y sin saltos peligrosos', () => {
  const prohibidas = [['PENDIENTE', 'EN_TRASLADO'], ['PENDIENTE', 'FINALIZADO'], ['ACEPTADO', 'FINALIZADO'], ['EN_TRASLADO', 'PENDIENTE'], ['EN_TRASLADO', 'ACEPTADO'],
    ['EN_TRASLADO', 'ASIGNADO'], ['PACIENTE_VERIFICADO', 'ASIGNADO'], ['POSTERGADO', 'EN_TRASLADO'], ['FINALIZADO', 'PENDIENTE'], ['CANCELADO', 'PENDIENTE'],
    ['PAUSADO', 'FINALIZADO'], ['PAUSADO', 'DEMORADO'], ['ESPERANDO_RECEPCION', 'EN_TRASLADO']];
  for (const [a, b] of prohibidas) assert.equal(E.puede(a, b), false, `${a}→${b} no debe permitirse`);
  for (const f of ['EN_TRASLADO', 'REANUDADO', 'RETORNANDO', 'EN_DESTINO', 'ESPERANDO_RECEPCION', 'DEMORADO', 'PAUSADO'])
    for (const x of ['PENDIENTE', 'ASIGNADO', 'POSTERGADO']) assert.equal(E.puede(f, x), false, `con el paciente a cargo no se vuelve a ${x} (${f})`);
});
test('macro: un traslado pausado o demorado sigue activo y mantiene su estado macro', () => {
  assert.equal(E.macroDe('PAUSADO', 'EN_TRASLADO'), 'EN_TRASLADO'); assert.equal(E.macroDe('PAUSADO', 'ACEPTADO'), 'ACEPTADA');
  assert.equal(E.macroDe('DEMORADO', 'RETORNANDO'), 'EN_TRASLADO'); assert.equal(E.macroDe('POSTERGADO'), 'POSTERGADA');
  for (const f of E.FASES.filter((x) => !E.SUSPENDIDAS.includes(x))) assert.ok(E.MACRO[f], f);
});
test('reanudar: vuelve a donde estaba; solo el traslado en marcha pasa a REANUDADO', () => {
  assert.equal(E.alReanudar('EN_TRASLADO'), 'REANUDADO'); assert.equal(E.alReanudar('ACEPTADO'), 'ACEPTADO'); assert.equal(E.alReanudar('RETORNANDO'), 'RETORNANDO');
  for (const prev of ['ACEPTADO', 'EN_CAMINO_ORIGEN', 'ORIGEN_VERIFICADO', 'PACIENTE_VERIFICADO', 'EN_TRASLADO', 'RETORNANDO', 'EN_DESTINO', 'ESPERANDO_RECEPCION'])
    assert.ok(E.puede('PAUSADO', E.alReanudar(prev)), `PAUSADO→${E.alReanudar(prev)} (previa ${prev})`);
  for (const prev of ['ACEPTADO', 'EN_TRASLADO', 'RETORNANDO', 'EN_DESTINO']) assert.ok(E.puede('DEMORADO', E.alReanudar(prev)), `DEMORADO→${E.alReanudar(prev)}`);
});
test('mover: valida la transición, protege columnas y detecta cambios concurrentes', () => {
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE traslados (id INTEGER PRIMARY KEY, fase TEXT, fase_desde TEXT, fase_previa TEXT, estado TEXT, camillero_id INTEGER, aceptado_en TEXT)");
  db.exec("INSERT INTO traslados (id,fase,estado) VALUES (1,'PENDIENTE','EMITIDA')");
  const leer = () => db.prepare('SELECT * FROM traslados WHERE id=1').get();
  E.mover(db, leer(), 'ACEPTADO', 'T1', { camillero_id: 7, aceptado_en: 'T1' });
  assert.deepEqual([leer().fase, leer().estado, leer().camillero_id], ['ACEPTADO', 'ACEPTADA', 7]);
  assert.throws(() => E.mover(db, leer(), 'FINALIZADO', 'T2'), (e) => e.codigo === 'TRANSICION_INVALIDA');
  assert.throws(() => E.mover(db, leer(), 'PAUSADO', 'T2', { fase: 'X' }), /Columna no permitida/);
  const vieja = leer(); E.mover(db, leer(), 'PAUSADO', 'T3');
  assert.equal(leer().fase_previa, 'ACEPTADO'); assert.equal(leer().estado, 'ACEPTADA');
  assert.throws(() => E.mover(db, vieja, 'DEMORADO', 'T4'), (e) => e.codigo === 'CONCURRENCIA', 'si otro cambió la fase, no se pisa');
  E.mover(db, leer(), 'REANUDADO', 'T5'); assert.equal(leer().fase_previa, null);
});
