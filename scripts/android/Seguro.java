package ar.com.juncal.camilleros;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

/** Almacenamiento cifrado (clave en Android Keystore) para la sesión. Nunca cae a texto plano. */
final class Seguro {
    private Seguro() {}
    static SharedPreferences prefs(Context c) {
        try {
            MasterKey mk = new MasterKey.Builder(c.getApplicationContext()).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build();
            return EncryptedSharedPreferences.create(c.getApplicationContext(), "cj_seguro", mk,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV, EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM);
        } catch (Exception e) {
            throw new IllegalStateException("Almacenamiento seguro no disponible: " + e.getMessage(), e);
        }
    }
}
