# Notificaciones push (FCM) — preparado, deshabilitado por defecto
- Requiere un **proyecto Firebase propio** (no se reutiliza ninguna configuración de apps de terceros).
- APK: secret `FIREBASE_GOOGLE_SERVICES_B64` (google-services.json en base64). Sin él, el APK se compila sin push.
- Servidor: `FCM_CREDENCIALES` (cuenta de servicio JSON). Sin él, el envío queda inactivo.
- El mensaje es solo `{tipo}` (genérico, data-only); la app arma la notificación sin datos del paciente.
- Estado: probado contra un FCM simulado en `server/test/push.test.js`. **No probado en un dispositivo real.**
