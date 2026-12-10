-- Fase 7: mensajería conmutador <-> camillero (sin datos clínicos: solo texto corto operativo) y mensajes rápidos.
CREATE TABLE IF NOT EXISTS mensajes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  traslado_id INTEGER REFERENCES traslados(id),
  de_id INTEGER NOT NULL REFERENCES usuarios(id),
  a_id INTEGER REFERENCES usuarios(id),         -- NULL = para el conmutador (todos los conmutadores)
  texto TEXT NOT NULL,
  ts TEXT NOT NULL,
  leido_en TEXT
);
CREATE INDEX IF NOT EXISTS ix_msg_traslado ON mensajes(traslado_id);
CREATE INDEX IF NOT EXISTS ix_msg_a ON mensajes(a_id, leido_en);
CREATE TABLE IF NOT EXISTS mensajes_rapidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, para TEXT NOT NULL CHECK (para IN ('camillero','conmutador')),
  texto TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1
);
INSERT INTO mensajes_rapidos (para,texto) VALUES
  ('camillero','Voy en camino'),('camillero','Necesito ayuda'),('camillero','Ascensor ocupado, demoro unos minutos'),
  ('camillero','El paciente no está en el lugar indicado'),('camillero','Falta un accesorio o equipo'),('camillero','Llegué al destino, esperando recepción'),
  ('conmutador','Confirmá que recibiste el traslado'),('conmutador','Hay un cambio: avisame cuando puedas'),('conmutador','Urgente: comunicate con el conmutador'),
  ('conmutador','Gracias, queda registrado');
