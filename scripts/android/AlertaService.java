package ar.com.juncal.camilleros;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.core.app.NotificationCompat;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.RequestBody;
import java.io.IOException;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONObject;

/** Mantiene la conexión con el servidor aunque el teléfono esté bloqueado y hace sonar una alarma cuando llega un traslado. */
public class AlertaService extends Service {
    static volatile boolean enFoco = false;
    static AlertaService instancia;
    static final String CH_SVC = "servicio_turno";
    static final String CH_AL = "alertas_traslado";
    static final int ID_SVC = 1001, ID_AL = 2001;
    static final String PREFS = "alerta";

    private final Handler h = new Handler(Looper.getMainLooper());
    private OkHttpClient cliente;
    private WebSocket ws;
    private boolean activo = false;
    private int espera = 2000;
    private MediaPlayer mp;
    private PowerManager.WakeLock wl;
    private final Set<String> vistos = new HashSet<>();
    private final Runnable parar = this::silenciar;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        instancia = this;
        SharedPreferences p;
        try { p = Seguro.prefs(this); } catch (Exception e) { stopSelf(); return START_NOT_STICKY; }
        if (intent != null && intent.getStringExtra("url") != null) {
            p.edit().putString("svc_url", intent.getStringExtra("url")).putString("svc_token", intent.getStringExtra("token")).apply();
        }
        crearCanales();
        Notification n = new NotificationCompat.Builder(this, CH_SVC)
            .setSmallIcon(R.drawable.ic_stat_camilleros)
            .setContentTitle("Camilleros Juncal · En turno")
            .setContentText("Esperando traslados del conmutador")
            .setOngoing(true).setSilent(true).setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(abrirApp()).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_SVC, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(ID_SVC, n);
        if (wl == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "camilleros:ws");
            wl.acquire();
        }
        boolean tieneDatos = p.getString("svc_url", null) != null && p.getString("svc_token", null) != null;
        if (!activo && tieneDatos) { activo = true; conectar(); }
        if (intent != null && intent.hasExtra("prueba_seg")) {
            final int seg = intent.getIntExtra("prueba_seg", 10);
            h.postDelayed(() -> {
                try { alertar(new JSONObject().put("paciente", "PRUEBA · Paciente de ejemplo").put("destino", "Resonancia").put("prioridad", "urgente")); } catch (Exception ignored) { }
            }, seg * 1000L);
            if (!tieneDatos) h.postDelayed(() -> { if (ws == null) stopSelf(); }, seg * 1000L + 90000L);
        }
        return START_STICKY;
    }

    private PendingIntent abrirApp() {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void crearCanales() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel s = new NotificationChannel(CH_SVC, "Turno activo", NotificationManager.IMPORTANCE_LOW);
        s.setShowBadge(false);
        nm.createNotificationChannel(s);
        NotificationChannel a = new NotificationChannel(CH_AL, "Traslados nuevos (alarma)", NotificationManager.IMPORTANCE_HIGH);
        a.setDescription("Aviso del conmutador con sonido de alarma");
        a.enableVibration(true);
        a.setVibrationPattern(new long[]{0, 600, 300, 600});
        a.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        a.setSound(null, null);
        a.setBypassDnd(true);
        nm.createNotificationChannel(a);
    }

    private void conectar() {
        if (!activo) return;
        final String url, token;
        try {
            SharedPreferences p = Seguro.prefs(this);
            url = p.getString("svc_url", null); token = p.getString("svc_token", null);
        } catch (Exception e) { stopSelf(); return; }
        if (url == null || token == null) { stopSelf(); return; }
        if (cliente == null) cliente = new OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build();
        final String base = url.replaceAll("/+$", "");
        // 1) ticket de un solo uso por HTTP(S) con el token en la cabecera; 2) el token nunca viaja en la URL del WebSocket
        Request rt = new Request.Builder().url(base + "/api/ws-ticket")
            .header("Authorization", "Bearer " + token)
            .post(RequestBody.create("{}".getBytes(), MediaType.parse("application/json"))).build();
        cliente.newCall(rt).enqueue(new Callback() {
            @Override public void onFailure(Call c, IOException e) { h.post(() -> reintentar(0)); }
            @Override public void onResponse(Call c, Response resp) {
                try (Response r = resp) {
                    if (r.code() == 401 || r.code() == 403) { h.post(() -> reintentar(401)); return; }
                    if (!r.isSuccessful() || r.body() == null) { h.post(() -> reintentar(0)); return; }
                    final String ticket = new JSONObject(r.body().string()).getString("ticket");
                    h.post(() -> abrirWs(base, ticket));
                } catch (Exception e) { h.post(() -> reintentar(0)); }
            }
        });
    }

    private void abrirWs(String base, final String ticket) {
        if (!activo) return;
        Request r = new Request.Builder().url(base.replaceFirst("^http", "ws") + "/ws").build();
        ws = cliente.newWebSocket(r, new WebSocketListener() {
            @Override public void onOpen(WebSocket w, Response resp) { w.send("{\"tipo\":\"auth\",\"ticket\":\"" + ticket + "\"}"); }
            @Override public void onMessage(WebSocket w, String text) { h.post(() -> { if (text.contains("\"listo\"")) espera = 2000; else mensaje(text); }); }
            @Override public void onClosed(WebSocket w, int code, String reason) { h.post(() -> reintentar(code)); }
            @Override public void onFailure(WebSocket w, Throwable t, Response resp) { h.post(() -> reintentar(resp != null ? resp.code() : 0)); }
        });
    }

    private void reintentar(int code) {
        if (!activo) return;
        if (code == 4001 || code == 4003 || code == 401) { stopSelf(); return; } // sesión vencida o revocada
        h.postDelayed(this::conectar, espera);
        espera = Math.min(espera * 2, 30000);
    }

    private void mensaje(String text) {
        try {
            JSONObject m = new JSONObject(text);
            String tipo = m.optString("tipo");
            JSONObject t = m.optJSONObject("traslado");
            if (t == null) return;
            if ("nueva".equals(tipo)) {
                String clave = t.optString("id") + "/" + t.optString("emitido_en") + (m.optBoolean("devuelta") ? "d" : "");
                if (!vistos.add(clave)) return;
                if (!enFoco) alertar(t);
            } else if ("actualizada".equals(tipo)) {
                if (!t.isNull("camillero_id") || m.optBoolean("cancelada")) silenciar();
            }
        } catch (Exception ignored) { }
    }

    private void alertar(JSONObject t) {
        boolean urgente = "urgente".equals(t.optString("prioridad"));
        String titulo = (urgente ? "URGENTE · " : "") + "Nuevo traslado";
        String cuerpo = t.optString("paciente") + " → " + t.optString("destino");
        PendingIntent pi = abrirApp();
        // Con el teléfono bloqueado solo se ve un aviso genérico; el detalle aparece al desbloquear.
        Notification publica = new NotificationCompat.Builder(this, CH_AL)
            .setSmallIcon(R.drawable.ic_stat_camilleros)
            .setContentTitle(urgente ? "Traslado URGENTE" : "Nuevo traslado")
            .setContentText("Desbloqueá el teléfono para ver los datos").build();
        Notification n = new NotificationCompat.Builder(this, CH_AL)
            .setSmallIcon(R.drawable.ic_stat_camilleros)
            .setContentTitle(titulo).setContentText(cuerpo)
            .setCategory(NotificationCompat.CATEGORY_ALARM).setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(publica)
            .setContentIntent(pi).setFullScreenIntent(pi, true).setAutoCancel(true)
            .setTimeoutAfter(120000).build();
        getSystemService(NotificationManager.class).notify(ID_AL, n);
        sonar();
    }

    private void sonar() {
        silenciarSonido();
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            mp.setDataSource(this, uri);
            mp.setLooping(true);
            mp.prepare();
            mp.start();
        } catch (Exception ignored) { }
        Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (v != null) {
            long[] pat = {0, 700, 400, 700, 400};
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pat, 0)); else v.vibrate(pat, 0);
        }
        h.removeCallbacks(parar);
        h.postDelayed(parar, 60000);
    }

    private void silenciarSonido() {
        if (mp != null) { try { mp.stop(); } catch (Exception ignored) { } mp.release(); mp = null; }
        Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (v != null) v.cancel();
    }

    /** Detiene sonido y vibración y quita la notificación del traslado. */
    void silenciar() {
        h.removeCallbacks(parar);
        silenciarSonido();
        getSystemService(NotificationManager.class).cancel(ID_AL);
    }

    static void silenciarSiHay() { if (instancia != null) instancia.h.post(instancia::silenciar); }

    @Override
    public void onDestroy() {
        activo = false;
        h.removeCallbacksAndMessages(null);
        silenciarSonido();
        if (ws != null) ws.cancel();
        if (wl != null && wl.isHeld()) wl.release();
        instancia = null;
        super.onDestroy();
    }
}
