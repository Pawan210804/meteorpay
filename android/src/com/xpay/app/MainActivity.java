package com.xpay.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Full app wrapper: the website ships inside the APK, and newer web builds are
 * downloaded in the background and applied on the next app start. The running
 * session never swaps files, so a deploy cannot clear a half-filled form.
 *
 * The four browser-tab gaps are still handled here:
 *   - UPI deep links open the real payment app instead of failing silently
 *   - window.open / target=_blank (share buttons) leave for the system browser
 *   - the file picker works, so KYC documents can be uploaded
 *   - the hardware back button walks the in-app history
 */
public class MainActivity extends Activity {

    private static final String HOME = "https://xpay.pawanputratravel.in/";
    private static final String OWN_HOST_SUFFIX = "xpay.pawanputratravel.in";
    private static final int FILE_CHOOSER = 1001;
    private static final String WWW = "www";
    private static final Pattern VERSION_RE = Pattern.compile("\"version\"\\s*:\\s*\"([^\"]+)\"");
    private static final Pattern BUILT_RE = Pattern.compile("\"builtAt\"\\s*:\\s*(\\d+)");

    private WebView web;
    private ValueCallback<Uri[]> pendingFiles;
    private File webRoot; // downloaded bundle, or null to serve the APK copy
    private long activeBuiltAt;
    private long lastUpdateCheck;
    private volatile boolean updateRunning;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);

        promotePendingBundle();
        webRoot = pickActiveRoot();
        activeBuiltAt = Math.max(readBundledBuiltAt(), readDirBuiltAt(webRoot));

        web = new WebView(this);
        web.setBackgroundColor(0xFFF5F6FB);
        setContentView(web, new ViewGroup.LayoutParams(-1, -1));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return route(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return route(Uri.parse(url));
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serveLocal(request);
            }

            /** true = handled outside the WebView. */
            private boolean route(Uri uri) {
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                if (scheme.equals("http") || scheme.equals("https")) {
                    String host = uri.getHost() == null ? "" : uri.getHost();
                    if (host.endsWith(OWN_HOST_SUFFIX)) return false;
                }
                return openOutside(uri);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                pendingFiles = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    pendingFiles = null;
                    return false;
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture,
                                          Message resultMsg) {
                // window.open / target=_blank: hand the URL to the system browser.
                final WebView probe = new WebView(MainActivity.this);
                probe.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                        openOutside(request.getUrl());
                        probe.destroy();
                        return true;
                    }

                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, String url) {
                        openOutside(Uri.parse(url));
                        probe.destroy();
                        return true;
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(probe);
                resultMsg.sendToTarget();
                return true;
            }
        });

        if (saved != null) web.restoreState(saved);
        else web.loadUrl(HOME);

        checkForUpdate();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Fetch a newer bundle while the app is open; it applies on next start.
        checkForUpdate();
    }

    /* ---------------- local web files ---------------- */

    private WebResourceResponse serveLocal(WebResourceRequest request) {
        try {
            Uri uri = request.getUrl();
            if (uri == null || !"GET".equalsIgnoreCase(request.getMethod())) return null;
            String host = uri.getHost() == null ? "" : uri.getHost();
            if (!host.endsWith(OWN_HOST_SUFFIX)) return null;

            String path = uri.getPath();
            if (path == null || path.isEmpty()) path = "/";
            // API + internal + admin always use the live Worker.
            if (path.startsWith("/api") || path.startsWith("/__") || path.startsWith("/admin")) return null;
            if (path.contains("..") || path.contains("\\")) return null;

            String name = path.equals("/") ? "index.html" : path.substring(1);
            InputStream stream = openLocal(name);
            if (stream == null) return null; // not in the bundle: use the network

            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            String mime = mimeFor(name);
            String encoding = mime.startsWith("text/") || mime.endsWith("javascript")
                    || mime.endsWith("json") || mime.equals("application/manifest+json")
                    ? "utf-8" : null;
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (Exception e) {
            return null;
        }
    }

    private InputStream openLocal(String name) {
        if (webRoot != null) {
            try {
                File file = new File(webRoot, name);
                String root = webRoot.getCanonicalPath();
                String target = file.getCanonicalPath();
                if ((target.equals(root) || target.startsWith(root + File.separator)) && file.isFile()) {
                    return new BufferedInputStream(new FileInputStream(file));
                }
            } catch (Exception ignored) {
            }
        }
        try {
            AssetManager assets = getAssets();
            return new BufferedInputStream(assets.open(WWW + "/" + name));
        } catch (Exception e) {
            return null;
        }
    }

    private static String mimeFor(String name) {
        String n = name.toLowerCase();
        if (n.endsWith(".html")) return "text/html";
        if (n.endsWith(".js")) return "application/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".webmanifest")) return "application/manifest+json";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".ttf")) return "font/ttf";
        if (n.endsWith(".mp4")) return "video/mp4";
        return "application/octet-stream";
    }

    /* ---------------- web bundle updates ---------------- */

    private void promotePendingBundle() {
        File pending = new File(getFilesDir(), "www-next");
        long pendingBuilt = readDirBuiltAt(pending);
        if (pendingBuilt <= 0) return;

        File active = new File(getFilesDir(), WWW);
        long installed = Math.max(readBundledBuiltAt(), readDirBuiltAt(active));
        boolean valid = new File(pending, "index.html").isFile()
                && !parseVersion(readTextFile(new File(pending, "version.json"))).isEmpty();
        if (valid && pendingBuilt > installed) {
            deleteTree(active);
            if (!pending.renameTo(active)) deleteTree(pending);
        } else {
            deleteTree(pending);
        }
    }

    private File pickActiveRoot() {
        File dir = new File(getFilesDir(), WWW);
        long built = readDirBuiltAt(dir);
        if (built > 0 && built >= readBundledBuiltAt() && new File(dir, "index.html").isFile()) return dir;
        return null;
    }

    private void checkForUpdate() {
        long now = System.currentTimeMillis();
        if (updateRunning || now - lastUpdateCheck < 60_000) return;
        lastUpdateCheck = now;
        updateRunning = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    syncBundle();
                } catch (Exception ignored) {
                    // Offline or a bad download: keep using the current copy.
                } finally {
                    updateRunning = false;
                }
            }
        }, "xpay-update").start();
    }

    private void syncBundle() throws Exception {
        long installed = Math.max(activeBuiltAt, readDirBuiltAt(new File(getFilesDir(), "www-next")));
        HttpURLConnection c = (HttpURLConnection) new URL(HOME + "version.json?t=" + System.currentTimeMillis()).openConnection();
        try {
            c.setConnectTimeout(10000);
            c.setReadTimeout(10000);
            c.setUseCaches(false);
            c.setRequestProperty("Cache-Control", "no-cache");
            if (c.getResponseCode() != 200) return;

            String json = readText(new BufferedInputStream(c.getInputStream()));
            String remoteVersion = parseVersion(json);
            long remoteBuilt = parseBuiltAt(json);
            if (remoteVersion.isEmpty() || remoteBuilt <= 0 || remoteBuilt <= installed) return;

            File tmpZip = new File(getCacheDir(), "xpay-bundle.zip");
            download(HOME + "app-bundle.zip?t=" + System.currentTimeMillis(), tmpZip);

            File tmpDir = new File(getFilesDir(), "www-new");
            File pending = new File(getFilesDir(), "www-next");
            deleteTree(tmpDir);
            if (!unzip(tmpZip, tmpDir)) {
                deleteTree(tmpDir);
                tmpZip.delete();
                return;
            }
            tmpZip.delete();

            String localVersion = parseVersion(readTextFile(new File(tmpDir, "version.json")));
            long localBuilt = readDirBuiltAt(tmpDir);
            if (!localVersion.equals(remoteVersion) || localBuilt < remoteBuilt
                    || !new File(tmpDir, "index.html").isFile()) {
                deleteTree(tmpDir);
                return;
            }

            // Keep it aside; promotePendingBundle() activates it on next start.
            deleteTree(pending);
            if (!tmpDir.renameTo(pending)) deleteTree(tmpDir);
        } finally {
            c.disconnect();
        }
    }

    private static void download(String url, File dest) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setUseCaches(false);
            c.setRequestProperty("Cache-Control", "no-cache");
            if (c.getResponseCode() != 200) throw new IllegalStateException("HTTP " + c.getResponseCode());
            File parent = dest.getParentFile();
            if (parent != null) parent.mkdirs();
            try (InputStream in = new BufferedInputStream(c.getInputStream());
                 OutputStream out = new FileOutputStream(dest)) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
            }
        } finally {
            c.disconnect();
        }
    }

    private static boolean unzip(File zip, File target) {
        try (ZipInputStream zin = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            String root = target.getCanonicalPath() + File.separator;
            byte[] buffer = new byte[16384];
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                String name = entry.getName().replace('\\', '/');
                if (name.startsWith("/") || name.contains("..")) return false;
                File out = new File(target, name);
                if (!out.getCanonicalPath().startsWith(root)) return false;
                if (entry.isDirectory()) {
                    out.mkdirs();
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                try (OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = zin.read(buffer)) > 0) os.write(buffer, 0, n);
                }
                zin.closeEntry();
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }

    private long readBundledBuiltAt() {
        try (InputStream in = getAssets().open(WWW + "/version.json")) {
            return parseBuiltAt(readText(in));
        } catch (Exception e) {
            return 0;
        }
    }

    private static long readDirBuiltAt(File dir) {
        if (dir == null || !dir.isDirectory()) return 0;
        return parseBuiltAt(readTextFile(new File(dir, "version.json")));
    }

    private static String readTextFile(File file) {
        try (InputStream in = new FileInputStream(file)) {
            return readText(in);
        } catch (Exception e) {
            return "";
        }
    }

    private static String readText(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int n;
        while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static long parseBuiltAt(String json) {
        Matcher m = BUILT_RE.matcher(json == null ? "" : json);
        return m.find() ? Long.parseLong(m.group(1)) : 0;
    }

    private static String parseVersion(String json) {
        Matcher m = VERSION_RE.matcher(json == null ? "" : json);
        return m.find() ? m.group(1) : "";
    }

    /* ---------------- system intents ---------------- */

    private static final String[] UPI_PACKAGES = {
            "com.phonepe.app", "com.google.android.apps.nbu.paisa.user",
            "net.one97.paytm", "in.org.npci.upiapp",
    };

    private static String upiPackageFor(String scheme) {
        if (scheme.equals("phonepe")) return "com.phonepe.app";
        if (scheme.equals("tez") || scheme.equals("gpay")) return "com.google.android.apps.nbu.paisa.user";
        if (scheme.equals("paytmmp")) return "net.one97.paytm";
        if (scheme.equals("bhim")) return "in.org.npci.upiapp";
        return null;
    }

    private boolean openOutside(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        if ("intent".equalsIgnoreCase(scheme)) {
            try {
                Intent intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception ignored) {
                // No handler for the intent URI.
            }
            return true;
        }
        String query = uri.getEncodedQuery();
        boolean isUpi = "upi".equals(scheme);
        String pkg = upiPackageFor(scheme);
        // App-specific links carry the same query as the standard link; the
        // native layer forwards standard upi://pay data to the chosen app.
        Uri upi = isUpi || pkg != null
                ? Uri.parse("upi://pay" + (query == null || query.isEmpty() ? "" : "?" + query))
                : null;
        if (pkg != null && upi != null) {
            // Payment-SDK style: standard upi://pay data addressed to the app's
            // package, then the app's own scheme, then any installed UPI app.
            if (startView(new Intent(Intent.ACTION_VIEW, upi).setPackage(pkg))) return true;
            if (startView(new Intent(Intent.ACTION_VIEW, uri).setPackage(pkg))) return true;
            startView(new Intent(Intent.ACTION_VIEW, upi));
            return true;
        }
        if (isUpi && upi != null) {
            if (startView(new Intent(Intent.ACTION_VIEW, upi))) return true;
            // No generic handler: try the known UPI apps by package instead.
            for (String candidate : UPI_PACKAGES) {
                if (startView(new Intent(Intent.ACTION_VIEW, upi).setPackage(candidate))) return true;
            }
            return true;
        }
        startView(new Intent(Intent.ACTION_VIEW, uri));
        return true;
    }

    private boolean startView(Intent intent) {
        // Same categories a browser adds: UPI apps accept external payable
        // links only as browsable + default.
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.addCategory(Intent.CATEGORY_DEFAULT);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == FILE_CHOOSER) {
            if (pendingFiles != null) {
                pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
                pendingFiles = null;
            }
            return;
        }
        super.onActivityResult(request, result, data);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
