# Auditoría — Camilleros Juncal v1 (rama main, tag `v1-backup-main`)

Fecha: 2026-12-09. Alcance: código actual contra el "Prompt Maestro 2.0". Todo verificado leyendo el código; no se ejecutó nada contra servidores reales.

## 1. Qué existe y se conserva
- App web en `www/` (app.js 645 líneas, demo.js, styles.css) empaquetada con Capacitor; APK por GitHub Actions; actualización desde GitHub Releases.
- Servidor `server/server.js` (423 líneas, un solo archivo): Express + node:sqlite + ws + qrcode. 5 tablas: usuarios, sesiones, pacientes, lugares, traslados (+eventos).
- Estados: EMITIDA → ACEPTADA → EN_TRASLADO → COMPLETADA / CANCELADA.
- Servicio nativo de alarma (AlertaService), modo demo, permisos de primer inicio.

## 2. Hallazgos de seguridad (los 15 del prompt, verificados)
| # | Punto | Estado en v1 | Evidencia |
|---|---|---|---|
| 1 | WS sin filtro por rol/asignación | CONFIRMADO. Solo filtra `nueva` por en_turno; `actualizada` llega a todos con datos del paciente | server.js `emitir()` |
| 2 | Sesiones sin vencimiento | CONFIRMADO. `sesiones.creado` se guarda pero nunca se valida | `auth()` |
| 3 | Token por URL | CONFIRMADO. `req.query.token` en HTTP y `/ws?token=` | `auth()`, WS, app.js:165 y AlertaService |
| 4 | Token en localStorage | CONFIRMADO | app.js:283 |
| 5 | HTTP permitido | CONFIRMADO. `usesCleartextTraffic=true` en el manifest | prepare-android.py |
| 6 | CORS `*` | CONFIRMADO | server.js middleware /api |
| 7 | Keystore en el repo | CONFIRMADO (decisión consciente en v1; repo público) | resources/debug.keystore |
| 8 | Credenciales demo por defecto | CONFIRMADO. admin/1234 siempre se crea; demo con SEED_DEMO≠0 | server.js arranque |
| 9 | Coincidencia por fragmentos de código | CONFIRMADO. `pacientePorCodigo` prueba el texto crudo, solo dígitos y cada trozo; además acepta DNI e historia | server.js |
| 10 | Código QR de destino enviado al cliente | CONFIRMADO. `destino_codigo` va en cada traslado (la app lo usa solo en demo) | SQL_TR |
| 11 | Cancelar con el paciente ya retirado | CONFIRMADO. El conmutador puede cancelar EN_TRASLADO sin resolución | `/cancelar` |
| 12 | WS no revalida sesión | PARCIAL. Lee el usuario en cada envío (turno), pero no cierra el socket si se revoca la sesión o se desactiva el usuario | WS connection |
| 13 | Exceso de datos personales | CONFIRMADO. DNI e historia viajan al camillero | SQL_TR |
| 14 | Auditoría/backups | PARCIAL. Hay `eventos`, sin backups ni integridad | — |
| 15 | Datos demo vs reales separados | NO. Misma base y mismo arranque | — |

Otros hallazgos propios:
- `/api/pacientes/import` acepta `X-Api-Key` comparada con `===` (no constante) y sin límite de tasa.
- PIN de 4 dígitos con scrypt: bien el hash, débil el espacio de claves. Límite de intentos solo en memoria y por IP+usuario.
- `express.json` limit 5 MB para todo; sin validación de esquema.
- Sin migraciones versionadas (`CREATE TABLE IF NOT EXISTS`): cualquier cambio de columnas rompería bases existentes.
- Carrera ya cubierta: aceptación usa `BEGIN IMMEDIATE` + UPDATE condicionado (bien).
- app.js re-renderiza todo en cada evento WS (puede borrar la nota que se está escribiendo; ya hay un parche con `S.nota`).

## 3. Diferencias contra el prompt (funcionalidad)
Faltan: máquina de estados ampliada, pausas/demoras, múltiples destinos e ida y vuelta, catálogos (sitios, medios de transporte, accesorios), mensajería, FCM, cola offline, adaptador hospitalario, estadísticas ampliadas, CSV/PDF, tema oscuro, modularización.

## 4. Datos y restricciones adoptadas
- Las entidades de la APK de referencia se usan solo como referencia conceptual; no se copia código ni recursos, no se llama a ninguna URL de esa APK.
- Ninguna conexión al sistema real sin documentación, autorización y credenciales.
