package cl.inacap.maipu.archivaia;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

/**
 * Plugin HTTP nativo ligero con reutilización real de conexiones TLS Keep-Alive.
 * Evita los cuellos de botella de CapacitorHttp:
 *  - No bloquea WebViewClient.shouldInterceptRequest
 *  - No llama a connection.disconnect() (conserva el socket TLS caliente en el pool OkHttp de Android)
 *  - Evita el preflight CORS OPTIONS y los timeouts IPv6
 *  - Devuelve el cuerpo como texto crudo para parsear JSON una sola vez en JS
 */
@CapacitorPlugin(name = "FastHttp")
public class FastHttpPlugin extends Plugin {

    private static final ExecutorService EXECUTOR = Executors.newCachedThreadPool();
    private static final String DEFAULT_WARMUP_URL = "https://n-a-p-i.onrender.com/api/health";

    /**
     * Precalienta DNS + TCP + TLS en segundo plano apenas arranca MainActivity,
     * dejando el socket vivo en el pool de conexiones de Android antes de que cargue React.
     */
    public static void prewarmBackend() {
        EXECUTOR.submit(() -> {
            try {
                executeRaw("GET", DEFAULT_WARMUP_URL, null, null, 6000, 12000);
            } catch (Exception ignored) {
                // Ignorar silenciosamente si el dispositivo aún no tiene red al abrir
            }
        });
    }

    @PluginMethod
    public void request(final PluginCall call) {
        final String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.reject("URL requerida");
            return;
        }

        final String method = call.getString("method", "GET").toUpperCase();
        final JSObject headers = call.getObject("headers", new JSObject());
        final String body = call.getString("body", null);
        final int connectTimeout = call.getInt("connectTimeout", 7000);
        final int readTimeout = call.getInt("readTimeout", 20000);

        EXECUTOR.submit(() -> {
            try {
                JSObject result = executeRaw(method, url, headers, body, connectTimeout, readTimeout);
                call.resolve(result);
            } catch (Exception firstErr) {
                // Un reintento rápido ante socket cerrado o microcorte móvil
                try {
                    JSObject retryResult = executeRaw(method, url, headers, body, connectTimeout, readTimeout);
                    call.resolve(retryResult);
                } catch (Exception retryErr) {
                    call.reject(
                        retryErr.getLocalizedMessage() != null ? retryErr.getLocalizedMessage() : "Error de red",
                        retryErr.getClass().getSimpleName(),
                        retryErr
                    );
                }
            }
        });
    }

    private static JSObject executeRaw(
        String method,
        String urlString,
        JSObject headers,
        String body,
        int connectTimeout,
        int readTimeout
    ) throws IOException {
        URL url = new URL(urlString);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(connectTimeout);
        conn.setReadTimeout(readTimeout);
        conn.setInstanceFollowRedirects(true);
        conn.setUseCaches(false);
        conn.setRequestMethod(method);
        conn.setRequestProperty("Connection", "keep-alive");
        conn.setRequestProperty("Accept-Encoding", "gzip");
        conn.setRequestProperty("Accept", "application/json, text/plain, */*");

        if (headers != null) {
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                String val = headers.getString(key);
                if (key != null && val != null) {
                    conn.setRequestProperty(key, val);
                }
            }
        }

        if (body != null && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
            byte[] payload = body.getBytes(StandardCharsets.UTF_8);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(payload.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
        }

        int status = conn.getResponseCode();
        InputStream rawStream = null;
        try {
            rawStream = (status >= 400) ? conn.getErrorStream() : conn.getInputStream();
        } catch (IOException ignored) {
            rawStream = conn.getErrorStream();
        }

        String responseText = "";
        if (rawStream != null) {
            String encoding = conn.getContentEncoding();
            try (InputStream decodedStream =
                    (encoding != null && encoding.toLowerCase().contains("gzip"))
                        ? new GZIPInputStream(rawStream)
                        : rawStream) {
                responseText = readUtf8(decodedStream);
            }
        }

        // IMPORTANTE: NO llamar conn.disconnect() para que el pool interno OkHttp de Android
        // reutilice el socket TLS Keep-Alive en la petición de login e inmediatas siguientes.
        JSObject res = new JSObject();
        res.put("status", status);
        res.put("ok", status >= 200 && status < 300);
        res.put("data", responseText);
        res.put("url", conn.getURL().toString());
        return res;
    }

    private static String readUtf8(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(4096);
        byte[] chunk = new byte[4096];
        int n;
        while ((n = in.read(chunk)) != -1) {
            buffer.write(chunk, 0, n);
        }
        return buffer.toString("UTF-8");
    }
}
