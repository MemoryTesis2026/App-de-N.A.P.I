package cl.inacap.maipu.archivaia;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Evitar esperas de 10-20s por rutas IPv6 caídas en redes móviles y reutilizar TLS Keep-Alive
        System.setProperty("java.net.preferIPv4Stack", "true");
        System.setProperty("http.keepAlive", "true");
        System.setProperty("http.maxConnections", "10");

        // Registrar plugin HTTP de baja latencia antes de inicializar el Bridge
        registerPlugin(FastHttpPlugin.class);

        // Precalentar socket TLS y backend Render en t=0ms mientras inicia el WebView
        FastHttpPlugin.prewarmBackend();

        super.onCreate(savedInstanceState);
    }
}
