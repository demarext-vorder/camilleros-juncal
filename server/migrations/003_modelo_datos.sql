-- Fase 3: catálogos configurables, destinos múltiples, accesorios, pausas. Solo agrega; los datos v1 se conservan.
CREATE TABLE IF NOT EXISTS tipos_sitio (
  id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL
);
INSERT OR IGNORE INTO tipos_sitio (codigo,nombre) VALUES
  ('piso','Piso'),('habitacion','Habitación'),('cama','Cama'),('sector','Sector'),('consultorio','Consultorio'),
  ('guardia','Guardia'),('quirofano','Quirófano'),('imagenes','Diagnóstico por imágenes'),('otro','Otro destino institucional');

ALTER TABLE lugares ADD COLUMN tipo_sitio_id INTEGER;
UPDATE lugares SET tipo_sitio_id = (SELECT id FROM tipos_sitio WHERE codigo = CASE
  WHEN sector LIKE 'Quir%' THEN 'quirofano' WHEN sector LIKE 'Diagn%' THEN 'imagenes' WHEN sector LIKE 'Emerg%' THEN 'guardia' ELSE 'sector' END);

CREATE TABLE IF NOT EXISTS medios_transporte (
  id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL,
  requiere_validacion INTEGER NOT NULL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO medios_transporte (codigo,nombre,requiere_validacion) VALUES
  ('CAMILLA','Camilla',0),('SILLA-RUEDAS','Silla de ruedas',0),('CAMA-HOSP','Cama hospitalaria',0);

CREATE TABLE IF NOT EXISTS tipos_accesorio (
  id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL
);
INSERT OR IGNORE INTO tipos_accesorio (codigo,nombre) VALUES ('equipo','Equipamiento'),('cuidado','Cuidado o requerimiento');
CREATE TABLE IF NOT EXISTS accesorios_cuidados (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tipo_id INTEGER NOT NULL, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL,
  requiere_verificacion INTEGER NOT NULL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1, creado TEXT NOT NULL, modificado TEXT NOT NULL
);
INSERT OR IGNORE INTO accesorios_cuidados (tipo_id,codigo,nombre,requiere_verificacion,creado,modificado) VALUES
  ((SELECT id FROM tipos_accesorio WHERE codigo='equipo'),'ACC-OXIGENO','Oxígeno',1,datetime('now'),datetime('now')),
  ((SELECT id FROM tipos_accesorio WHERE codigo='equipo'),'ACC-SUERO','Suero',0,datetime('now'),datetime('now')),
  ((SELECT id FROM tipos_accesorio WHERE codigo='equipo'),'ACC-MONITOR','Monitor',1,datetime('now'),datetime('now')),
  ((SELECT id FROM tipos_accesorio WHERE codigo='cuidado'),'ACC-AISLAMIENTO','Aislamiento',0,datetime('now'),datetime('now')),
  ((SELECT id FROM tipos_accesorio WHERE codigo='cuidado'),'ACC-ENFERMERIA','Acompañamiento de enfermería',0,datetime('now'),datetime('now')),
  ((SELECT id FROM tipos_accesorio WHERE codigo='equipo'),'ACC-OTRO','Equipamiento adicional',0,datetime('now'),datetime('now'));

CREATE TABLE IF NOT EXISTS motivos_pausa (
  id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO motivos_pausa (codigo,nombre) VALUES
  ('ASCENSOR','Espera de ascensor'),('ENFERMERIA','Espera de enfermería'),('ESTUDIOS','Espera de estudios'),
  ('PACIENTE_NO_DISP','Paciente no disponible'),('DESTINO_NO_DISP','Destino no disponible'),
  ('EQUIPO_NO_DISP','Equipamiento no disponible'),('INCONVENIENTE','Inconveniente operativo'),('OTRO','Otro motivo');

ALTER TABLE traslados ADD COLUMN medio_transporte_id INTEGER;
ALTER TABLE traslados ADD COLUMN ida_y_vuelta INTEGER NOT NULL DEFAULT 0;
ALTER TABLE traslados ADD COLUMN origen_lugar_id INTEGER;
ALTER TABLE traslados ADD COLUMN pausa_acumulada_seg INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS traslado_destinos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  traslado_id INTEGER NOT NULL REFERENCES traslados(id),
  orden INTEGER NOT NULL, lugar_id INTEGER NOT NULL REFERENCES lugares(id),
  es_retorno INTEGER NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','VERIFICADO')),
  entrada_en TEXT, salida_en TEXT, verificado_por INTEGER,
  UNIQUE (traslado_id, orden)
);
CREATE INDEX IF NOT EXISTS ix_td_traslado ON traslado_destinos(traslado_id);
-- Los traslados v1 pasan a tener un único destino (orden 1).
INSERT INTO traslado_destinos (traslado_id,orden,lugar_id,estado,entrada_en)
  SELECT id, 1, destino_id, CASE WHEN estado='COMPLETADA' THEN 'VERIFICADO' ELSE 'PENDIENTE' END, completado_en FROM traslados;

CREATE TABLE IF NOT EXISTS traslado_accesorios (
  traslado_id INTEGER NOT NULL REFERENCES traslados(id), accesorio_id INTEGER NOT NULL REFERENCES accesorios_cuidados(id),
  verificado_en TEXT, verificado_por INTEGER,
  PRIMARY KEY (traslado_id, accesorio_id)
);
CREATE TABLE IF NOT EXISTS traslado_pausas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  traslado_id INTEGER NOT NULL REFERENCES traslados(id), camillero_id INTEGER NOT NULL,
  motivo_id INTEGER NOT NULL REFERENCES motivos_pausa(id), inicio TEXT NOT NULL, fin TEXT, duracion_seg INTEGER, observacion TEXT
);
CREATE INDEX IF NOT EXISTS ix_tp_traslado ON traslado_pausas(traslado_id);

-- Identificadores diferenciados del paciente (id interno / admisión / historia clínica / pulsera) y datos de ubicación mínimos.
ALTER TABLE pacientes ADD COLUMN numero_admision TEXT;
ALTER TABLE pacientes ADD COLUMN habitacion TEXT;
ALTER TABLE pacientes ADD COLUMN piso TEXT;
-- Camilleros.
ALTER TABLE usuarios ADD COLUMN legajo TEXT;
ALTER TABLE usuarios ADD COLUMN contacto TEXT;
ALTER TABLE usuarios ADD COLUMN ultimo_login TEXT;
