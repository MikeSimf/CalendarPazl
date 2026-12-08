package ru.imikea.pazl;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Vibrator;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.ValueCallback;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.UUID;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

public class MainActivity extends Activity {
    private static final String TAG = "Pazl";
    private static final String APP_ORIGIN = "https://appassets.local";
    private static final String LOG_URL = "https://pazl.imikea.ru/api/clientlog";
    private static final String UPDATE_FILE = "pazl-update.apk";
    private static final String APK_MIME = "application/vnd.android.package-archive";

    private WebView web;
    private long lastBackPress = 0L;
    private Handler updateHandler;
    private Runnable updatePoll;
    private long updateDownloadId = 0L;
    private int updateVersionCode = 0;
    private String updateVersionName = "";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            setup();
        } catch (Throwable t) {
            fatal(t);
        }
    }

    private void setup() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setBackgroundDrawableResource(R.color.ink);
        hideSystemBars();
        sendPendingCrash();

        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(15, 20, 32));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLongClickable(false);
        web.setHapticFeedbackEnabled(false);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            s.setSafeBrowsingEnabled(false);
        }

        web.addJavascriptInterface(new Bridge(), "PazlNative");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.d(TAG, m.message() + " @" + m.lineNumber());
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("appassets.local".equals(u.getHost())) return assetResponse(u.getPath());
                return null;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Log.d(TAG, "PAGE FINISHED " + url);
                view.evaluateJavascript(
                    "(function(){try{var a=document.getElementById(\"app\");return JSON.stringify({txt:(document.body.innerText||\"\").slice(0,200),n:document.querySelectorAll(\"*\").length,ah:a?getComputedStyle(a).height:null,aw:a?getComputedStyle(a).width:null,w:innerWidth,h:innerHeight,err:window.__lastError||null});}catch(e){return \"ERR \"+e;}})()",
                    new ValueCallback<String>() {
                        @Override public void onReceiveValue(String value) { Log.d(TAG, "DOM " + value); }
                    });
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && "appassets.local".equals(request.getUrl().getHost())) {
                    view.loadUrl("file:///android_asset/www/index.html?native=1");
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("appassets.local".equals(u.getHost())) return false;
                if ("file".equals(u.getScheme())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {}
                return true;
            }
        });

        setContentView(web);
        web.clearCache(true);
        web.loadUrl("file:///android_asset/www/index.html?native=1&v=" + BuildConfig.VERSION_CODE);
        resumeUpdatePolling();
    }

    private void hideSystemBars() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    private WebResourceResponse assetResponse(String path) {
        if (path == null || path.length() == 0 || "/".equals(path)) path = "/index.html";
        String assetPath = "www" + path;
        try {
            InputStream is = getAssets().open(assetPath);
            String mime = URLConnection.guessContentTypeFromName(assetPath);
            if (mime == null) {
                if (assetPath.endsWith(".woff2")) mime = "font/woff2";
                else if (assetPath.endsWith(".js")) mime = "application/javascript";
                else if (assetPath.endsWith(".css")) mime = "text/css";
                else if (assetPath.endsWith(".svg")) mime = "image/svg+xml";
                else mime = "application/octet-stream";
            }
            return new WebResourceResponse(mime, "UTF-8", is);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @Override
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBackPress < 2200) {
            super.onBackPressed();
        } else {
            lastBackPress = now;
            Toast.makeText(this, "Нажмите «назад» ещё раз, чтобы выйти", Toast.LENGTH_SHORT).show();
        }
    }

    private void vibrate(int ms) {
        try {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) v.vibrate(ms);
        } catch (Exception ignored) {}
    }

    private String deviceId() {
        SharedPreferences p = getSharedPreferences("pazl", MODE_PRIVATE);
        String id = p.getString("device_id", null);
        if (id != null && id.length() >= 8) return id;
        try {
            String androidId = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
            if (androidId != null && androidId.length() >= 8) {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] digest = md.digest(("pazl:" + androidId).getBytes(StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder("a");
                for (byte b : digest) sb.append(String.format("%02x", b));
                id = sb.toString();
            }
        } catch (Exception ignored) {}
        if (id == null || id.length() < 8) id = UUID.randomUUID().toString();
        p.edit().putString("device_id", id).apply();
        return id;
    }

    private void sendPendingCrash() {
        final File file = new File(getFilesDir(), "crash.txt");
        if (!file.exists()) return;
        try {
            byte[] data = new byte[(int) Math.min(file.length(), 64000)];
            FileInputStream in = new FileInputStream(file);
            int read = in.read(data);
            in.close();
            file.delete();
            if (read > 0) sendLog("crash", "Предыдущий запуск завершился с ошибкой", new String(data, 0, read, StandardCharsets.UTF_8));
        } catch (Throwable ignored) {}
    }

    private void writeCrash(Throwable t) {
        try {
            StringWriter sw = new StringWriter();
            t.printStackTrace(new PrintWriter(sw));
            File f = new File(getFilesDir(), "crash.txt");
            FileOutputStream out = new FileOutputStream(f, true);
            out.write(("---\n" + sw.toString() + "\n").getBytes(StandardCharsets.UTF_8));
            out.close();
        } catch (Throwable ignored) {}
    }

    private void fatal(Throwable t) {
        writeCrash(t);
        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        String trace = sw.toString();
        try {
            TextView tv = new TextView(this);
            tv.setText("Ошибка запуска приложения\n\n" + trace + "\nПодробности отправлены на сервер.");
            tv.setTextSize(11);
            tv.setTextColor(Color.WHITE);
            tv.setBackgroundColor(Color.BLACK);
            tv.setPadding(28, 28, 28, 28);
            setContentView(tv);
        } catch (Throwable ignored) {}
        sendLog("fatal", String.valueOf(t.getMessage()), trace);
    }

    private void sendLog(String kind, String message, String stack) {
        final String safeKind = kind == null ? "app" : kind;
        final String safeMessage = message == null ? "" : (message.length() > 2000 ? message.substring(0, 2000) : message);
        final String safeStack = stack == null ? "" : (stack.length() > 12000 ? stack.substring(0, 12000) : stack);
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    JSONObject body = new JSONObject();
                    body.put("device_id", deviceId());
                    body.put("version", BuildConfig.VERSION_NAME);
                    body.put("version_code", BuildConfig.VERSION_CODE);
                    body.put("platform", "android");
                    body.put("kind", safeKind);
                    body.put("message", safeMessage);
                    body.put("stack", safeStack);
                    byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                    conn = (HttpURLConnection) new URL(LOG_URL).openConnection();
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    conn.setRequestMethod("POST");
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    conn.getOutputStream().write(bytes);
                    conn.getResponseCode();
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }, "pazl-log").start();
    }

    private void openExternal(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {}
    }


    /* ---------------- API-мост ---------------- */
    private String readAll(InputStream input) throws IOException {
        if (input == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) out.write(buffer, 0, read);
        input.close();
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private void apiRequest(final String method, final String path, final String body,
                            final String token, final String callbackId) {
        new Thread(new Runnable() {
            @Override public void run() {
                int status = 0;
                String text = "";
                HttpURLConnection conn = null;
                try {
                    if (path == null || !path.startsWith("/")) throw new IOException("bad path");
                    String verb = method == null ? "GET" : method.toUpperCase();
                    if (!"GET".equals(verb) && !"POST".equals(verb)) throw new IOException("bad method");
                    URL url = new URL("https://pazl.imikea.ru/api" + path);
                    conn = (HttpURLConnection) url.openConnection();
                    if (conn instanceof javax.net.ssl.HttpsURLConnection) {
                        javax.net.ssl.SSLSocketFactory tls = Tls.socketFactory(MainActivity.this);
                        if (tls != null) ((javax.net.ssl.HttpsURLConnection) conn).setSSLSocketFactory(tls);
                    }
                    conn.setRequestMethod(verb);
                    conn.setConnectTimeout(9000);
                    conn.setReadTimeout(15000);
                    conn.setRequestProperty("Accept", "application/json");
                    if (token != null && token.length() > 0) {
                        conn.setRequestProperty("Authorization", "Bearer " + token);
                    }
                    if (body != null && body.length() > 0) {
                        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                        conn.setDoOutput(true);
                        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        conn.setFixedLengthStreamingMode(bytes.length);
                        conn.getOutputStream().write(bytes);
                    }
                    status = conn.getResponseCode();
                    Log.d(TAG, "api " + path + " -> " + status);
                    InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    text = readAll(stream);
                } catch (Throwable t) {
                    status = 0;
                    text = "";
                    Log.e(TAG, "api " + path + " failed", t);
                } finally {
                    if (conn != null) conn.disconnect();
                }
                final int code = status;
                final String response = text;
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        if (web != null) {
                            web.evaluateJavascript(
                                "window.PazlApi&&PazlApi.onResult(" + JSONObject.quote(callbackId) + "," +
                                code + "," + JSONObject.quote(response) + ")", null);
                        }
                    }
                });
            }
        }, "pazl-api").start();
    }

    /* ---------------- обновление APK ---------------- */
    private void jsUpdate(String code) {
        final String script = code;
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (web != null) web.evaluateJavascript("window.PazlUpdate&&" + script, null);
            }
        });
    }

    private SharedPreferences updatePrefs() {
        return getSharedPreferences(UpdateService.PREFS, MODE_PRIVATE);
    }

    private void startUpdateDownload(final String url, final int versionCode, final String versionName) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    if (url == null || !url.startsWith("https://")) {
                        jsUpdate("PazlUpdate.onError('Некорректная ссылка обновления')");
                        return;
                    }
                    updatePrefs().edit()
                        .putString("status", "downloading")
                        .putInt("progress", 0)
                        .putInt("version_code", versionCode)
                        .putString("version_name", versionName == null ? "" : versionName)
                        .putString("url", url)
                        .remove("uri").remove("error").apply();
                    Intent service = new Intent(MainActivity.this, UpdateService.class);
                    service.setAction(UpdateService.ACTION_START);
                    service.putExtra(UpdateService.EXTRA_URL, url);
                    service.putExtra(UpdateService.EXTRA_VERSION_CODE, versionCode);
                    service.putExtra(UpdateService.EXTRA_VERSION_NAME, versionName);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
                    else startService(service);
                    startUpdatePolling();
                } catch (Throwable t) {
                    jsUpdate("PazlUpdate.onError(" + JSONObject.quote(String.valueOf(t.getMessage())) + ")");
                }
            }
        });
    }

    private String updateStateJson() {
        JSONObject out = new JSONObject();
        try {
            SharedPreferences p = updatePrefs();
            String status = p.getString("status", "idle");
            int progress = p.getInt("progress", 0);
            int versionCode = p.getInt("version_code", 0);
            String versionName = p.getString("version_name", "");
            if ("ready".equals(status)) {
                File apk = ApkProvider.fileFor(this);
                if (!apk.exists() || apk.length() == 0) {
                    status = "idle";
                } else {
                    out.put("uri", ApkProvider.uriFor(this).toString());
                    out.put("size", apk.length());
                }
            }
            if ("downloading".equals(status) && progress < 0) progress = 0;
            out.put("status", status);
            out.put("progress", progress);
            out.put("versionCode", versionCode);
            out.put("version", versionName);
            if ("failed".equals(status)) out.put("message", p.getString("error", ""));
        } catch (Throwable t) {
            try { out.put("status", "failed"); } catch (Throwable ignored) {}
        }
        return out.toString();
    }

    private void startUpdatePolling() {
        stopUpdatePolling();
        updateHandler = new Handler(Looper.getMainLooper());
        updatePoll = new Runnable() {
            @Override public void run() {
                try {
                    JSONObject st = new JSONObject(updateStateJson());
                    String status = st.optString("status");
                    if ("downloading".equals(status)) {
                        jsUpdate("PazlUpdate.onProgress(" + st.optInt("progress", 0) + ")");
                        updateHandler.postDelayed(this, 500);
                    } else if ("ready".equals(status)) {
                        String uri = st.optString("uri", "");
                        updatePrefs().edit().putString("uri", uri).apply();
                        jsUpdate("PazlUpdate.onReady(" + JSONObject.quote(uri) + ")");
                    } else if ("failed".equals(status)) {
                        jsUpdate("PazlUpdate.onError('Не удалось скачать обновление')");
                    }
                } catch (Throwable ignored) {}
            }
        };
        updateHandler.post(updatePoll);
    }

    private void stopUpdatePolling() {
        if (updateHandler != null && updatePoll != null) updateHandler.removeCallbacks(updatePoll);
        updateHandler = null;
        updatePoll = null;
    }

    private void resumeUpdatePolling() {
        try {
            SharedPreferences p = updatePrefs();
            updateVersionCode = p.getInt("version_code", 0);
            updateVersionName = p.getString("version_name", "");
            if ("downloading".equals(p.getString("status", "idle"))) {
                String url = p.getString("url", "");
                if (!UpdateService.isRunning() && url.startsWith("https://")) {
                    startUpdateDownload(url, updateVersionCode, updateVersionName);
                } else {
                    startUpdatePolling();
                }
            }
        } catch (Throwable ignored) {}
    }

    private void clearUpdate() {
        try { stopService(new Intent(this, UpdateService.class)); } catch (Throwable ignored) {}
        updateVersionCode = 0;
        updateVersionName = "";
        stopUpdatePolling();
        try {
            File apk = ApkProvider.fileFor(this);
            if (apk.exists()) apk.delete();
            File tmp = new File(apk.getPath() + ".part");
            if (tmp.exists()) tmp.delete();
        } catch (Throwable ignored) {}
        updatePrefs().edit().clear().apply();
    }

    private void installDownloaded(final String uriString) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                installDownloadedOnUi(uriString);
            }
        });
    }

    private void installDownloadedOnUi(String uriString) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(this, "Разрешите установку приложений из этого источника", Toast.LENGTH_LONG).show();
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                startActivity(settings);
            } catch (Throwable ignored) {}
            return;
        }
        try {
            File apk = ApkProvider.fileFor(this);
            if (!apk.exists()) {
                Toast.makeText(this, "Файл обновления не найден", Toast.LENGTH_SHORT).show();
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) apk.setReadable(true, false);
            Uri apkUri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                ? ApkProvider.uriFor(this)
                : Uri.fromFile(apk);
            intent.setDataAndType(apkUri, APK_MIME);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Throwable t) {
            Toast.makeText(this, "Не удалось открыть установщик: " + t.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    public class Bridge {
        @JavascriptInterface
        public String deviceId() { return MainActivity.this.deviceId(); }

        @JavascriptInterface
        public String platform() { return "android"; }

        @JavascriptInterface
        public String version() { return BuildConfig.VERSION_NAME; }

        @JavascriptInterface
        public int versionCode() { return BuildConfig.VERSION_CODE; }

        @JavascriptInterface
        public int sdk() { return Build.VERSION.SDK_INT; }

        @JavascriptInterface
        public void haptic(String kind) {
            if ("heavy".equals(kind)) vibrate(22);
            else if ("win".equals(kind)) vibrate(90);
            else if ("error".equals(kind)) vibrate(35);
            else vibrate(10);
        }

        @JavascriptInterface
        public void logError(String message, String stack) {
            sendLog("js", message, stack);
        }

        @JavascriptInterface
        public void openExternal(String url) { MainActivity.this.openExternal(url); }

        @JavascriptInterface
        public void apiRequest(String method, String path, String body, String token, String callbackId) {
            MainActivity.this.apiRequest(method, path, body, token, callbackId);
        }

        @JavascriptInterface
        public String updateState() { return updateStateJson(); }

        @JavascriptInterface
        public void startUpdate(String url, int versionCode, String versionName) { startUpdateDownload(url, versionCode, versionName); }

        @JavascriptInterface
        public void installUpdate(String uri) { installDownloaded(uri); }

        @JavascriptInterface
        public void clearUpdate() { MainActivity.this.clearUpdate(); }

        @JavascriptInterface
        public void setKeepScreenOn(boolean on) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
    }
}
