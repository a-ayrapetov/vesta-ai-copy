package co.ayrapetov.vesta;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Process;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ProgressBar;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;

/** One first-party shopping session, created only after a tap on the native home. */
final class ShopView extends WebView {
    private static final String HOST = "vestastyles.com";
    private static final String STORE = "https://" + HOST + "/shop";
    private static final int GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final Activity activity;
    private final View offline;
    private ValueCallback<Uri[]> pending;
    private int pickerId = 100;
    private boolean json, multiple, allowUntyped;
    private Uri capture;

    private static boolean secure(Uri uri) {
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme())) return false;
        try {
            URI parsed = URI.create(uri.toString());
            return parsed.getHost() != null && parsed.getRawUserInfo() == null
                && parsed.getHost().equalsIgnoreCase(uri.getHost())
                && (parsed.getPort() == -1 || parsed.getPort() == 443);
        } catch (IllegalArgumentException ignored) { return false; }
    }

    private static boolean vesta(Uri uri) {
        return secure(uri) && HOST.equalsIgnoreCase(uri.getHost());
    }

    private boolean trustedPage() {
        String current = getUrl();
        return current != null && vesta(Uri.parse(current));
    }

    ShopView(Activity parent, ProgressBar progress, View offlinePanel) {
        super(parent);
        activity = parent;
        offline = offlinePanel;
        setSaveEnabled(false);
        setBackgroundColor(0xfffaf8f4);
        WebSettings settings = getSettings();
        settings.setUserAgentString(settings.getUserAgentString() + " VestaAndroid/1.4");
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setSafeBrowsingEnabled(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false);
        setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri to = request.getUrl();
                if (!request.isForMainFrame()) return !vesta(to);
                if (vesta(to)) return false;
                // Never forward a redirect or an unsolicited script to another app.
                if (secure(to) && request.hasGesture() && trustedPage()) {
                    try {
                        activity.startActivity(new Intent(Intent.ACTION_VIEW, to).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (RuntimeException unavailable) { message("No browser could open this store."); }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                // Also cover top-level form submissions that skip the navigation callback.
                if (request.isForMainFrame() && !vesta(request.getUrl()))
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                return null;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                cancelPicker();
                CaptureProvider.clear(activity);
                progress.setVisibility(VISIBLE);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) unavailable();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 500) unavailable();
            }
            private void unavailable() {
                progress.setVisibility(INVISIBLE);
                setVisibility(GONE);
                offline.setVisibility(VISIBLE);
            }
        });
        setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int percent) {
                progress.setProgress(percent);
                progress.setVisibility(percent < 100 && offline.getVisibility() != VISIBLE ? VISIBLE : INVISIBLE);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (!trustedPage() || pending != null || (params.getMode() != FileChooserParams.MODE_OPEN
                        && params.getMode() != FileChooserParams.MODE_OPEN_MULTIPLE)) {
                    result.onReceiveValue(null);
                    return true;
                }
                pending = result;
                String[] types = String.join(",", params.getAcceptTypes()).split("\\s*,\\s*");
                json = Arrays.asList(types).contains("application/json");
                allowUntyped = !json && Arrays.asList(types).contains("application/octet-stream");
                multiple = !json && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                try {
                    Intent pick;
                    if (!json && params.isCaptureEnabled()) {
                        capture = CaptureProvider.create(activity);
                        pick = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, capture);
                        pick.setClipData(ClipData.newRawUri("New photo", capture));
                        pick.addFlags(GRANT);
                    } else {
                        pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(json ? "application/json" : "image/*")
                            .putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
                        if (allowUntyped) pick.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,
                            new String[]{"image/*", "application/octet-stream"});
                    }
                    activity.startActivityForResult(pick, ++pickerId);
                } catch (IOException | RuntimeException failure) {
                    message(capture == null ? "Couldn’t open the file picker." : "No camera available. Choose a photo instead.");
                    cancelPicker();
                }
                return true;
            }
        });
        setDownloadListener((url, agent, disposition, mime, length) ->
            message("Downloads aren’t available here. Use your browser for downloads."));
    }

    void open(boolean stylist) {
        offline.setVisibility(GONE);
        setVisibility(VISIBLE);
        loadUrl(STORE + (stylist ? "#find-my-look" : ""));
    }

    private void message(String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }

    private boolean allowed(Uri uri) {
        // Only an explicit read grant from the document picker. Never pass back a
        // file path, our private camera provider or an arbitrary app content URI.
        if (uri == null || !"content".equals(uri.getScheme()) || uri.getUserInfo() != null
            || CaptureProvider.AUTHORITY.equals(uri.getAuthority()) || !DocumentsContract.isDocumentUri(activity, uri)
            || activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION)
                != PackageManager.PERMISSION_GRANTED) return false;
        String type = activity.getContentResolver().getType(uri);
        if (json) return "application/json".equals(type);
        if (allowUntyped && "application/octet-stream".equals(type)) {
            // Files and folders can return a photo with no useful MIME type.
            // Inspect the header without decoding the pixels or copying the file.
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream stream = activity.getContentResolver().openInputStream(uri)) {
                if (stream == null) return false;
                BitmapFactory.decodeStream(stream, null, bounds);
                return bounds.outWidth > 0 && bounds.outHeight > 0 && bounds.outMimeType != null
                    && bounds.outMimeType.startsWith("image/");
            } catch (IOException unreadable) { return false; }
        }
        return type != null && type.startsWith("image/") && !"image/svg+xml".equals(type);
    }

    void receive(int request, int result, Intent intent) {
        if (request != pickerId || pending == null) return;
        ArrayList<Uri> files = new ArrayList<>();
        if (result == Activity.RESULT_OK && trustedPage()) {
            try {
                if (capture != null) {
                    if (CaptureProvider.lookup(activity, capture).length() > 0) files.add(capture);
                } else if (intent != null && (intent.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0) {
                    ClipData clips = intent.getClipData();
                    if (clips == null && allowed(intent.getData())) files.add(intent.getData());
                    else if (clips != null && (multiple || clips.getItemCount() == 1)) {
                        for (int i = 0; i < clips.getItemCount(); i++) {
                            Uri uri = clips.getItemAt(i).getUri();
                            if (!allowed(uri)) { files.clear(); break; }
                            files.add(uri);
                        }
                    }
                }
            } catch (RuntimeException invalid) { files.clear(); }
            if (files.isEmpty()) message(json ? "Choose a Vesta backup file." : "Choose a photo this phone can open.");
        }
        finishPicker(files.isEmpty() ? null : files.toArray(new Uri[0]));
    }

    private void finishPicker(Uri[] files) {
        if (capture != null) {
            activity.revokeUriPermission(capture, GRANT);
            if (files == null) CaptureProvider.lookup(activity, capture).delete();
            capture = null;
        }
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        callback.onReceiveValue(files);
    }

    private void cancelPicker() {
        if (pending != null) finishPicker(null);
    }

    void closeSession() {
        cancelPicker();
        stopLoading();
        destroy();
    }
}
