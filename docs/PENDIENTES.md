# Pendientes — Camilleros Juncal 2.1

Este documento registra lo que falta del plan "2.1 — Consolidación, Optimización y Estabilización", para que no quede solo en el chat. Se actualiza a medida que se completan ítems.

## Hecho en esta ronda (Fase 10.2 / 2.1)
- Firma de desarrollo permanente para los APK (checksum SHA-256, canales dev/prod separados).
- Seguridad de logout con paciente a cargo + transferencia de responsabilidad auditada entre camilleros.
- Importación de pacientes centralizada: protege pulseras de pacientes con traslado activo en **toda** vía de ingreso (CSV/JSON, Ingresos, adaptador hospitalario), no solo una.
- Exposición en la interfaz del conmutador de funciones que ya existían en el servidor pero no se podían usar: destinos múltiples ordenados, ida y vuelta, medio de transporte, accesorios estructurados.
- Corrección de resultados de búsqueda de pacientes desactualizados (condición de carrera) y reinicio de requerimientos automáticos al cambiar de paciente.
- Verificación de que las estadísticas de un traslado de ida y vuelta miden el tiempo total correctamente.
- Corrección de un bug real de respaldos (perdía datos nuevos en silencio si pedías dos respaldos dentro del mismo minuto), probado de punta a punta con una restauración real.
- Corrección del verificador de actualizaciones de la app (no detectaba las versiones nuevas).
- Revisión de seguridad: headers (CSP, X-Frame-Options, HSTS, nosniff) ya presentes; autenticación por token Bearer (no cookies, por lo que CSRF no aplica de la forma clásica); `npm audit` sin vulnerabilidades.
- Pull Request #1 abierto (`feature/camilleros-v2` → `main`), con ramas de respaldo creadas antes de tocar nada.

## Todavía pendiente

1. **Modularización de `www/app.js`** (separar en archivos: auth, sesiones, api, ws, sincronización, notificaciones, escáner, traslados, camilleros, conmutador, admin, mensajería, estadísticas, actualizaciones, componentes de UI, estado, utilidades). Es un cambio de organización interna, no una corrección de errores — se dejó para el final a propósito, porque tocar un archivo tan grande de una sola vez es el tipo de cambio que más fácil rompe algo que hoy funciona.
2. **Pulido fino de la pantalla de traslado activo** y de la experiencia del escáner (ítems de UI/UX, no funcionales).
3. **Modo demostración (`www/demo.js`)**: se decidió no replicar ahí la lógica de destinos múltiples/ida y vuelta/accesorios del servidor real, para no mantener la misma lógica en dos lugares. Las funciones nuevas ya están ocultas automáticamente en modo demo, así que no hay riesgo de que se rompa; si en algún momento se quiere ese modo más completo, es un trabajo aparte.
4. **Pruebas físicas en el teléfono**: cámara/QR, notificaciones push reales, instalación/actualización, uso sin conexión. Ver `CHECKLIST-PRUEBAS-FISICAS.md` — nadie las ejecutó todavía, hace falta un teléfono real.
5. **Integración hospitalaria real**: el adaptador sigue deshabilitado por defecto y solo se puede activar con autorización, documentación oficial y credenciales legítimas del sanatorio — eso no depende de mí, depende de que la institución lo autorice formalmente.
6. **Protecciones de rama para `main`** (reglas para exigir que el PR pase los tests antes de poder fusionarse): no se configuraron todavía.
7. **Fusión del Pull Request #1 a `main`**: sigue abierta, a la espera de que la revises y la apruebes vos. No se puede fusionar automáticamente por política del entorno — es una decisión tuya.

## Qué falta decidir (tuyo, no mío)
- Si aprobás y fusionás el PR #1.
- Si querés que siga con la modularización de `app.js` (es trabajo de varias horas, riesgo bajo si se hace con cuidado y tests, pero no aporta funcionalidad nueva — solo orden interno).
- Cuándo vas a poder hacer las pruebas físicas en el teléfono, y si encontrás algo raro ahí, avisame para corregirlo.
