# Plan técnico — Camilleros Juncal 2.0 (rama `feature/camilleros-v2`)

Reglas: no se toca `main`; la v1 queda en el tag `v1-backup-main` (restauración: `git checkout v1-backup-main`). Migraciones aditivas y reversibles; datos ficticios únicamente.

## Decisiones de diseño (a validar con VORDER)
1. **Migraciones versionadas** (`server/migrations/NNN_*.sql` + tabla `schema_version`); cada migración con su `down`. Backup automático del `.db` antes de migrar.
2. **Modularizar servidor**: `server/src/{db,auth,ws,estados,traslados,catalogos,mensajes,stats,integracion}`.
3. **Modularizar cliente** sin bundler: ES modules nativos en `www/js/*` (estado, api, vistas, scanner, offline).
4. **Estados nuevos** como tabla `estados_traslado` + matriz de transiciones en el backend; los 5 estados viejos se mapean 1:1 (migración reversible).
5. **Tres modos**: DEMO (cliente, ya existe), PROPIO (Node+SQLite), INTEGRACIÓN (adaptador desactivado por defecto, probado con servidor simulado `server/mock-hospital/`).
6. **Sesiones**: token opaco con expiración (8 h) y renovación, almacenado hasheado; tabla `dispositivos`; WS se autentica con ticket de un solo uso (30 s) por mensaje inicial, no por URL.
7. **Almacenamiento seguro Android**: `@capacitor/preferences` no es seguro; se usará EncryptedSharedPreferences vía plugin propio (el servicio de alarma lo lee de ahí).

## Fases y entregables
| Fase | Contenido | Entregable verificable |
|---|---|---|
| 1 | Auditoría, rama, plan | docs/AUDITORIA.md, este plan (hecho) |
| 2 | Correcciones de seguridad 1–15 | tests de servidor + informe de seguridad |
| 3 | Modelo de datos (sitios, medios, accesorios, pausas, destinos, mensajes) | migraciones 001–00N, test de migración sobre copia de la DB v1 |
| 4 | Máquina de estados + circuito del camillero configurable | tests de transiciones y concurrencia |
| 5 | UI Android (paleta nueva, claro/oscuro, nav inferior, escáner con linterna) | capturas + APK de pruebas |
| 6 | Panel conmutador (tablero en tiempo real) | capturas |
| 7 | Mensajería, pausas, estadísticas, CSV/PDF | tests + muestras |
| 8 | FCM propio, reconexión, cola offline cifrada | requiere TU proyecto Firebase (`google-services.json`) |
| 9 | Adaptador hospitalario + servidor simulado | pruebas contra el simulado |
| 10 | Pruebas integrales, documentación, manuales, restauración | informe de pruebas (solo lo ejecutado) |

## Qué necesito de VORDER
- Proyecto Firebase propio (Fase 8). Sin él, el push queda como interfaz + stub.
- Secretos de firma de producción en GitHub Actions (Fase 2, punto 7): keystore nuevo (yo lo genero, vos lo cargás como secreto).
- Dónde va a correr el servidor con HTTPS (Fase 2, punto 5).

## Alcance honesto
Son ~10 fases; las voy a entregar en commits por fase en la rama, empezando por la 2. No declaro una prueba superada si no la ejecuté (por ejemplo, la instalación en un teléfono real y la alarma con pantalla bloqueada solo las podés confirmar vos).
