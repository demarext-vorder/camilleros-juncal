# Máquina de estados y circuito del camillero (Fase 4)

Estado: implementada en `server/src/estados.js` y `server/src/traslados.js`; migración `004_estados_circuito` (reversible).

## Dos niveles de estado
- **`estado` (macro)**, contrato de la v1: `EMITIDA`, `ACEPTADA`, `EN_TRASLADO`, `COMPLETADA`, `CANCELADA` y la nueva `POSTERGADA`. La app y la demo siguen entendiéndolo.
- **`fase` (detallada)**, 16 valores propios: PENDIENTE, ASIGNADO, ACEPTADO, EN_CAMINO_ORIGEN, ORIGEN_VERIFICADO, PACIENTE_VERIFICADO, EN_TRASLADO, DEMORADO, PAUSADO, REANUDADO, EN_DESTINO, ESPERANDO_RECEPCION, RETORNANDO, FINALIZADO, CANCELADO, POSTERGADO.
- PAUSADO y DEMORADO no cambian el macro: se deriva de `fase_previa` (un traslado pausado sigue activo y con responsable).

## Reglas (probadas en `estados.test.js` y `circuito.test.js`)
- Toda transición pasa por `mover()`: valida la matriz y usa `UPDATE … WHERE fase=?` (si otro la cambió, error 409 `CONCURRENCIA`).
- Terminales: FINALIZADO y CANCELADO (sin salida). Todo estado activo puede cancelarse.
- Con el paciente a cargo (desde que se retira) no se vuelve a PENDIENTE/ASIGNADO/POSTERGADO.
- Reasignar solo antes de verificar al paciente (`REASIGNACION_INSEGURA`).
- Cancelar con el paciente retirado: circuito de solicitud → entrega confirmada → confirmación del conmutador (admin puede forzar con motivo ≥10, auditado).
- Salir de turno: bloqueado con paciente a cargo (`PACIENTE_A_CARGO`); lo aceptado sin retirar vuelve a pendientes. Cerrar sesión no apaga el turno con paciente a cargo.

## Circuito configurable por tipo de traslado
Tabla `tipos_traslado.pasos`: `medio`, `origen`, `paciente` (siempre), `accesorios`, `recepcion`. Tipos de fábrica: SIMPLE, CON_EQUIPAMIENTO, COMPLETO. El admin crea otros con `POST /api/tipos-traslado`.
Orden obligatorio: medio → origen → paciente → accesorios. Al cumplirse todos los pasos exigidos el traslado pasa solo a EN_TRASLADO (`retirado_en`).
La verificación manual exige `motivo_manual` (≥5), queda en eventos y auditoría, y no saltea la validación de identidad: el código manual se valida igual que el escaneado.

## Endpoints nuevos o cambiados
`POST /traslados/:id/` + `verificar {paso,codigo,manual,motivo_manual}` · `en-camino` · `asignar` · `reasignar` · `postergar` · `reactivar` · `esperar-recepcion` · `recepcion {receptor,nota}` · `pausar {motivo,observacion,tipo:PAUSA|DEMORA}` · `reanudar`. `retirar` se mantiene como alias de `verificar paciente`.
`POST /traslados` admite `tipo_traslado_id` y `asignado_a`. `GET /catalogos` incluye `tipos_traslado`.

## Tiempos y alertas (vista)
`respuesta_seg` (emisión→aceptación), `desplazamiento_seg` (aceptación→retiro), `espera_seg` (pausas), `total_seg`, `efectivo_seg`, `alerta_demora` con umbrales `DEMORA_PEND_MIN`=10, `DEMORA_ASIG_MIN`=15, `DEMORA_TRAS_MIN`=30 (variables de entorno).

## Pendiente / no probado
- Sin pruebas en dispositivo real (cámara/escaneo de QR de origen, medio y accesorios).
- Panel del conmutador sin UI para asignar/reasignar/postergar (Fase 6); los endpoints existen y están probados por API.
- La demo (`demo.js`) no simula `fase` ni el circuito completo: conserva el flujo simple.
