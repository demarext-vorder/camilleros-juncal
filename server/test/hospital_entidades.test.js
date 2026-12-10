'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { crearAdaptadorEntidades, ENTIDADES, proveedorReal } = require('../src/hospital-entidades');

test('adaptador por entidades: con proveedor simulado, cada entidad devuelve registros normalizados', async () => {
  const ad = crearAdaptadorEntidades({});
  assert.strictEqual(ad.estado.habilitado, true);
  for (const entidad of ENTIDADES) {
    const r = await ad.listar(entidad);
    assert.strictEqual(r.ok, true, entidad);
    assert.ok(r.registros.length >= 1, `${entidad} debería traer al menos un registro de ejemplo`);
    for (const reg of r.registros) {
      assert.strictEqual(reg.origen, 'institucional');
      assert.strictEqual(reg.entidad, entidad);
      assert.ok(reg.externo, 'todo registro institucional trae su id externo');
      assert.strictEqual(reg.interno, null, 'sin mapeo propio todavía, el id interno no se inventa');
    }
  }
});

test('adaptador por entidades: también se puede llamar por método propio (ad.mensajes(), etc.)', async () => {
  const ad = crearAdaptadorEntidades({});
  const r = await ad.mensajes();
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.entidad, 'mensajes');
});

test('adaptador por entidades: entidad desconocida no revienta, devuelve ok:false con motivo', async () => {
  const ad = crearAdaptadorEntidades({});
  const r = await ad.listar('facturas');
  assert.strictEqual(r.ok, false);
  assert.ok(r.motivo.includes('desconocida'));
});

test('adaptador por entidades: sin contrato oficial, cualquier proveedor que no sea el simulado queda inhabilitado con motivo explícito', async () => {
  const ad = crearAdaptadorEntidades({ HOSPITAL_ENTIDADES_PROVEEDOR: 'real' });
  assert.strictEqual(ad.estado.habilitado, false);
  assert.match(ad.estado.motivo, /contrato oficial/);
  const r = await ad.listar('pacientes');
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.registros, []);
});

test('proveedorReal(): nunca intenta una petición real — rechaza explícitamente hasta tener contrato', () => {
  assert.throws(() => proveedorReal('traslados'), /contrato oficial/);
});

test('adaptador por entidades: nunca importa el módulo "http" ni "https" (no puede hacer peticiones de red por diseño)', () => {
  const fs = require('fs');
  const codigo = fs.readFileSync(require.resolve('../src/hospital-entidades.js'), 'utf8');
  assert.ok(!/require\(['"]https?['"]\)/.test(codigo) && !/\bfetch\(/.test(codigo), 'este módulo no debe poder hacer peticiones de red todavía');
});
