'use strict';
const express = require('express');
const http = require('http');
const cfg = require('./config');
const { abrir, migrar } = require('./db');
const crearSeg = require('./seguridad');
const crearWs = require('./ws');
const iniciarBackups = require('./backup');
const rutas = require('./rutas');
const sembrar = require('./semilla');

function iniciar() {
  const log = (...a) => console.log('[camilleros]', ...a);
  const db = abrir(cfg.DB_FILE);
  migrar(db, cfg.DB_FILE, cfg.MIGRACIONES, { log });
  const seg = crearSeg(db);
  sembrar(db, seg, log);
  const backups = iniciarBackups(db, cfg.BACKUP_DIR, cfg.BACKUP_KEEP, log);

  const app = express();
  if (cfg.TRUST_PROXY) app.set('trust proxy', cfg.TRUST_PROXY === 'true' ? true : /^\d+$/.test(cfg.TRUST_PROXY) ? Number(cfg.TRUST_PROXY) : cfg.TRUST_PROXY);
  app.disable('x-powered-by');

  const origenPermitido = (origin, host) => {
    if (!origin) return true; // app nativa / herramientas sin Origin
    try { if (new URL(origin).host === host) return true; } catch { return false; }
    return cfg.CORS_ORIGINS.includes(origin);
  };

  app.use((req, res, next) => {
    if (cfg.REQUIERE_HTTPS && !req.secure) {
      if (req.path === '/api/health') return next();
      return res.status(426).json({ error: 'Se requiere HTTPS' });
    }
    res.set({
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'",
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use('/api', (req, res, next) => {
    const o = req.get('Origin');
    if (o && origenPermitido(o, req.get('Host'))) {
      res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Api-Key', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' });
    } else if (o) return res.status(403).json({ error: 'Origen no autorizado' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  const server = http.createServer(app);
  const ws = crearWs(server, db, seg, origenPermitido);
  rutas(app, { db, seg, ws, cfg, backups });
  app.use(express.static(cfg.WWW));
  app.use((err, req, res, next) => { // errores de parseo, tamaño, etc.
    if (res.headersSent) return next(err);
    const st = err.status || 500;
    if (st >= 500) console.error('[camilleros] error:', err.message);
    res.status(st).json({ error: st >= 500 ? 'Error interno' : 'Solicitud inválida' });
  });

  return new Promise((ok) => server.listen(cfg.PORT, '0.0.0.0', () => {
    log(`modo ${cfg.MODO}${cfg.PRODUCCION ? ' (producción)' : ''} en http://0.0.0.0:${server.address().port} · base ${cfg.DB_FILE}`);
    ok({ server, db, seg, ws });
  }));
}
module.exports = { iniciar };
