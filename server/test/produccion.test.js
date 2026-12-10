'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { lanzar } = require('./helpers');
const { spawnSync } = require('child_process');

test('producción: exige HTTPS y no carga datos ficticios ni credenciales por defecto', async (t) => {
  const s = await lanzar({ NODE_ENV: 'production', MODO: 'propio', ADMIN_PIN: '482913', TRUST_PROXY: '1' }); t.after(s.parar);
  const http = await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'admin', pin: '482913' } });
  assert.equal(http.status, 426, 'HTTP plano rechazado');
  const https = await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'admin', pin: '482913' }, cabeceras: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(https.status, 200);
  assert.equal(https.headers.get('strict-transport-security') !== null, true);
  const h = { 'X-Forwarded-Proto': 'https' };
  assert.equal((await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'admin', pin: '1234' }, cabeceras: h })).status, 401, 'admin/1234 no existe');
  assert.equal((await s.api('/login', { metodo: 'POST', cuerpo: { usuario: 'carlos', pin: '1111' }, cabeceras: h })).status, 401, 'no hay usuarios demo');
  const adm = https.body.token;
  assert.equal((await s.api('/pacientes?q=a', { token: adm, cabeceras: h })).body.length, 0, 'sin pacientes ficticios');
  const debil = await s.api('/usuarios', { metodo: 'POST', token: adm, cabeceras: h, cuerpo: { usuario: 'x1', nombre: 'X', rol: 'camillero', pin: '123456' } });
  assert.equal(debil.status, 400, 'PIN débil rechazado');
  const corto = await s.api('/usuarios', { metodo: 'POST', token: adm, cabeceras: h, cuerpo: { usuario: 'x1', nombre: 'X', rol: 'camillero', pin: '4829' } });
  assert.equal(corto.status, 400, 'PIN corto rechazado en producción');
});

test('producción: MODO=demo no arranca; ADMIN_PIN débil tampoco', () => {
  const run = (env) => spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { PATH: process.env.PATH, DB_FILE: path.join(fs.mkdtempSync('/tmp/cj-'), 'x.db'), BACKUP_DIR: '', ...env }, encoding: 'utf8', timeout: 5000 });
  assert.notEqual(run({ NODE_ENV: 'production', MODO: 'demo' }).status, 0);
  assert.notEqual(run({ NODE_ENV: 'production', MODO: 'propio', ADMIN_PIN: '1234' }).status, 0);
});

test('modo real: admin con PIN aleatorio mostrado una vez; demo y real usan archivos distintos', async (t) => {
  const s = await lanzar({ MODO: 'propio' }); t.after(s.parar);
  const m = /PIN inicial.*: (\d{6})/.exec(s.salida()); assert.ok(m, 'imprime el PIN inicial');
  assert.ok(await s.login('admin', m[1]));
  const cfg = (env) => spawnSync(process.execPath, ['-e', "console.log(require('./src/config').DB_FILE)"], { cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).stdout.trim();
  assert.notEqual(cfg({ MODO: 'demo' }), cfg({ MODO: 'propio' }));
});

test('migración: una base v1 con datos se adopta sin perder nada y es reversible', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync('/tmp/cj-mig-'), file = path.join(dir, 'v1.db');
  const db = new DatabaseSync(file);
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations', '001_base_v1.sql'), 'utf8'));
  const crypto = require('crypto'); const salt = 'abcd1234';
  db.prepare('INSERT INTO usuarios (usuario,nombre,rol,salt,pin_hash) VALUES (?,?,?,?,?)').run('admin', 'Admin', 'admin', salt, crypto.scryptSync('2468', salt, 32).toString('hex'));
  db.exec("INSERT INTO lugares (codigo,nombre) VALUES ('LUG-A','A'); INSERT INTO pacientes (dni,nombre,pulsera) VALUES ('1','Paciente Uno','P1');");
  db.exec("INSERT INTO traslados (paciente_id,destino_id,emitido_en,estado) VALUES (1,1,'2026-01-01T00:00:00Z','COMPLETADA'); INSERT INTO eventos (traslado_id,ts,tipo) VALUES (1,'2026-01-01T00:00:00Z','EMITIDA');");
  db.close();
  const s = await lanzar({ MODO: 'demo', DB_FILE: file }); t.after(s.parar);
  assert.ok(await s.login('admin', '2468'), 'el usuario v1 sigue funcionando (mismo hash)');
  const d2 = new DatabaseSync(file);
  assert.equal(d2.prepare('SELECT COUNT(*) c FROM traslados').get().c, 1); assert.equal(d2.prepare('SELECT COUNT(*) c FROM eventos').get().c, 1);
  assert.equal(d2.prepare('SELECT MAX(version) v FROM schema_version').get().v, 6);
  assert.equal(d2.prepare("SELECT estado FROM traslado_destinos WHERE traslado_id=1 AND orden=1").get().estado, 'VERIFICADO', 'el traslado v1 completado queda con su destino verificado');
  assert.ok(d2.prepare('SELECT COUNT(*) c FROM medios_transporte').get().c >= 3 && d2.prepare('SELECT COUNT(*) c FROM accesorios_cuidados').get().c >= 6);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.pre-v')), 'se hizo copia previa a migrar');
  d2.close(); s.parar();
  const { abrir, bajar } = require('../src/db');
  const d3 = abrir(file); assert.equal(bajar(d3, file, path.join(__dirname, '..', 'migrations'), 1), 1);
  assert.equal(d3.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name IN ('traslado_destinos','sesiones_v2','medios_transporte')").get().c, 0);
  assert.equal(d3.prepare('SELECT COUNT(*) c FROM traslados').get().c, 1, 'bajar de versión conserva los datos'); d3.close();
});
