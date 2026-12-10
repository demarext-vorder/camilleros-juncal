# Changelog — 2.0 (rama `feature/camilleros-v2`, sin fusionar en `main`)
- **Fase 1–3:** auditoría de la v1, plan, modelo de datos ampliado (migraciones 001–003), seguridad: sesiones con hash, ticket WS, CSP, auditoría encadenada, límites de intentos.
- **Fase 4:** máquina de estados de 16 fases + circuito configurable (medio, origen, paciente, accesorios, recepción), pausas/demoras, reasignación, cancelación con confirmación.
- **Fase 5:** conmutador con tablero, alertas de demora y gestión; tema claro/oscuro/automático.
- **Fase 6:** mensajes rápidos y estadísticas con exportación CSV/PDF.
- **Fase 7:** interfaz renovada, escaneo con linterna.
- **Fase 8:** push FCM preparado (desactivado), reconexión con backoff, cola offline solo de mensajes.
- **Fase 9:** adaptador hospitalario deshabilitado por defecto + simulador.
- **Fase 10:** pruebas integrales (51), e2e de interfaz, documentación completa. Corrección: reasignar "sin asignar" a algo ya sin asignar ya no da error 409.
- La v1 permanece en `main`, sin cambios.
