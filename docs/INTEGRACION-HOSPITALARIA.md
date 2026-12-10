# Adaptador hospitalario — deshabilitado por defecto
**No se conecta al servidor real del sanatorio** sin autorización, documentación oficial y credenciales legítimas.
- Se activa solo con `MODO=integracion` + `HOSPITAL_HABILITADO=1` + `HOSPITAL_URL` en **https** (`HOSPITAL_PERMITIR_HTTP=1` solo para pruebas locales).
- Contrato propio (a acordar con el proveedor): respuesta JSON con una lista de ingresos; el mapeo de campos se define en `HOSPITAL_MAPEO` (JSON). Auth: `HOSPITAL_TOKEN`/`HOSPITAL_HEADER_AUTH`.
- Límites: 5 MB y 20 000 registros por sincronización, timeout configurable, reintentos con backoff.
- Nunca borra pacientes; no pisa la pulsera de un paciente con traslado activo.
- Simulador: `node server/tools/hospital-simulado.js` (datos ficticios; modos de falla `500/lento/basura/enorme/sinlista`). Tests: `server/test/hospital.test.js`.
- Antes de uso institucional: verificar normativa argentina de protección de datos de salud (Ley 25.326 y vigentes).
