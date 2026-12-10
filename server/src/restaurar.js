'use strict';
// Uso (con el servidor DETENIDO): node src/restaurar.js <backup.db>
const fs = require('fs');
const cfg = require('./config');
const origen = process.argv[2];
if (!origen || !fs.existsSync(origen)) { console.error('Indicá el archivo de backup a restaurar.'); process.exit(1); }
if (fs.existsSync(cfg.DB_FILE)) { const a = `${cfg.DB_FILE}.antes-de-restaurar.${Date.now()}`; fs.copyFileSync(cfg.DB_FILE, a); console.log('Base actual guardada en', a); }
for (const s of ['-wal', '-shm']) fs.rmSync(cfg.DB_FILE + s, { force: true });
fs.copyFileSync(origen, cfg.DB_FILE);
console.log('Restaurada:', cfg.DB_FILE);
