ALTER TABLE traslados DROP COLUMN cancelacion_resuelta_en;
ALTER TABLE traslados DROP COLUMN cancelacion_solicitada_en;
ALTER TABLE usuarios DROP COLUMN bloqueado_hasta;
ALTER TABLE usuarios DROP COLUMN intentos;
ALTER TABLE eventos DROP COLUMN hash;
ALTER TABLE eventos DROP COLUMN prev_hash;
DROP TABLE IF EXISTS auditoria;
DROP TABLE IF EXISTS sesiones_v2;
