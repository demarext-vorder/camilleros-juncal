# Informe de pruebas — Camilleros Juncal 2.0

Fecha: 2026-12-09 · Rama `feature/camilleros-v2`.
Criterio: solo se marca **Ejecutada** lo que se corrió y pasó. Lo demás figura como **NO ejecutada**.

## Resultados ejecutados
- Suite del servidor (`cd server && node --test test/*.test.js`): **51 pruebas, 51 correctas, 0 fallas** (corre también en el CI antes de compilar el APK).
- Interfaz en navegador real (Chromium/Playwright, `tests/e2e/ui_e2e.py`, a mano): **9/9 verificaciones correctas**. Anteriormente se verificó a mano en navegador: circuito, tema claro/oscuro, tablero del conmutador, mensajería, descarga de PDF.
- Migración 001→006 y vuelta atrás a 3 y de nuevo a 6: ejecutada (`produccion.test.js`).

## Matriz de pruebas obligatorias
| Prueba requerida | Estado | Dónde |
|---|---|---|
| Inicio y cierre de sesión | Ejecutada | `integral`, `seguridad` |
| Turno activado/desactivado | Ejecutada | `integral`, `circuito` |
| Recepción de alertas | Ejecutada (WS + navegador) | `seguridad`, `ui_e2e` |
| Aceptación simultánea | Ejecutada | `seguridad` |
| Paciente correcto / incorrecto | Ejecutada | `circuito`, `seguridad`, `integral` |
| Destino correcto / incorrecto | Ejecutada | `integral`, `modelo` |
| Verificación de equipamiento | Ejecutada | `circuito`, `modelo` |
| Traslado simple, múltiple, ida y vuelta | Ejecutada | `circuito`, `modelo` |
| Pausas y reanudaciones | Ejecutada | `circuito`, `estados`, `modelo` |
| Cancelación antes y después del retiro | Ejecutada | `seguridad`, `circuito` |
| Pérdida de conexión y reconexión | Ejecutada (servidor reiniciado, navegador real) | `integral`, `ui_e2e` |
| Reinicio de la app / recuperación de traslado activo | Ejecutada a nivel servidor (sesión y traslado se recuperan); reinicio real de la app Android **NO ejecutada** | `integral` |
| Notificaciones duplicadas | Ejecutada (navegador) | `ui_e2e` |
| Revocación de sesión | Ejecutada | `seguridad` |
| Restricciones por rol | Ejecutada | `seguridad`, `modelo` |
| Migración de base de datos | Ejecutada | `produccion` |
| Modo demo completo | Ejecutada (navegador) | `ui_e2e` |
| Compilación del APK en CI | Ver estado del último commit en GitHub Actions | workflow |
| **Instalación y uso del APK en un celular** | **NO ejecutada** | — |

## No ejecutado / no verificable desde este entorno
- Linterna y cámara/QR de origen, medio y accesorios en un Android real.
- Push FCM en dispositivo real (solo contra un FCM simulado).
- Actualización dentro de la app, EncryptedSharedPreferences, notificación en pantalla bloqueada.
- Descarga/compartir CSV y PDF dentro del WebView de Android.
- TLS real con dominio, restauración sobre un servidor de producción, carga con muchos usuarios.
- Integración con el sistema hospitalario real (prohibida sin autorización; solo simulador).
