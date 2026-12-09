-- Esquema base de la v1 (main). Es idempotente: una base v1 existente queda "adoptada" sin cambios.
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('camillero','conmutador','admin')),
  salt TEXT NOT NULL, pin_hash TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  en_turno INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sesiones (
  token TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL, creado TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pacientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dni TEXT UNIQUE, historia TEXT, nombre TEXT NOT NULL,
  cama TEXT, sector TEXT, pulsera TEXT,
  aislamiento INTEGER DEFAULT 0, oxigeno INTEGER DEFAULT 0, movilidad TEXT DEFAULT 'camilla',
  actualizado TEXT
);
CREATE INDEX IF NOT EXISTS ix_pac_pulsera ON pacientes(pulsera);
CREATE TABLE IF NOT EXISTS lugares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL, sector TEXT, activo INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS traslados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
  origen TEXT, destino_id INTEGER NOT NULL REFERENCES lugares(id),
  prioridad TEXT NOT NULL DEFAULT 'normal',
  requisitos TEXT DEFAULT '', nota_emision TEXT DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'EMITIDA',
  emitido_por INTEGER REFERENCES usuarios(id), emitido_en TEXT NOT NULL,
  camillero_id INTEGER REFERENCES usuarios(id), aceptado_en TEXT,
  retirado_en TEXT, completado_en TEXT,
  nota_final TEXT DEFAULT '', motivo_cancelacion TEXT
);
CREATE INDEX IF NOT EXISTS ix_tr_estado ON traslados(estado);
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  traslado_id INTEGER NOT NULL, ts TEXT NOT NULL, usuario TEXT, tipo TEXT NOT NULL, detalle TEXT
);
