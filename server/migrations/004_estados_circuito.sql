-- Fase 4: estado operativo detallado ("fase") sobre el estado macro de la v1, circuito configurable por tipo de traslado.
-- `estado` (EMITIDA/ACEPTADA/EN_TRASLADO/COMPLETADA/CANCELADA + POSTERGADA) se conserva: es el contrato que ya usan la app y la demo.
ALTER TABLE traslados ADD COLUMN fase TEXT;
ALTER TABLE traslados ADD COLUMN fase_desde TEXT;
ALTER TABLE traslados ADD COLUMN fase_previa TEXT;
ALTER TABLE traslados ADD COLUMN tipo_traslado_id INTEGER;
ALTER TABLE traslados ADD COLUMN asignado_a INTEGER;
ALTER TABLE traslados ADD COLUMN paciente_verificado_en TEXT;
ALTER TABLE traslados ADD COLUMN llegada_en TEXT;
ALTER TABLE traslados ADD COLUMN postergado_motivo TEXT;
ALTER TABLE traslado_pausas ADD COLUMN tipo TEXT NOT NULL DEFAULT 'PAUSA';

UPDATE traslados SET fase = CASE estado
  WHEN 'EMITIDA' THEN 'PENDIENTE' WHEN 'ACEPTADA' THEN 'ACEPTADO' WHEN 'EN_TRASLADO' THEN 'EN_TRASLADO'
  WHEN 'COMPLETADA' THEN 'FINALIZADO' WHEN 'CANCELADA' THEN 'CANCELADO' ELSE 'PENDIENTE' END;
UPDATE traslados SET fase_previa = fase, fase = 'PAUSADO'
  WHERE estado IN ('ACEPTADA','EN_TRASLADO') AND EXISTS (SELECT 1 FROM traslado_pausas p WHERE p.traslado_id = traslados.id AND p.fin IS NULL);
UPDATE traslados SET fase_desde = COALESCE(completado_en, retirado_en, aceptado_en, emitido_en);

CREATE TABLE IF NOT EXISTS tipos_traslado (
  id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL,
  pasos TEXT NOT NULL DEFAULT '["paciente"]',   -- pasos adicionales posibles: medio, origen, accesorios, recepcion (paciente siempre)
  activo INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO tipos_traslado (codigo,nombre,pasos) VALUES
  ('SIMPLE','Traslado simple','["paciente"]'),
  ('CON_EQUIPAMIENTO','Con equipamiento a verificar','["paciente","accesorios"]'),
  ('COMPLETO','Circuito completo','["medio","origen","paciente","accesorios","recepcion"]');
UPDATE traslados SET tipo_traslado_id = (SELECT id FROM tipos_traslado WHERE codigo='SIMPLE');

CREATE TABLE IF NOT EXISTS traslado_pasos (
  traslado_id INTEGER NOT NULL REFERENCES traslados(id), paso TEXT NOT NULL,
  hecho_en TEXT NOT NULL, hecho_por INTEGER, manual INTEGER NOT NULL DEFAULT 0, detalle TEXT,
  PRIMARY KEY (traslado_id, paso)
);
CREATE INDEX IF NOT EXISTS ix_tr_fase ON traslados(fase);
