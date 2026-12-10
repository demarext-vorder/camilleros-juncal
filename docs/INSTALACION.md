# Instalación y despliegue

## Requisitos
Node.js ≥ 22.5 (usa `node:sqlite`), un dominio con **HTTPS** (proxy inverso: Caddy/nginx) y disco con backups.

## Servidor
```bash
cd server && npm ci
MODO=produccion ADMIN_PIN=<PIN numérico propio> PORT=3000 TRUST_PROXY=1 DATA_DIR=/var/lib/camilleros node server.js
```
- Las migraciones (001–006) se aplican solas al arrancar. Backups automáticos cada 6 h en `DATA_DIR/backups` (`BACKUP_KEEP`).
- Variables útiles: `SESION_IDLE_MIN`, `SESION_MAX_H`, `CORS_ORIGINS`, `DEMORA_PEND_MIN/ASIG_MIN/TRAS_MIN`, `TZ` (por defecto `America/Argentina/Buenos_Aires`).
- Modo `demo`: datos ficticios, sin backups ni integración. **No usar con pacientes reales.**
- Cambiá los PIN de fábrica antes de cargar usuarios reales.

## APK
1. Rama `feature/camilleros-v2` → GitHub Actions "Compilar APK" (corre sola en cada push; ejecuta antes los tests del servidor).
2. Sale como *prerelease* `v2-N` (versión 2.0.N). No pisa el actualizador de la v1.
3. Secrets recomendados: `KEYSTORE_B64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`. Sin ellos se firma con clave temporal y **cada compilación pide desinstalar la anterior**.
4. Si la v2 está firmada distinto que la v1, hay que desinstalar la v1 antes (la v1 no se borra del repo: está en `main`).
5. Opcional push: `FIREBASE_GOOGLE_SERVICES_B64` y `FCM_CREDENCIALES` (ver `PUSH-FCM.md`).

## Restaurar / volver a la versión anterior
- **Datos:** detener el servidor → `node src/restaurar.js <backup.db>` (guarda antes la base actual como `.antes-de-restaurar.<fecha>`). Luego arrancar.
- **Esquema:** las migraciones son reversibles (`.down.sql`); `db.js: bajar(db, file, dir, versión)` baja a una versión anterior. Probado 6→3→6.
- **App/servidor v1:** la v1 sigue intacta en `main`. Para volver: desplegar `main`, instalar el APK `apk-N` de la v1 y restaurar el backup previo a la migración.
- Nada de esto se probó sobre un servidor real de producción (ver `INFORME-PRUEBAS.md`).
