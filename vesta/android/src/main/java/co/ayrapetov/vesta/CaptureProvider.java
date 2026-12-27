package co.ayrapetov.vesta;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** Private scratch space. The camera gets a temporary grant to one random URI only. */
public final class CaptureProvider extends ContentProvider {
    static final String AUTHORITY = "co.ayrapetov.vesta.capture";

    private static File directory(Context context) {
        return new File(context.getCacheDir(), "vesta-camera");
    }

    static Uri create(Context context) throws IOException {
        File dir = directory(context);
        if (!dir.isDirectory() && !dir.mkdir()) throw new IOException();
        File file = File.createTempFile("image", ".jpg", dir);
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(file.getName()).build();
    }

    static File lookup(Context context, Uri uri) {
        String path = uri.getEncodedPath();
        if (!AUTHORITY.equals(uri.getAuthority()) || path == null || !path.matches("/image[0-9]+[.]jpg"))
            throw new IllegalArgumentException("Invalid capture");
        return new File(directory(context), path.substring(1));
    }

    static void clear(Context context) {
        File[] files = directory(context).listFiles();
        if (files != null) for (File file : files) {
            if (file.getName().matches("image[0-9]+[.]jpg")) file.delete();
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return "image/jpeg"; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File capture = lookup(getContext(), uri);
        if (!capture.isFile()) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(capture, ParcelFileDescriptor.parseMode(mode) & ~ParcelFileDescriptor.MODE_CREATE);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File file = lookup(getContext(), uri);
        String[] columns = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(file.getName());
            else if (OpenableColumns.SIZE.equals(column)) row.add(file.length());
            else row.add(null);
        }
        return cursor;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
