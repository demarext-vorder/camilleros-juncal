#!/usr/bin/env python3
"""Se ejecuta despues de `npx cap add android`: aplica permisos, servicio en segundo plano,
escaner de codigos, iconos y version al proyecto Android generado."""
import os, re, shutil, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
AND = os.path.join(ROOT, 'android')
MAN = os.path.join(AND, 'app/src/main/AndroidManifest.xml')
GRADLE = os.path.join(AND, 'app/build.gradle')
RES = os.path.join(AND, 'app/src/main/res')

# 1) Iconos y notificacion
for r, _, files in os.walk(RES):
    for f in files:
        if re.match(r'ic_launcher.*\.webp$', f):
            os.remove(os.path.join(r, f))
shutil.copytree(os.path.join(ROOT, 'resources/android/res'), RES, dirs_exist_ok=True)

# 2) Manifest
m = open(MAN, encoding='utf-8').read()
perms = [
    'android.permission.INTERNET', 'android.permission.CAMERA', 'android.permission.FLASHLIGHT',
    'android.permission.VIBRATE', 'android.permission.WAKE_LOCK', 'android.permission.POST_NOTIFICATIONS',
    'android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_DATA_SYNC', 'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
]
add = ''.join(f'    <uses-permission android:name="{p}" />\n' for p in perms if p not in m)
m = m.replace('<application', add + '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n\n    <application', 1) if '<uses-feature android:name="android.hardware.camera"' not in m else m.replace('<application', add + '    <application', 1)
HTTP_OK = os.environ.get('PERMITIR_HTTP') == '1'   # solo para pruebas en red local; producción exige HTTPS
if 'usesCleartextTraffic' not in m:
    m = m.replace('<application', '<application\n        android:usesCleartextTraffic="%s"' % ('true' if HTTP_OK else 'false'), 1)
    if 'xmlns:tools' not in m:
        m = m.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ', 1)
    # una libreria (cordova-android-plugins) fuerza cleartext=true: se lo anula explicitamente
    m = m.replace('android:usesCleartextTraffic=', 'tools:replace="android:usesCleartextTraffic"\n        android:usesCleartextTraffic=', 1)
inner = '''
        <meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="barcode_ui" />
        <receiver android:name="io.capawesome.capacitorjs.plugins.foregroundservice.NotificationActionBroadcastReceiver" />
        <service android:name="io.capawesome.capacitorjs.plugins.foregroundservice.AndroidForegroundService" android:foregroundServiceType="dataSync" />
'''
if 'AndroidForegroundService' not in m:
    m = m.replace('</application>', inner + '    </application>', 1)
# pantalla encendida / avisos sobre pantalla bloqueada
m = m.replace('<activity', '<activity\n            android:showWhenLocked="true"\n            android:turnScreenOn="true"', 1) if 'showWhenLocked' not in m else m
open(MAN, 'w', encoding='utf-8').write(m)

# 2b) Actualizador de APK dentro de la app (plugin propio + FileProvider)
JAVA = os.path.join(AND, 'app/src/main/java/ar/com/juncal/camilleros')
os.makedirs(JAVA, exist_ok=True)
shutil.copy(os.path.join(ROOT, 'scripts/android/ApkUpdaterPlugin.java'), JAVA)
shutil.copy(os.path.join(ROOT, 'scripts/android/UpdateFileProvider.java'), JAVA)
shutil.copy(os.path.join(ROOT, 'scripts/android/AlertaService.java'), JAVA)
shutil.copy(os.path.join(ROOT, 'scripts/android/AlertaPlugin.java'), JAVA)
shutil.copy(os.path.join(ROOT, 'scripts/android/Seguro.java'), JAVA)
shutil.copy(os.path.join(ROOT, 'scripts/android/SeguroPlugin.java'), JAVA)
os.makedirs(os.path.join(RES, 'xml'), exist_ok=True)
shutil.copy(os.path.join(ROOT, 'scripts/android/update_paths.xml'), os.path.join(RES, 'xml/update_paths.xml'))
main_java = os.path.join(JAVA, 'MainActivity.java')
open(main_java, 'w', encoding='utf-8').write("""package ar.com.juncal.camilleros;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        registerPlugin(AlertaPlugin.class);
        registerPlugin(SeguroPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onResume() {
        super.onResume();
        AlertaService.enFoco = true;
        AlertaService.silenciarSiHay();
    }

    @Override
    public void onPause() {
        AlertaService.enFoco = false;
        super.onPause();
    }
}
""")
m = open(MAN, encoding='utf-8').read()
if 'REQUEST_INSTALL_PACKAGES' not in m:
    m = m.replace('<application', '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application', 1)
for perm in ('USE_FULL_SCREEN_INTENT', 'FOREGROUND_SERVICE_SPECIAL_USE', 'WAKE_LOCK'):
    if perm not in m:
        m = m.replace('<application', f'    <uses-permission android:name="android.permission.{perm}" />\n\n    <application', 1)
