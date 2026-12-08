package ru.imikea.pazl;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

import javax.net.ssl.HttpsURLConnection;

/** Фоновая загрузка APK с поддержкой старых Android и прогрессом. */
public class UpdateService extends Service {
    static final String ACTION_START = "ru.imikea.pazl.UPDATE_START";
    static final String EXTRA_URL = "url";
    static final String EXTRA_VERSION_CODE = "version_code";
    static final String EXTRA_VERSION_NAME = "version_name";
    static final String PREFS = "pazl_update";
    private static final String CHANNEL = "pazl_update";
    private static final int NOTIFICATION_ID = 41;

    private volatile boolean stopped = false;
    private Thread worker;
    private static volatile boolean running = false;

    public static boolean isRunning() { return running; }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel channel = new NotificationChannel(CHANNEL, "Обновления", NotificationManager.IMPORTANCE_LOW);
                channel.setDescription("Загрузка обновлений приложения");
                nm.createNotificationChannel(channel);
            }
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !ACTION_START.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        final String url = intent.getStringExtra(EXTRA_URL);
        final int versionCode = intent.getIntExtra(EXTRA_VERSION_CODE, 0);
        final String versionName = intent.getStringExtra(EXTRA_VERSION_NAME);
        if (url == null || !url.startsWith("https://")) {
            stopSelf();
            return START_NOT_STICKY;
        }

        prefs(this).edit()
            .putString("status", "downloading")
            .putInt("progress", 0)
            .putInt("version_code", versionCode)
            .putString("version_name", versionName == null ? "" : versionName)
            .remove("uri")
            .apply();

        running = true;
        startForeground(NOTIFICATION_ID, notification("Загрузка обновления", 0, true));
        stopped = false;
        worker = new Thread(new Runnable() {
            @Override public void run() { download(url, versionCode, versionName); }
        }, "pazl-update");
        worker.start();
        return START_NOT_STICKY;
    }

    private Notification notification(String text, int progress, boolean ongoing) {
        Intent open = new Intent(this, MainActivity.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pending = PendingIntent.getActivity(this, 0, open, flags);

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL);
        } else {
            builder = new Notification.Builder(this);
        }
        builder.setSmallIcon(R.drawable.ic_stat_update)
            .setContentTitle("Календарь-пазл")
            .setContentText(text)
            .setContentIntent(pending)
            .setOnlyAlertOnce(true)
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing);
        if (ongoing) builder.setProgress(100, Math.max(0, Math.min(100, progress)), progress <= 0);
        return builder.build();
    }

    private void publishProgress(int progress) {
        prefs(this).edit().putInt("progress", progress).apply();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, notification("Загрузка обновления · " + progress + "%", progress, true));
    }

    private void download(String url, int versionCode, String versionName) {
        File target = ApkProvider.fileFor(this);
        File temp = new File(target.getPath() + ".part");
        HttpURLConnection conn = null;
        try {
            if (target.exists()) target.delete();
            if (temp.exists()) temp.delete();
            conn = (HttpURLConnection) new URL(url).openConnection();
            if (conn instanceof HttpsURLConnection) {
                javax.net.ssl.SSLSocketFactory factory = Tls.socketFactory(this);
                if (factory != null) ((HttpsURLConnection) conn).setSSLSocketFactory(factory);
            }
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive");
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) throw new IllegalStateException("HTTP " + status);
            long total = conn.getContentLength();
            InputStream in = conn.getInputStream();
            FileOutputStream out = new FileOutputStream(temp);
            byte[] buffer = new byte[16384];
            long done = 0;
            int read;
            int lastPct = -1;
            while ((read = in.read(buffer)) != -1) {
                if (stopped) throw new IllegalStateException("stopped");
                out.write(buffer, 0, read);
                done += read;
                if (total > 0) {
                    int pct = (int) Math.min(100, done * 100 / total);
                    if (pct != lastPct && (pct % 2 == 0 || pct >= 99)) {
                        lastPct = pct;
                        publishProgress(pct);
                    }
                }
            }
            out.flush();
            out.close();
            in.close();
            if (target.exists()) target.delete();
            if (!temp.renameTo(target)) throw new IllegalStateException("rename failed");
            prefs(this).edit()
                .putString("status", "ready")
                .putInt("progress", 100)
                .putString("uri", ApkProvider.uriFor(this).toString())
                .putInt("version_code", versionCode)
                .putString("version_name", versionName == null ? "" : versionName)
                .apply();
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, notification("Обновление загружено. Нажмите, чтобы установить", 100, false));
            stopForeground(false);
        } catch (Throwable t) {
            Log.e("Pazl", "update download failed", t);
            if (temp.exists()) temp.delete();
            prefs(this).edit().putString("status", "failed").putString("error", String.valueOf(t.getMessage())).apply();
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, notification("Не удалось скачать обновление", 0, false));
            stopForeground(false);
        } finally {
            if (conn != null) conn.disconnect();
            stopSelf();
        }
    }

    @Override public void onDestroy() {
        stopped = true;
        running = false;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
