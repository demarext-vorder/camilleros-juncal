'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Conexion = require('../../www/conexion.js');

// Fase 2.2: el diagnóstico de conexión debe distinguir, cuando se puede, cada causa listada
// en el documento — y decir honestamente "indeterminado" cuando fetch() no puede distinguirla
// (el propio documento lo pide: "no inventes resultados").

test('diagnóstico: dirección inválida, sin siquiera intentar la petición', async () => {
  const r = await Conexion.diagnosticar('no-es-una-url');
  assert.strictEqual(r.categoria, 'url_invalida');
  assert.strictEqual(r.conectividad, false);
});

test('diagnóstico: timeout agotado (AbortError) se informa como timeout, no como "sin conexión" genérico', async () => {
  const fetchImpl = () => new Promise((_, reject) => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
  const r = await Conexion.diagnosticar('https://10.0.0.5:4000', { fetchImpl });
  assert.strictEqual(r.categoria, 'timeout');
});

test('diagnóstico: un fallo de red genérico (DNS/TLS/rechazo/CORS) se marca "indeterminado", no se adivina la causa', async () => {
  const fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
  const r = await Conexion.diagnosticar('https://servidor-que-no-existe.sanatorio.com.ar', { fetchImpl });
  assert.strictEqual(r.categoria, 'red_indeterminada');
  assert.strictEqual(r.conectividad, false);
});

test('diagnóstico: HTTP 404 es conectividad SÍ (hay servidor), compatibilidad NO — no se informa como desconectado', async () => {
  const fetchImpl = () => Promise.resolve({ ok: false, status: 404, text: async () => '' });
  const r = await Conexion.diagnosticar('https://camilleros.sjuncal.com.ar/camillerosapi', { fetchImpl });
  assert.strictEqual(r.categoria, 'http_404');
  assert.strictEqual(r.conectividad, true, 'un 404 significa que SÍ hay un servidor respondiendo');
  assert.strictEqual(r.compatible, false);
});

for (const [status, categoria] of [[400, 'http_400'], [401, 'http_401'], [403, 'http_403'], [405, 'http_405'], [500, 'http_500'], [502, 'http_502_503'], [503, 'http_502_503'], [418, 'http_otro']]) {
  test(`diagnóstico: HTTP ${status} se clasifica como ${categoria}`, async () => {
    const fetchImpl = () => Promise.resolve({ ok: false, status, text: async () => '' });
    const r = await Conexion.diagnosticar('https://servidor.com', { fetchImpl });
    assert.strictEqual(r.categoria, categoria);
    assert.strictEqual(r.conectividad, true);
  });
}

test('diagnóstico: responde 200 pero con HTML en vez de JSON -> "formato inesperado" (servidor accesible, API distinta)', async () => {
  const fetchImpl = () => Promise.resolve({ ok: true, status: 200, text: async () => '<html><body>Portal cautivo</body></html>' });
  const r = await Conexion.diagnosticar('https://wifi-invitados.sanatorio.com.ar', { fetchImpl });
  assert.strictEqual(r.categoria, 'formato_inesperado');
  assert.strictEqual(r.conectividad, true);
  assert.strictEqual(r.compatible, false);
});

test('diagnóstico: responde 200 con JSON, pero sin la forma esperada -> "API incompatible", no "conectado"', async () => {
  const fetchImpl = () => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ estado: 'activo' }) });
  const r = await Conexion.diagnosticar('https://camilleros.sjuncal.com.ar/camillerosapi', { fetchImpl });
  assert.strictEqual(r.categoria, 'api_incompatible');
  assert.strictEqual(r.conectividad, true);
  assert.strictEqual(r.compatible, false);
});

test('diagnóstico: servidor propio respondiendo bien -> ok, conectividad y compatibilidad verdaderas', async () => {
  const fetchImpl = (url) => { assert.ok(url.endsWith('/api/health')); return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, modo: 'produccion' }) }); };
  const r = await Conexion.diagnosticar('https://traslados.sanatorio.com', { fetchImpl });
  assert.strictEqual(r.categoria, 'ok'); assert.strictEqual(r.conectividad, true); assert.strictEqual(r.compatible, true);
});

test('diagnóstico: no duplica /api aunque la dirección ya termine en /api (el bug original)', async () => {
  let pedida;
  const fetchImpl = (url) => { pedida = url; return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }); };
  await Conexion.diagnosticar('https://camilleros.sjuncal.com.ar/camillerosapi/api', { fetchImpl });
  assert.strictEqual(pedida, 'https://camilleros.sjuncal.com.ar/camillerosapi/api/health');
  assert.ok(!pedida.includes('/api/api'));
});

test('el texto para copiar nunca incluye PIN, token ni datos de pacientes — solo lo que arma textoDiagnostico', () => {
  const r = { conectividad: true, compatible: false, categoria: 'http_404', titulo: 'x', solucion: 'y', tiempoMs: 120, codigoHttp: 404 };
  const texto = Conexion.textoDiagnostico(r, { modo: 'institucional', direccion: 'https://camilleros.sjuncal.com.ar/camillerosapi' });
  for (const palabra of ['pin', 'token', 'paciente', 'dni', 'password']) assert.ok(!texto.toLowerCase().includes(palabra));
});

test('modos y configuración institucional quedan separados del login propio (no comparten claves de almacenamiento)', () => {
  Conexion.setModo(Conexion.MODOS.INSTITUCIONAL);
  Conexion.guardarInstitucional({ url: 'https://camilleros.sjuncal.com.ar/camillerosapi', puerto: '443', perfil: 'pruebas', auth: 'pendiente de definir' });
  const inst = Conexion.institucional();
  assert.strictEqual(inst.url, 'https://camilleros.sjuncal.com.ar/camillerosapi');
  assert.strictEqual(Conexion.modoActual(), Conexion.MODOS.INSTITUCIONAL);
  // No existe ninguna llamada en este módulo que lea o escriba las claves de sesión propia
  // (cj_token/cj_user) — solo puede aparecer mencionado en un comentario explicativo.
  const fs = require('fs');
  const codigo = fs.readFileSync(require.resolve('../../www/conexion.js'), 'utf8');
  const sinComentarios = codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/['"]cj_token['"]|['"]cj_user['"]/.test(sinComentarios), 'el módulo de conexión no debe tocar las claves de sesión propias');
});
