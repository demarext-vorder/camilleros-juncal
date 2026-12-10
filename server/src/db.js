'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function abrir(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return db;
}

function listar(dir) {
  const up = new Map(), down = new Map();
  for (const f of fs.readdirSync(dir).sort()) {
    const m = /^(\d+)_(.+?)(\.down)?\.sql$/.exec(f);
    if (!m) continue;
    (m[3] ? down : up).set(Number(m[1]), { v: Number(m[1]), nombre: m[2], sql: fs.readFileSync(path.join(dir, f), 'utf8') });
  }
  return { up: [...up.values()].sort((a, b) => a.v - b.v), down };
}

function versionActual(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, nombre TEXT, aplicada TEXT NOT NULL)');
  return db.prepare('SELECT COALESCE(MAX(version),0) v FROM schema_version').get().v;
}

function respaldar(db, file, etiqueta) {
  // Una base en memoria (o sin archivo) no tiene dónde respaldarse: no se crean archivos sueltos.
  if (!file || file === ':memory:' || file.startsWith('file::memory:')) return '(en memoria: sin copia)';
  const destino = `${file}.${etiqueta}.bak`;
  if (fs.existsSync(destino)) fs.rmSync(destino);
  db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
  return destino;
}

/** Aplica migraciones pendientes. Antes de migrar una base con datos hace copia (.bak). */
function migrar(db, file, dir, { hasta = Infinity, log = () => {} } = {}) {
  const { up } = listar(dir);
  let v = versionActual(db);
  const hayTablas = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='usuarios'").get();
  const pendientes = up.filter((m) => m.v > v && m.v <= hasta);
  if (!pendientes.length) return v;
  if (hayTablas && file !== ':memory:') log(`copia previa: ${respaldar(db, file, `pre-v${pendientes[0].v}`)}`);
  for (const m of pendientes) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_version (version,nombre,aplicada) VALUES (?,?,?)').run(m.v, m.nombre, new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw new Error(`Migración ${m.v} (${m.nombre}) falló: ${e.message}`); }
    log(`migración ${m.v} ${m.nombre} aplicada`); v = m.v;
  }
  return v;
}

/** Revierte hasta dejar la base en la versión `objetivo` (copia previa incluida). */
function bajar(db, file, dir, objetivo, { log = () => {} } = {}) {
  const { up, down } = listar(dir);
  let v = versionActual(db);
  if (v > objetivo) log(`copia previa: ${respaldar(db, file, `pre-down-v${v}`)}`);
  for (const m of up.filter((x) => x.v <= v && x.v > objetivo).reverse()) {
    const d = down.get(m.v);
    if (!d) throw new Error(`La migración ${m.v} no tiene .down.sql`);
    db.exec('BEGIN IMMEDIATE');
    try { db.exec(d.sql); db.prepare('DELETE FROM schema_version WHERE version=?').run(m.v); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw new Error(`Reversión ${m.v} falló: ${e.message}`); }
    log(`migración ${m.v} revertida`); v = m.v - 1;
  }
  return versionActual(db);
}

module.exports = { abrir, migrar, bajar, versionActual, respaldar };

if (require.main === module) { // node src/db.js up|down [version]
  const cfg = require('./config');
  const db = abrir(cfg.DB_FILE);
  const [, , cmd, n] = process.argv;
  if (cmd === 'down') console.log('versión:', bajar(db, cfg.DB_FILE, cfg.MIGRACIONES, Number(n ?? 0), { log: console.log }));
  else console.log('versión:', migrar(db, cfg.DB_FILE, cfg.MIGRACIONES, { log: console.log }));
}
