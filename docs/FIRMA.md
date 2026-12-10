# Firma del APK — guía exacta

Hay **dos firmas independientes**, cada una con su propio keystore:
- **Desarrollo** (`DEV_KEYSTORE_*`): para las compilaciones de la rama `feature/camilleros-v2` y de `main` mientras el proyecto siga en desarrollo. Permanente, para que una v2 pueda actualizarse sobre la siguiente.
- **Producción** (`KEYSTORE_*`): para cuando el sanatorio valide una versión para uso real. Tiene que ser otra clave, guardada aparte.

**Sin ninguna de las dos, el flujo ahora falla a propósito** (antes generaba una clave temporal de un solo uso, que nunca permite actualizar; eso quedó corregido).

## Pasos (los corrés vos, una sola vez, desde tu computadora con Java instalado)
1. Generá el keystore de desarrollo:
   ```bash
   keytool -genkeypair -v -keystore camilleros-dev.jks -storetype PKCS12 \
     -alias camilleros-dev -keyalg RSA -keysize 2048 -validity 36500 \
     -dname "CN=Camilleros Juncal (desarrollo), O=Sanatorio Juncal"
   ```
   Te va a pedir una contraseña: anotala, no se recupera si la perdés.
2. Convertilo a base64: `base64 -w0 camilleros-dev.jks > camilleros-dev.b64` (en Mac: `base64 -i camilleros-dev.jks -o camilleros-dev.b64`).
3. En GitHub: repositorio → **Settings → Secrets and variables → Actions → New repository secret**. Cargá cuatro secretos:
   - `DEV_KEYSTORE_B64`: el contenido del archivo `.b64` (pegalo entero).
   - `DEV_KEYSTORE_PASSWORD`: la contraseña del paso 1.
   - `DEV_KEY_ALIAS`: `camilleros-dev`.
   - `DEV_KEY_PASSWORD`: la misma contraseña (si generaste una distinta para la clave, esa).
4. Guardá el archivo `camilleros-dev.jks` y la contraseña en un lugar seguro, aparte del repositorio (por ejemplo un gestor de contraseñas). Si se pierde, no se puede recuperar: habría que generar otro y todos los celulares con la v2 instalada deberían desinstalarla antes de instalar la siguiente.
5. Repetí el mismo procedimiento con otro keystore (`KEYSTORE_B64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) el día que el sanatorio apruebe una versión de producción. No lo hagas antes: mientras no exista, el flujo publica automáticamente como versión de desarrollo.

## Qué cambia en las publicaciones
- Push a `feature/camilleros-v2` (o a `main` sin la firma de producción cargada): release `v2-N`, marcado **pre-release**, firmado con la clave de desarrollo.
- Push a `main` **con** la firma de producción cargada: release `v2-prod-N`, candidata, **no** marcado pre-release, pero la app sigue sin declararse lista para uso hospitalario real (eso lo decide el sanatorio, no el flujo de compilación).
- Cada release incluye un archivo `.sha256` con la huella del APK, para verificar que no se corrompió en la descarga.
