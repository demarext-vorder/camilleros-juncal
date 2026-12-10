'use strict';
const test = require('node:test');
const assert = require('node:assert');
const UrlBuilder = require('../../www/url-builder.js');

// Fase 2.2: antes la app armaba las direcciones a mano (`S.server + '/api' + path`) y si el
// usuario cargaba una dirección que ya terminaba en "/api" (como la candidata de producción
// del sanatorio, ".../camillerosapi/api"), terminaba pidiendo ".../api/api/health" y fallaba
// siempre. Esta prueba cubre cada combinación pedida en el documento 2.2 (sección 14).

test('constructor de URL: cada combinación de dirección arma la URL de API una sola vez, sin duplicar /api', () => {
  const casos = [
    // [entrada, api esperada para "/health", servidor esperado]
    ['https://traslados.sanatorio.com', 'https://traslados.sanatorio.com/api/health', 'https://traslados.sanatorio.com'],
    ['https://traslados.sanatorio.com/', 'https://traslados.sanatorio.com/api/health', 'https://traslados.sanatorio.com'], // barra final
    ['https://traslados.sanatorio.com/api', 'https://traslados.sanatorio.com/api/health', 'https://traslados.sanatorio.com'], // ya termina en /api
    ['https://traslados.sanatorio.com/api/', 'https://traslados.sanatorio.com/api/health', 'https://traslados.sanatorio.com'], // /api/ con barra
    ['https://traslados.sanatorio.com/API', 'https://traslados.sanatorio.com/api/health', 'https://traslados.sanatorio.com'], // mayúsculas
    ['https://192.168.102.142:44345', 'https://192.168.102.142:44345/api/health', 'https://192.168.102.142:44345'], // IP privada + puerto
    ['https://192.168.102.142:44345/api', 'https://192.168.102.142:44345/api/health', 'https://192.168.102.142:44345'], // IP + puerto + /api
    ['https://sanatorio.com.ar/camillerosapi', 'https://sanatorio.com.ar/camillerosapi/api/health', 'https://sanatorio.com.ar/camillerosapi'], // subdirectorio válido
    ['https://sanatorio.com.ar/camillerosapi/api', 'https://sanatorio.com.ar/camillerosapi/api/health', 'https://sanatorio.com.ar/camillerosapi'], // subdirectorio + /api (caso de la dirección candidata de producción)
    ['https://sanatorio.com.ar:8443/camillerosapi/api/', 'https://sanatorio.com.ar:8443/camillerosapi/api/health', 'https://sanatorio.com.ar:8443/camillerosapi'], // todo junto
  ];
  for (const [entrada, apiEsperada, servidorEsperado] of casos) {
    const v = UrlBuilder.validar(entrada);
    assert.ok(v.valido, `"${entrada}" debería ser válida (${v.mensaje || ''})`);
    assert.strictEqual(UrlBuilder.urlApi(v.base, '/health'), apiEsperada, `api para "${entrada}"`);
    assert.strictEqual(UrlBuilder.urlServidor(v.base), servidorEsperado, `servidor para "${entrada}"`);
  }
});

test('constructor de URL: detecta IP privada', () => {
  assert.strictEqual(UrlBuilder.validar('https://192.168.102.142:44345').esIp, true);
  assert.strictEqual(UrlBuilder.validar('https://sanatorio.com.ar').esIp, false);
});

test('constructor de URL: arma la dirección de WebSocket (http→ws, https→wss), sin "/api"', () => {
  assert.strictEqual(UrlBuilder.urlWs(UrlBuilder.validar('https://traslados.sanatorio.com/api').base), 'wss://traslados.sanatorio.com/ws');
  assert.strictEqual(UrlBuilder.urlWs(UrlBuilder.validar('https://192.168.102.142:44345').base), 'wss://192.168.102.142:44345/ws');
  assert.strictEqual(UrlBuilder.urlWs(UrlBuilder.validar('http://localhost:3000', { permitirHttp: true }).base), 'ws://localhost:3000/ws');
});

test('constructor de URL: rechaza direcciones inválidas con un motivo claro, sin reventar', () => {
  for (const mala of ['', '   ', 'no-es-una-url', 'ftp://servidor.com', 'traslados.sanatorio.com']) {
    const v = UrlBuilder.validar(mala);
    assert.strictEqual(v.valido, false, `"${mala}" debería ser inválida`);
    assert.ok(v.mensaje && v.mensaje.length > 0, `"${mala}" debería traer un mensaje`);
  }
});

test('constructor de URL: exige https salvo que se permita http explícitamente (modo desarrollo)', () => {
  assert.strictEqual(UrlBuilder.validar('http://traslados.sanatorio.com').valido, false);
  assert.strictEqual(UrlBuilder.validar('http://traslados.sanatorio.com', { permitirHttp: true }).valido, true);
});

test('constructor de URL: no toca un subdirectorio que no es literalmente "/api" al final', () => {
  // Que la limpieza de "/api" no se coma por error otros subdirectorios parecidos.
  const v = UrlBuilder.validar('https://sanatorio.com.ar/miapi');
  assert.strictEqual(v.base, 'https://sanatorio.com.ar/miapi');
  assert.strictEqual(UrlBuilder.urlApi(v.base, '/health'), 'https://sanatorio.com.ar/miapi/api/health');
});
