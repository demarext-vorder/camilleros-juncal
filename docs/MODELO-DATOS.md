# Modelo de datos v2 (Fase 3) y mapeo con la referencia

La APK de referencia (Gizmedic) se usó **solo como referencia conceptual**: se tomaron los nombres de entidades y campos que figuran en el prompt maestro. No se asumen tipos, valores, relaciones ni endpoints de su API. Este modelo es propio (SQLite, `server/migrations/`).

## Migraciones
`001_base_v1` (esquema de la v1, idempotente) · `002_seguridad` · `003_modelo_datos`. Cada una tiene su `.down.sql`; antes de migrar o bajar se hace una copia `.bak` de la base. Ver `server/src/db.js` (`node src/db.js up|down <versión>`).

## Mapeo de entidades
| Referencia (conceptual) | Tabla propia | Notas |
|---|---|---|
| PACIENTES | `pacientes` | Mínimo necesario. Identificadores separados: `id` (interno), `numero_admision`, `historia`, `pulsera` (no se expone en búsquedas), `dni`. No se guarda información clínica ni de facturación. Campos de la referencia **no** incorporados por no ser indispensables: fechaNacimiento, sexo, institucionPlanFacturacion, motivoIngreso, funcionCama, tipoPaciente, fechaAlta |
| TRASLADOS | `traslados` | + `medio_transporte_id`, `ida_y_vuelta`, `origen_lugar_id`, `pausa_acumulada_seg`, `cancelacion_*` |
| TRASLADOS_DESTINOS | `traslado_destinos` | `orden`, `es_retorno`, `estado` (PENDIENTE/VERIFICADO), `entrada_en`, `salida_en`, `verificado_por` |
| TRASLADOS_ESTADOS / TIPOS | (Fase 4) | La máquina de estados ampliada se define en el backend en la Fase 4 |
| TRASLADOS_OBSERVACIONES | `eventos` + `nota_final` | Las observaciones por traslado quedan en el registro de eventos con cadena de hashes |
| Sitio / TipoSitio | `lugares` / `tipos_sitio` | QR único por lugar (`codigo`). Tipos: piso, habitación, cama, sector, consultorio, guardia, quirófano, imágenes, otro |
| MedioTransporte | `medios_transporte` | `requiere_validacion` administrable. Camilla, silla de ruedas, cama hospitalaria |
| ACCESORIOS_CUIDADOS / TIPOS_ACCESORIOS_CUIDADOS | `accesorios_cuidados` / `tipos_accesorio` | `requiere_verificacion`, `creado`, `modificado`; asociados por `traslado_accesorios` (con verificación individual). Son requerimientos indicados por el personal; la app no prescribe cuidados |
| TrasladoPausa | `traslado_pausas` + `motivos_pausa` | Motivo, inicio, fin, duración, observación, camillero |
| USUARIOS_CAMILLEROS | `usuarios` | + `legajo`, `contacto`, `ultimo_login`; `en_turno` ya existía. Sin contraseñas en texto plano (scrypt) |
| Mensaje | (Fase 7) | |
| RegistroDispositivo | (Fase 8) | Se creará con Firebase propio |

## Reglas implementadas
- Uno o varios destinos por traslado (máx. 6), en orden, cada uno verificado con su propio QR. Verificar fuera de orden o repetir un destino se rechaza.
- Ida y vuelta: exige el lugar de origen; el retorno se agrega como último destino y debe verificarse para finalizar.
- Pausa: no cambia el responsable ni saca al traslado de "activo"; mientras dure no se verifica el destino; suma `pausa_acumulada_seg`.
- Accesorios: los marcados `requiere_verificacion` se validan leyendo su código; el resto se confirma.

## Todavía NO está conectado a la pantalla (Fases 4–6)
La API ya acepta `destinos`, `ida_y_vuelta`, `origen_lugar_id`, `medio_transporte_id` y `accesorios` y las pausas (`/pausar`, `/reanudar`), pero los formularios de la app aún no los ofrecen, y la verificación de accesorios **no bloquea** el inicio del traslado hasta que se implemente el circuito configurable (Fase 4). `salida_en` queda reservado para esa fase.
