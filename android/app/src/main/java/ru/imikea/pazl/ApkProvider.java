package ru.imikea.pazl;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/** Отдаёт установщику единственный файл обновления. */
public class ApkProvider extends ContentProvider {
    public static final String FILE_NAME = "pazl-update.apk";

    public static Uri uriFor(Context context) {
        return new Uri.Builder()
            .scheme("content")
            .authority(context.getPackageName() + ".apk")
            .appendPath(FILE_NAME)
            .build();
    }

    public static File fileFor(Context context) {
        File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = new File(context.getFilesDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, FILE_NAME);
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (uri == null || uri.getPathSegments().size() != 1 || !FILE_NAME.equals(uri.getLastPathSegment())) {
            throw new FileNotFoundException("bad update path");
        }
        File file = fileFor(getContext());
        if (!file.exists()) throw new FileNotFoundException("update not found");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}
