package ar.com.juncal.camilleros;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Alerta")
public class AlertaPlugin extends Plugin {
    @PluginMethod
    public void iniciar(PluginCall call) {
        String url = call.getString("url"), token = call.getString("token");
        if (url == null || token == null) { call.reject("Faltan datos de conexión"); return; }
        Context c = getContext();
        Intent i = new Intent(c, AlertaService.class).putExtra("url", url).putExtra("token", token);
        try { ContextCompat.startForegroundService(c, i); call.resolve(); }
        catch (Exception e) { call.reject(e.getMessage() == null ? "No se pudo iniciar el servicio" : e.getMessage()); }
    }

    /** Prueba: hace sonar la alarma nativa dentro de N segundos (sin servidor). */
    @PluginMethod
    public void probar(PluginCall call) {
        Context c = getContext();
        int seg = call.getInt("segundos", 10);
        Intent i = new Intent(c, AlertaService.class).putExtra("prueba_seg", seg);
        try { ContextCompat.startForegroundService(c, i); call.resolve(); }
        catch (Exception e) { call.reject(e.getMessage() == null ? "No se pudo iniciar la prueba" : e.getMessage()); }
    }

    @PluginMethod
    public void detener(PluginCall call) {
        Context c = getContext();
        try { Seguro.prefs(c).edit().remove("svc_url").remove("svc_token").apply(); } catch (Exception ignored) { }
        c.stopService(new Intent(c, AlertaService.class));
        call.resolve();
    }

    /** Token de FCM guardado por PushService (null si Firebase no está configurado en esta compilación). */
    @PluginMethod
    public void tokenPush(PluginCall call) {
        com.getcapacitor.JSObject r = new com.getcapacitor.JSObject();
        try { r.put("token", Seguro.prefs(getContext()).getString("fcm_token", null)); } catch (Exception e) { r.put("token", (String) null); }
        call.resolve(r);
    }

    @PluginMethod
    public void silenciar(PluginCall call) { AlertaService.silenciarSiHay(); call.resolve(); }
}
