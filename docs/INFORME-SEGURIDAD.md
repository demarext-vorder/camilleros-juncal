# Informe de seguridad — Fase 2 (rama feature/camilleros-v2)

Solo se afirma como "probado" lo que se ejecutó. Tests del servidor: `cd server && npm test` (17 tests, pasan en local y en GitHub Actions). Además se hizo una prueba de punta a punta en un navegador real (login → WebSocket → emisión → alarma del camillero) sin errores de consola ni de CSP.

| # | Punto | Resultado | Cómo se verificó |
|---|---|---|---|
| 1 | WebSocket filtrado por rol/turno/asignación | Corregido. El camillero recibe solo lo suyo; de traslados ajenos, apenas id/estado para cerrar su alerta | test automático |
| 2 | Vencimiento de sesiones | Corregido: vence por inactividad (8 h) y tope absoluto (16 h), renovación deslizante, revocación, token guardado como hash | test automático |
| 3 | Token por URL | Corregido en HTTP y WebSocket (ticket de un solo uso, 30 s, por mensaje inicial) | test automático + navegador. Servicio Android: compila en CI; **no probado en un teléfono** |
| 4 | Token en localStorage | Web: `sessionStorage` (se borra al cerrar la pestaña). Android: EncryptedSharedPreferences (Keystore). | web probado; Android compila, **no probado en teléfono** |
| 5 | HTTPS/WSS | Servidor: en producción responde 426 a HTTP. Android: `usesCleartextTraffic=false` salvo compilación de prueba con `permitir_http` | HTTPS probado simulando proxy (`X-Forwarded-Proto`); **TLS real no probado** (lo termina un proxy/hosting) |
| 6 | CORS | Lista de orígenes (`CORS_ORIGINS`), nunca `*` | test automático |
| 7 | Firma | Sin claves en el repo; firma por secretos de Actions; sin secretos usa clave temporal | build en CI. **Pendiente: cargar los 4 secretos.** La clave v1 sigue en el historial de git (era pública) |
| 8 | Credenciales por defecto | Solo en MODO=demo. En producción: no hay usuarios demo, PIN ≥ 6 dígitos y no triviales, admin con PIN aleatorio mostrado una vez | test automático |
| 9 | Coincidencia de pulsera | Exacta con `<pulsera>` o `PAC:<pulsera>`; no DNI, no historia, no fragmentos; ambiguas rechazadas | test automático |
| 10 | QR de destino en el cliente | El servidor no lo envía (ni a camilleros ni a conmutador); la lista de lugares del camillero no trae códigos | test automático |
| 11 | Cancelar con paciente retirado | Circuito: solicitud del conmutador → entrega confirmada por el camillero → recepción confirmada por el conmutador. Forzado solo admin con motivo, auditado | servidor: test automático. Pantallas: probadas solo en código, **no recorridas en el navegador** |
| 12 | Revalidar WS abiertos | Se cierran al desactivar usuario, logout, cambio/restablecimiento de PIN y al vencer la sesión | test automático |
| 13 | Minimizar datos | Camillero: DNI enmascarado (•••123), sin historia clínica, sin emisor. Avisos en pantalla bloqueada sin nombre del paciente | servidor probado; notificación nativa **no probada en teléfono** |
| 14 | Auditoría, backup, recuperación | Tabla `auditoria` (logins, fallos, cambios de usuarios, importaciones, verificación manual); eventos con cadena de hashes (se detecta manipulación); backup `VACUUM INTO` cada 6 h con rotación; `src/restaurar.js` | auditoría y cadena: test automático. **Backup y restauración: escritos, no probados** |
| 15 | Demo separado de lo real | `MODO=demo` usa `demo.db`; real usa `camilleros.db`; producción rechaza MODO=demo | test automático |

## Otras mejoras incluidas
Bloqueo de cuenta persistente (5 fallos → 1 min, 10 → 15 min) con respuesta uniforme para usuario inexistente; límite por IP; validación y tope de tamaño de entradas; cabeceras de seguridad y CSP; Origin del WebSocket validado; migraciones versionadas con copia previa y `down` (probado: base v1 con datos se adopta sin pérdida y se puede bajar de versión).

## Límites conocidos (para fases siguientes)
- La sesión web no usa cookie HttpOnly; `sessionStorage` es suficiente para esta etapa pero no inmune a XSS.
- Pacientes con pulsera repetida: se rechazan, pero hay que corregir el dato en origen. No hay aún índice único por pulsera (puede haber datos viejos duplicados).
- El ingreso manual de pulsera queda registrado, pero todavía no exige autorización del conmutador (Fase 4).
- Rotación de la clave de firma y del `INGRESOS_API_KEY`: manual.

## Configuración del servidor (variables de entorno)
`NODE_ENV=production`, `MODO=propio|integracion|demo`, `PORT`, `DB_FILE`, `DATA_DIR`, `BACKUP_DIR`, `BACKUP_KEEP`, `ADMIN_PIN` (solo primer arranque), `CORS_ORIGINS`, `TRUST_PROXY` (ej. `1` detrás de un proxy HTTPS), `SESION_IDLE_MIN`, `SESION_MAX_H`, `INGRESOS_URL/TOKEN/API_KEY`.
Restaurar un backup (servidor detenido): `node server/src/restaurar.js <archivo.db>`. Volver a la v1: `git checkout v1-backup-main`.


## Actualización (Fase 10, 2026-12-09)
Controles implementados y probados en servidor: sesiones con hash y revocación, ticket WS de un solo uso, filtrado por rol/turno/asignación, verificación exacta de pulsera y destino, ingreso manual con motivo (sin saltear identidad), cadena de hashes de auditoría, límites de intentos y de mensajes, CORS por lista, CSP, neutralización de fórmulas en CSV, push sin datos personales, adaptador hospitalario apagado por defecto.
Pendiente / no verificado: pruebas en dispositivo (almacenamiento seguro, pantalla bloqueada), TLS real, revisión legal de protección de datos de salud (Argentina) antes de uso institucional, pentest externo, rotación de PIN iniciales y de claves de firma.
