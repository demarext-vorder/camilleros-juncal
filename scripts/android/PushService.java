package ar.com.juncal.camilleros;

import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/**
 * Solo se compila si el proyecto Firebase propio está configurado (ver docs/PUSH-FCM.md).
 * El mensaje es genérico (sin datos de pacientes): solo despierta el servicio, que se conecta al servidor y dispara la alarma.
 */
public class PushService extends FirebaseMessagingService {
    @Override public void onNewToken(String token) {
        try { Seguro.prefs(this).edit().putString("fcm_token", token).apply(); } catch (Exception e) { /* se reintenta en la próxima apertura */ }
    }
    @Override public void onMessageReceived(RemoteMessage m) {
        try { ContextCompat.startForegroundService(this, new Intent(this, AlertaService.class)); } catch (Exception e) { /* sin permiso para iniciar en segundo plano */ }
    }
}
