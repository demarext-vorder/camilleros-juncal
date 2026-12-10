# Qué pedirle a Sistemas para la integración real — Fase 2.2

Este documento es para llevarlo al departamento de Sistemas del Sanatorio Juncal (o a quien administre el sistema de Camilleros original). Sin esta información, **no se puede conectar la app a un servidor institucional real**, por más que se conozca una dirección de red: conocer dónde está un servidor no es lo mismo que saber cómo hablarle.

No se incluyen en este documento direcciones, IPs ni dominios concretos — eso se conversa directamente con Sistemas, por el canal oficial que corresponda, no por este archivo.

## 1. Dirección y entorno
- URL oficial de la API, confirmada por Sistemas (no una dirección encontrada por análisis externo de la APK).
- Si existe, un entorno de pruebas/homologación separado del de producción real del sanatorio.
- Puerto, y si hace falta estar dentro de alguna VLAN o red específica para alcanzarlo.
- Si el servidor usa un certificado HTTPS emitido por una autoridad certificadora propia del sanatorio (no pública), el procedimiento oficial para que un teléfono Android confíe en ese certificado.

## 2. Contrato de la API
- Lista completa de endpoints disponibles, con método HTTP de cada uno (GET/POST/PUT/DELETE).
- Esquema JSON exacto de cada petición y cada respuesta (incluyendo casos de error).
- Códigos de error propios del sistema (más allá de los códigos HTTP estándar) y qué significa cada uno.
- Paginación, límites de resultados, y cualquier límite de uso (rate limiting).

## 3. Autenticación y permisos
- Método de autenticación institucional (usuario/contraseña, token, certificado de cliente, SSO, etc.) — **nunca se va a reutilizar el PIN propio de esta app para autenticarse ahí**, ni al revés.
- Cómo se obtienen y renuevan las credenciales de la app (no de una persona) para hablar con ese sistema.
- Roles y permisos: qué puede leer y qué puede escribir una integración automatizada como esta.
- Política de expiración y revocación de credenciales.

## 4. Entidades y datos
Para cada una de estas entidades, qué campos expone el sistema real y cómo se llaman (el nombre puede no coincidir con el que usa esta app):
- Usuarios y camilleros.
- Pacientes (incluida la política de qué datos mínimos se pueden sincronizar, por privacidad).
- Traslados y sus estados posibles.
- Destinos y sitios.
- Medios de transporte.
- Accesorios y cuidados.
- Observaciones.
- Pausas.
- Mensajes.
- Registro de dispositivos (para notificaciones push, si corresponde).

## 5. Sincronización
- ¿La sincronización es por consulta periódica (polling) o el sistema institucional puede avisar cambios (webhook, cola de mensajes, etc.)?
- Qué pasa ante un conflicto (el mismo traslado modificado en los dos sistemas a la vez).
- Cómo se identifica un registro ya sincronizado anteriormente (id externo estable, o cambia con el tiempo).

## 6. Notificaciones
- Si el sistema institucional tiene su propio mecanismo de notificaciones push, o si hace falta usar Firebase Cloud Messaging de esta app.
- **No se va a reutilizar el proyecto Firebase de la aplicación original** sin autorización explícita y por escrito de quien lo administra.

## 7. Seguridad y tratamiento de datos
- Restricciones de acceso: qué red, qué certificados, qué horarios (si aplica).
- Política de retención y tratamiento de datos de pacientes en tránsito entre sistemas.
- A quién avisar y cómo, ante un incidente de seguridad relacionado con esta integración.

## Mientras tanto
Hasta tener esto por escrito y autorizado:
- El modo "Servidor institucional" de la app permite guardar una dirección y comprobar si responde (diagnóstico de conectividad), pero **no permite trabajar con pacientes reales a través de él**.
- El adaptador por entidades (`server/src/hospital-entidades.js`) solo puede usar datos simulados, para que el diseño y las pruebas avancen sin depender de ni arriesgar ningún sistema real.
- La importación de pacientes ya en uso (`server/src/hospital.js`) sigue funcionando exactamente igual que hasta ahora, deshabilitada por defecto y solo activable con `HOSPITAL_HABILITADO=1` + URL propia, documentada en `docs/INTEGRACION-HOSPITALARIA.md`.
