package ar.com.juncal.camilleros;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Seguro")
public class SeguroPlugin extends Plugin {
    @PluginMethod
    public void get(PluginCall call) {
        try {
            JSObject r = new JSObject();
            r.put("valor", Seguro.prefs(getContext()).getString("w_" + call.getString("clave", ""), null));
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void set(PluginCall call) {
        try {
            String k = call.getString("clave"), v = call.getString("valor");
            if (k == null || v == null) { call.reject("Faltan datos"); return; }
            Seguro.prefs(getContext()).edit().putString("w_" + k, v).apply();
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void borrar(PluginCall call) {
        try { Seguro.prefs(getContext()).edit().remove("w_" + call.getString("clave", "")).apply(); call.resolve(); }
        catch (Exception e) { call.reject(e.getMessage()); }
    }
}
