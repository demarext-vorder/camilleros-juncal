# Checklist de pruebas físicas — Android

Esta guía es para probar la app en un teléfono real, no en la computadora. Las pruebas automáticas (56 en total) ya cubren toda la lógica del servidor; esto cubre lo que solo se puede ver con el teléfono en la mano.

Antes de empezar: instalá la última APK (ver "Instalación" en `INSTALACION.md`) y tené a mano un segundo usuario (otro camillero o el conmutador) para ver los cambios en tiempo real desde otro teléfono o la computadora.

## 1. Instalación y actualización
- [ ] Instalar la APK desde cero en un teléfono que nunca tuvo la app.
- [ ] Con una versión vieja instalada, abrir la app y confirmar que aparece el aviso de actualización disponible.
- [ ] Tocar "Actualizar" y confirmar que descarga e instala la nueva versión sin perder la sesión iniciada (si no hay traslado activo).
- [ ] Con un traslado activo (paciente ya retirado), confirmar que el aviso de actualización NO interrumpe ni se puede instalar hasta terminar el traslado.

## 2. Cámara y escaneo de QR/código de pulsera
- [ ] Escanear la pulsera de un paciente de prueba — debe verificar identidad antes de permitir continuar.
- [ ] Probar con poca luz (pasillo, de noche) — confirmar que el flash/linterna de la cámara ayuda si está disponible.
- [ ] Escanear un código roto o ilegible — la app debe avisar con un mensaje claro, no cerrarse.
- [ ] Cancelar un escaneo a mitad de camino y confirmar que se puede reintentar sin reiniciar la app.
- [ ] Probar el ingreso manual de pulsera (cuando el QR no se puede leer) y confirmar que igual pide verificar identidad — nunca debe saltear ese paso.
- [ ] Escanear el QR de destino al llegar y confirmar que el traslado avanza de fase correctamente.

## 3. Notificaciones push (Firebase)
- [ ] Con la app cerrada (no en segundo plano, cerrada del todo), que el conmutador asigne un traslado — debe llegar la notificación.
- [ ] Tocar la notificación y confirmar que abre la app directo en la pantalla del traslado asignado.
- [ ] Confirmar que la notificación en la pantalla de bloqueo NO muestra nombre de paciente ni datos sensibles, solo un aviso genérico.
- [ ] Probar con el teléfono en modo ahorro de batería / optimización agresiva (configuración común en Xiaomi, Samsung, etc.) — confirmar que igual llegan las notificaciones.

## 4. Funcionamiento sin conexión
- [ ] Activar modo avión a mitad de un traslado y confirmar que la app sigue mostrando el estado y permite seguir los pasos.
- [ ] Avanzar pasos del traslado sin conexión y luego reconectar — confirmar que se sincroniza con el servidor sin duplicar ni perder pasos.
- [ ] Dejar el teléfono sin conexión más de 20 minutos (límite de la cola offline) y confirmar el comportamiento al reconectar.

## 5. Uso con las manos ocupadas / guantes
- [ ] Probar los botones principales con guantes de uso hospitalario puestos.
- [ ] Confirmar que los textos y botones se leen bien con la pantalla a la distancia típica de uso (empujando una camilla).

## 6. Batería y rendimiento
- [ ] Dejar la app abierta en segundo plano una jornada completa de turno y verificar consumo de batería razonable.
- [ ] Confirmar que no se desconecta el WebSocket (ver "Sin conexión" en la vista de equipo del conmutador) tras minutos de inactividad de pantalla.

## 7. Cierre de turno / logout
- [ ] Intentar cerrar sesión con un paciente ya retirado (en traslado) — debe bloquearse con aviso.
- [ ] Cerrar sesión con un traslado solo aceptado (paciente aún no retirado) — debe devolverse automáticamente a pendiente y permitir el logout.

## Cómo reportar lo que encuentres
Para cada ítem que falle: qué modelo de teléfono y versión de Android, qué se esperaba y qué pasó, y si se puede repetir. Eso alcanza para que se pueda corregir sin tener que adivinar.
