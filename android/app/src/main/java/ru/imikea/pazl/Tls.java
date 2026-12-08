package ru.imikea.pazl;

import android.content.Context;
import android.util.Log;

import java.io.InputStream;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/** Системные корни + ISRG Root X1: Android 6 не доверяет Let's Encrypt. */
public final class Tls {
    private static SSLSocketFactory factory;

    private Tls() {}

    public static synchronized SSLSocketFactory socketFactory(Context context) {
        if (factory != null) return factory;
        try {
            TrustManagerFactory systemFactory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            systemFactory.init((KeyStore) null);
            final X509TrustManager systemManager = (X509TrustManager) systemFactory.getTrustManagers()[0];

            KeyStore store = KeyStore.getInstance("BKS");
            store.load(null, null);
            CertificateFactory cf = CertificateFactory.getInstance("X.509");
            InputStream in = context.getAssets().open("isrgrootx1.pem");
            X509Certificate root = (X509Certificate) cf.generateCertificate(in);
            in.close();
            store.setCertificateEntry("isrg-root-x1", root);

            TrustManagerFactory extraFactory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            extraFactory.init(store);
            final X509TrustManager extraManager = (X509TrustManager) extraFactory.getTrustManagers()[0];

            X509TrustManager composite = new X509TrustManager() {
                @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                    systemManager.checkClientTrusted(chain, authType);
                }
                @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                    try {
                        systemManager.checkServerTrusted(chain, authType);
                    } catch (CertificateException first) {
                        extraManager.checkServerTrusted(chain, authType);
                    }
                }
                @Override public X509Certificate[] getAcceptedIssuers() {
                    X509Certificate[] a = systemManager.getAcceptedIssuers();
                    X509Certificate[] b = extraManager.getAcceptedIssuers();
                    X509Certificate[] all = new X509Certificate[a.length + b.length];
                    System.arraycopy(a, 0, all, 0, a.length);
                    System.arraycopy(b, 0, all, a.length, b.length);
                    return all;
                }
            };

            SSLContext ssl = SSLContext.getInstance("TLS");
            ssl.init(null, new TrustManager[]{composite}, new SecureRandom());
            factory = ssl.getSocketFactory();
        } catch (Throwable t) {
            Log.e("Pazl", "tls init failed", t);
        }
        return factory;
    }
}
