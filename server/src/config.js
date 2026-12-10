'use strict';
const path = require('path');
const env = process.env;
const lista = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

const PRODUCCION = env.NODE_ENV === 'production';
const MODO = String(env.MODO || (PRODUCCION ? 'propio' : 'demo')).toLowerCase();
if (!['demo', 'propio', 'integracion'].includes(MODO)) throw new Error(`MODO inválido: ${MODO}`);
if (PRODUCCION && MODO === 'demo') throw new Error('MODO=demo no está permitido con NODE_ENV=production');

const DATA = env.DATA_DIR || path.join(__dirname, '..', 'data');
module.exports = {
  PRODUCCION, MODO,
  PORT: Number(env.PORT || 3000),
  // Demo y datos reales nunca comparten archivo por defecto.
  DB_FILE: env.DB_FILE || path.join(DATA, MODO === 'demo' ? 'demo.db' : 'camilleros.db'),
  BACKUP_DIR: env.BACKUP_DIR !== undefined ? env.BACKUP_DIR : (MODO === 'demo' ? '' : path.join(DATA, 'backups')),
  BACKUP_KEEP: Number(env.BACKUP_KEEP || 14),
  DEMORA_PEND_MIN: Number(env.DEMORA_PEND_MIN || 10),     // alerta: pendiente sin tomar
  DEMORA_ASIG_MIN: Number(env.DEMORA_ASIG_MIN || 15),     // alerta: aceptado sin retirar al paciente
  DEMORA_TRAS_MIN: Number(env.DEMORA_TRAS_MIN || 30),     // alerta: traslado en marcha demasiado largo
  FCM_CREDENCIALES: env.FCM_CREDENCIALES || '',            // ruta al JSON de la cuenta de servicio de Firebase (vacío = push deshabilitado)
  FCM_URL_BASE: env.FCM_URL_BASE || '',                    // solo para pruebas con un FCM simulado
  SESION_IDLE_MIN: Number(env.SESION_IDLE_MIN || 480),   // vence por inactividad (un turno)
  SESION_MAX_H: Number(env.SESION_MAX_H || 16),          // vence siempre, aunque se use
  TICKET_SEG: Number(env.TICKET_SEG || 30),
  REQUIERE_HTTPS: PRODUCCION || env.REQUIRE_HTTPS === '1',
  TRUST_PROXY: env.TRUST_PROXY || '',
  CORS_ORIGINS: lista(env.CORS_ORIGINS || 'https://localhost,http://localhost,capacitor://localhost'),
  PIN_MIN: MODO === 'demo' ? 4 : 6,
  PIN_MAX: 12,
  ADMIN_PIN: env.ADMIN_PIN || '',
  // Adaptador hospitalario (solo MODO=integracion). Deshabilitado salvo HOSPITAL_HABILITADO=1. Ver docs/INTEGRACION-HOSPITALARIA.md.
  HOSPITAL_HABILITADO: env.HOSPITAL_HABILITADO || '0', HOSPITAL_URL: env.HOSPITAL_URL || env.INGRESOS_URL || '', HOSPITAL_TOKEN: env.HOSPITAL_TOKEN || env.INGRESOS_TOKEN || '',
  HOSPITAL_HEADER_AUTH: env.HOSPITAL_HEADER_AUTH || '', HOSPITAL_MAPEO: env.HOSPITAL_MAPEO || '', HOSPITAL_PERMITIR_HTTP: env.HOSPITAL_PERMITIR_HTTP || '0',
  HOSPITAL_SYNC_MIN: Number(env.HOSPITAL_SYNC_MIN || env.INGRESOS_SYNC_MIN || 5), HOSPITAL_TIMEOUT_MS: Number(env.HOSPITAL_TIMEOUT_MS || 10000),
  INGRESOS_API_KEY: env.INGRESOS_API_KEY || '',
  INGRESOS_URL: env.INGRESOS_URL || '',
  INGRESOS_TOKEN: env.INGRESOS_TOKEN || '',
  INGRESOS_SYNC_MIN: Number(env.INGRESOS_SYNC_MIN || 5),
  WWW: path.join(__dirname, '..', '..', 'www'),
  MIGRACIONES: path.join(__dirname, '..', 'migrations'),
};
