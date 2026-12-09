-- Fase 2: sesiones con vencimiento (token guardado como hash), auditoría, cadena de integridad
-- en eventos, bloqueo de login persistente y circuito seguro de cancelación. Solo agrega.
CREATE TABLE IF NOT EXISTS sesiones_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT UNIQUE NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  creado TEXT NOT NULL, ultimo_uso TEXT NOT NULL, expira TEXT NOT NULL,
  revocada INTEGER NOT NULL DEFAULT 0, motivo_revocacion TEXT,
  dispositivo TEXT, ip TEXT
);
CREATE INDEX IF NOT EXISTS ix_ses_usuario ON sesiones_v2(usuario_id);
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL, usuario_id INTEGER, tipo TEXT NOT NULL, detalle TEXT, ip TEXT
);
CREATE INDEX IF NOT EXISTS ix_aud_ts ON auditoria(ts);
ALTER TABLE eventos ADD COLUMN prev_hash TEXT;
ALTER TABLE eventos ADD COLUMN hash TEXT;
ALTER TABLE usuarios ADD COLUMN intentos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usuarios ADD COLUMN bloqueado_hasta TEXT;
ALTER TABLE traslados ADD COLUMN cancelacion_solicitada_en TEXT;
ALTER TABLE traslados ADD COLUMN cancelacion_resuelta_en TEXT;
