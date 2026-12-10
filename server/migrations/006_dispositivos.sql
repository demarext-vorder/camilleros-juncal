-- Fase 8: tokens de notificaciones push (FCM) por dispositivo. Un token pertenece a un solo usuario a la vez.
CREATE TABLE IF NOT EXISTS dispositivos (
  token TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  plataforma TEXT NOT NULL DEFAULT 'android', creado TEXT NOT NULL, ultimo_uso TEXT
);
CREATE INDEX IF NOT EXISTS ix_disp_usuario ON dispositivos(usuario_id);
