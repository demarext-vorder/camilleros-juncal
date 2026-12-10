# API propia de Camilleros Juncal v2

Base: `https://<servidor>/api`. JSON. Autenticación: `Authorization: Bearer <token>` (se obtiene en `/login`).
Esta API es **propia** de la app; no reproduce ni imita endpoints del sistema hospitalario.

## Sesión
| Método y ruta | Rol | Descripción |
|---|---|---|
| GET `/health` | público | Estado del servidor y modo (`demo`/`produccion`/`integracion`). |
| POST `/login` `{usuario,pin}` | público | Devuelve `{token,usuario}`. Limitado por intentos. |
| POST `/logout` `{token_push?}` | todos | Cierra sesión. Conserva el turno si hay paciente a cargo. |
| POST `/ws-ticket` | todos | Ticket de un solo uso para abrir el WebSocket `/ws?ticket=…`. |
| POST `/pin` | todos | Cambia el PIN propio. |
| POST `/turno` `{en_turno}` | camillero | Turno on/off. Se rechaza con `PACIENTE_A_CARGO` si lleva un paciente. |
| POST/DELETE `/dispositivos` | todos | Registra/quita el token push (FCM) del dispositivo. |

## Traslados (`/traslados`)
| Ruta | Rol | Descripción |
|---|---|---|
| GET `/traslados` | todos | Lista filtrada por rol (el camillero ve solo lo suyo o lo pendiente). |
| POST `/traslados` | conmutador/admin | Emite: `paciente_id, destino_id, prioridad, tipo_traslado, asignar_a?`. |
| POST `/:id/aceptar` | camillero | "Me hago cargo". Concurrencia optimista: solo uno gana (409 al resto). |
| POST `/:id/en-camino` | camillero | Marca que se dirige a retirar. |
| POST `/:id/liberar` | camillero | Devuelve el traslado antes de retirar al paciente. |
| POST `/:id/verificar` `{paso,codigo,manual?,motivo_manual?}` | camillero | Verifica un paso del circuito en orden (medio, origen, paciente, accesorios, recepción). La entrada manual exige motivo y **no** saltea la verificación de identidad. |
| POST `/:id/retirar` | camillero | Alias de `verificar` con el paso paciente. |
| POST `/:id/completar` | camillero | Cierra el traslado en destino. |
| POST `/:id/esperar-recepcion`, `/recepcion` | camillero | Espera y confirmación de recepción. |
| POST `/:id/pausar`, `/reanudar` | camillero | Pausas (con motivo) y demoras. |
| POST `/:id/asignar`, `/reasignar`, `/postergar`, `/reactivar` | conmutador/admin | Gestión desde el tablero. |
| POST `/:id/cancelar` | conmutador/admin | Cancelación directa (antes del retiro). |
| POST `/:id/solicitar-cancelacion` → `/resolver-cancelacion` → `/confirmar-cancelacion` | conmutador → camillero → conmutador | Cancelación con paciente ya retirado. |
| GET `/:id/eventos`, `/:id/pausas` | conmutador/admin | Línea de tiempo auditada (cadena de hashes). |

Estados: macro `EMITIDA, ACEPTADA, EN_TRASLADO, COMPLETADA, CANCELADA, POSTERGADA` y 16 fases (ver `MAQUINA-ESTADOS.md`).
Una transición inválida responde **409** con `{error, codigo}`.

## Mensajes, estadísticas, administración
- GET `/mensajes-rapidos`, POST `/mensajes`, GET `/mensajes`, GET `/mensajes/sin-leer`, POST `/mensajes/:id/leer`. Máx. 20/min por usuario.
- GET `/estadisticas?desde&hasta` y `/estadisticas/exportar?formato=csv|pdf` (conmutador/admin; sin datos de pacientes; exportaciones auditadas).
- Admin: `/usuarios`, `/lugares`, `/catalogos`, `/tipos-traslado`, `/medios-transporte`, `/accesorios`, `/pacientes/import`, `/auditoria`, `/auditoria/verificar`, `/respaldo`.
- Integración (admin): GET `/integracion/estado`, POST `/integracion/sincronizar`. Deshabilitada por defecto.

## WebSocket
`/ws?ticket=…`. Mensajes `{tipo:'nueva'|'actualizado'|'mensaje'|…}`. Se filtran por rol, turno y asignación; no contienen datos clínicos de más.
Push (FCM): solo `{tipo}` genérico, sin datos de pacientes en pantalla bloqueada.