if 'AlertaService' not in m:
    m = m.replace('</application>', """        <service android:name="ar.com.juncal.camilleros.AlertaService" android:exported="false" android:foregroundServiceType="specialUse">
            <property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" android:value="Conexion permanente con el conmutador para avisar traslados"/>
        </service>
    </application>""", 1)
if 'usesCleartextTraffic' not in m:
    m = m.replace('<application', '<application android:usesCleartextTraffic="%s"' % ('true' if HTTP_OK else 'false'), 1)
if 'updatefp' not in m:
    m = m.replace('</application>', """        <provider android:name="ar.com.juncal.camilleros.UpdateFileProvider" android:authorities="${applicationId}.updatefp" android:exported="false" android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/update_paths" />
        </provider>
    </application>""", 1)
open(MAN, 'w', encoding='utf-8').write(m)

# 3) Gradle: data binding (lo pide el plugin de escaneo) + version
g = open(GRADLE, encoding='utf-8').read()
if 'okhttp' not in g:
    g = re.sub(r'dependencies\s*\{', 'dependencies {\n    implementation "com.squareup.okhttp3:okhttp:4.12.0"', g, count=1)
if 'signingConfigs' not in g:
    # Firma: keystore y claves vienen del entorno (secretos de GitHub Actions); nada de claves dentro del repositorio.
    g = re.sub(r'android\s*\{', 'android {\n    signingConfigs {\n        release {\n            storeFile file(System.getenv("KEYSTORE_PATH"))\n            storePassword System.getenv("KEYSTORE_PASSWORD")\n            keyAlias System.getenv("KEY_ALIAS")\n            keyPassword System.getenv("KEY_PASSWORD")\n        }\n    }', g, count=1)
    g = re.sub(r'buildTypes\s*\{\s*release\s*\{', 'buildTypes {\n        release {\n            signingConfig signingConfigs.release', g, count=1)
if 'dataBinding' not in g:
    g = re.sub(r'android\s*\{', 'android {\n    buildFeatures {\n        dataBinding true\n    }', g, count=1)
code = os.environ.get('VERSION_CODE', '1'); name = os.environ.get('VERSION_NAME', '1.0.0')
g = re.sub(r'versionCode\s+\d+', f'versionCode {code}', g)
g = re.sub(r'versionName\s+"[^"]*"', f'versionName "{name}"', g)
open(GRADLE, 'w', encoding='utf-8').write(g)
# SDK minimo 23 (EncryptedSharedPreferences)
VARS = os.path.join(AND, 'variables.gradle')
if os.path.exists(VARS):
    v = open(VARS, encoding='utf-8').read()
    open(VARS, 'w', encoding='utf-8').write(re.sub(r'minSdkVersion\s*=\s*\d+', 'minSdkVersion = 23', v))
if 'security-crypto' not in g:
    g = re.sub(r'dependencies\s*\{', 'dependencies {\n    implementation "androidx.security:security-crypto:1.1.0-alpha06"', g, count=1)
    open(GRADLE, 'w', encoding='utf-8').write(g)
# config.js: la web del APK acepta http:// solo si la compilacion lo permitio
open(os.path.join(ROOT, 'www/config.js'), 'w', encoding='utf-8').write('window.CJ_HTTP = %s;\n' % ('true' if HTTP_OK else 'false'))

# 4) Push (FCM): SOLO si se aporta el google-services.json del proyecto Firebase PROPIO (secreto FIREBASE_GOOGLE_SERVICES_B64). Sin él no cambia nada.
import base64
GS = os.environ.get('FIREBASE_GOOGLE_SERVICES_B64', '').strip()
if GS:
    open(os.path.join(AND, 'app/google-services.json'), 'wb').write(base64.b64decode(GS))
    shutil.copy(os.path.join(ROOT, 'scripts/android/PushService.java'), JAVA)
    root_g = os.path.join(AND, 'build.gradle'); rg = open(root_g, encoding='utf-8').read()
    if 'google-services' not in rg:
        rg = re.sub(r'dependencies\s*\{', "dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'", rg, count=1); open(root_g, 'w', encoding='utf-8').write(rg)
    g = open(GRADLE, encoding='utf-8').read()
    if 'firebase-messaging' not in g:
        g = re.sub(r'dependencies\s*\{', 'dependencies {\n    implementation "com.google.firebase:firebase-messaging:24.0.0"', g, count=1)
        g += "\napply plugin: 'com.google.gms.google-services'\n"; open(GRADLE, 'w', encoding='utf-8').write(g)
    m = open(MAN, encoding='utf-8').read()
    if 'PushService' not in m:
        m = m.replace('</application>', '        <service android:name="ar.com.juncal.camilleros.PushService" android:exported="false"><intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter></service>\n    </application>', 1)
        open(MAN, 'w', encoding='utf-8').write(m)
    print('Push (FCM) habilitado en esta compilacion')
else:
    print('Push (FCM) NO configurado: el APK usa solo la conexion propia (servicio en primer plano)')
print('Proyecto Android preparado: version', name, code)
