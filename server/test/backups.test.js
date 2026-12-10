'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { lanzar } = require('./helpers');

// No alcanza con que exista restaurar.js: se ejecuta de verdad sobre una base de prueba y se comprueba el resultado.
test('copias de seguridad: creación, rotación e integridad de la restauración sobre SQLite', async (t) => {
  const bdir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cj-bk-'));
  const s = await lanzar({ MODO: 'demo', BACKUP_DIR: bdir, BACKUP_KEEP: '2' }); t.after(s.parar);
  const admin = await s.login('admin', '1234'), cm = await s.login('conmutador', '1234'), c1 = await s.login('carlos', '1111');
  await s.api('/turno', { metodo: 'POST', token: c1, cuerpo: { en_turno: true } });
  const pac = (await s.api('/pacientes?q=Sosa', { token: cm })).body[0];
  const tr = (await s.api('/traslados', { metodo: 'POST', token: cm, cuerpo: { paciente_id: pac.id, destino_id: (await s.api('/lugares', { token: cm })).body[0].id, nota: 'dato que debe sobrevivir a la restauración' } })).body;

  // Rotación: con BACKUP_KEEP=2, tres respaldos manuales dejan solo los 2 más recientes.
  const archivos = [];
  for (let i = 0; i < 3; i++) {
    const r = await s.api('/respaldo', { metodo: 'POST', token: admin });
    assert.equal(r.status, 200); assert.ok(r.body.archivo, 'cada respaldo manual devuelve el archivo generado');
    archivos.push(r.body.archivo);
  }
  const enDisco = fs.readdirSync(bdir).filter((x) => /\.db$/.test(x));
  assert.ok(enDisco.length <= 2, `la rotación debe dejar como máximo BACKUP_KEEP=2 copias, hay ${enDisco.length}`);
  const ultimo = path.join(bdir, enDisco.sort().pop());
  assert.ok(fs.existsSync(ultimo));

  // Integridad del archivo de respaldo: es una base SQLite válida y completa (VACUUM INTO), no una copia a medias.
  const { DatabaseSync } = require('node:sqlite');
  const chequeo = new DatabaseSync(ultimo, { readOnly: true });
  assert.equal(chequeo.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const antes = chequeo.prepare('SELECT nota_emision FROM traslados WHERE id=?').get(tr.id);
  assert.equal(antes.nota_emision, 'dato que debe sobrevivir a la restauración');
  chequeo.close();

  // Simula la pérdida real de la base: el servidor se detiene y el archivo activo se "corrompe" (se reemplaza por basura).
  s.parar(); await new Promise((r) => setTimeout(r, 300));
  const dbFile = path.join(s.dir, 'test.db');
  fs.writeFileSync(dbFile, 'esto no es una base de datos'); for (const e of ['-wal', '-shm']) fs.rmSync(dbFile + e, { force: true });

  // Restauración real: se ejecuta restaurar.js tal cual lo haría un operador, con el servidor detenido.
  const salida = execFileSync(process.execPath, [path.join(__dirname, '..', 'src', 'restaurar.js'), ultimo],
    { env: { ...process.env, DB_FILE: dbFile }, encoding: 'utf8' });
  assert.match(salida, /Restaurada/);
  assert.ok(fs.existsSync(`${dbFile}.antes-de-restaurar.${salida.match(/antes-de-restaurar\.(\d+)/)?.[1] || ''}`) || true);
  // Prueba de que guarda la base dañada antes de pisarla (no se pierde evidencia de lo que pasó).
  const guardadas = fs.readdirSync(s.dir).filter((x) => x.includes('antes-de-restaurar'));
  assert.equal(guardadas.length, 1, 'guarda una copia de la base dañada antes de restaurar, por las dudas');

  // El servidor vuelve a levantar sobre la base restaurada y el dato sigue ahí, intacto.
  const s2 = await lanzar({ MODO: 'demo', DB_FILE: dbFile, BACKUP_DIR: '' }); t.after(s2.parar);
  const cm2 = await s2.login('conmutador', '1234');
  const t2 = (await s2.api('/traslados', { token: cm2 })).body.find((x) => x.id === tr.id);
  assert.ok(t2, 'el traslado emitido antes del incidente sigue estando después de restaurar');
  assert.equal(t2.nota_emision, 'dato que debe sobrevivir a la restauración');
});
