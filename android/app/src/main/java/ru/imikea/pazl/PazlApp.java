package ru.imikea.pazl;

import android.app.Application;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;

/** Ловит необработанные исключения и сохраняет стек для отправки при следующем запуске. */
public class PazlApp extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable error) {
                try {
                    StringWriter sw = new StringWriter();
                    error.printStackTrace(new PrintWriter(sw));
                    File file = new File(getFilesDir(), "crash.txt");
                    FileOutputStream out = new FileOutputStream(file, true);
                    out.write(("---\n" + sw + "\n").getBytes(StandardCharsets.UTF_8));
                    out.close();
                } catch (Throwable ignored) {}
                if (previous != null) previous.uncaughtException(thread, error);
            }
        });
    }
}
