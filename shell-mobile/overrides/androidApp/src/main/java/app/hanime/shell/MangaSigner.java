package app.hanime.shell;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runs mangafire.to's signing chunk in a WebView: it signs requests and
 * decrypts their encrypted answers.
 *
 * Their API v2 signs every listing request with a `vrf` token (minted from
 * the path and canonical query) and answers an encrypted body (`X-Enc: 1`,
 * application/octet-stream). Both live in the bundle their own site ships
 * (the polyfill chunk), which decodes itself against browser globals and does
 * not run outside a browser, so Android's WebView is the only thing in this
 * process that can run it, exactly as shipped.
 *
 * Nothing here talks to their API to sign. The page takes a path and parameters
 * and hands back the signed URL; it takes an encrypted body and its headers and
 * hands back the decrypted JSON text.
 *
 * The signing key belongs to the current site build, so this also updates
 * itself: when mangafire.to ships a new build the bundled chunk starts
 * answering 403 `key_retired`, and the app fetches the new chunks, patches
 * them and checks the candidate before keeping it. See "the signer updates
 * itself" below.
 */
@SuppressLint("SetJavaScriptEnabled")
final class MangaSigner {

    private static final String TAG = "ShellManga";
    private static final long DEFAULT_TIMEOUT_MS = 6_000;
    private static final long POLL_MS = 60;
    private static final int SIGN_POLLS = 80;
    private static final int DECODE_POLLS = 140;

    /**
     * The bundle reads the page it runs on, so the page is served from their own
     * origin: same reason the hanime signer loads from hanime.tv's, one vendor
     * over. The bytes are still this app's — see [local].
     */
    static final String ORIGIN = "https://mangafire.to";

    /** The two files the page needs, and how each is typed. */
    private static final Map<String, String> ASSETS = new HashMap<>();

    // ------------------------------------------------ the signer updates itself

    /**
     * mangafire.to retires a signing key whenever it ships a new site build:
     * the vendored chunk in the APK then answers 403 `key_retired` until it is
     * replaced. So the page is not tied to the copy in the APK alone.
     *
     * When the page first loads (and again whenever upstream says the signer is
     * retired) this class fetches the site's home page, reads the build hash and
     * the current polyfill-*.js and rolldown-runtime-*.js chunks, inlines and
     * patches them exactly as server/scripts/mangafire-signer.mjs does, and
     * checks the candidate in the WebView (sign /titles/top, fetch it, decrypt
     * the answer) before keeping it. A good bundle is stored in the app's files
     * directory and served to the page from then on; a candidate that fails the
     * check is thrown away and the previous bundle is loaded again.
     */
    private static final String HOME = ORIGIN + "/";
    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
    private static final int UPDATE_TIMEOUT_MS = 15_000;
    private static final long CHECK_INTERVAL_MS = 10 * 60_000;
    private static final String BUNDLE_NAME = "mangafire-signer.js";
    private static final String CANDIDATE_NAME = "mangafire-signer.next.js";
    private static final int MAX_FETCH_BYTES = 16 * 1024 * 1024;
    private static final Pattern BUILD_RE =
            Pattern.compile("__build\\s*=\\s*[\"']([A-Za-z0-9]+)[\"']");
    private static final Pattern POLYFILL_RE = Pattern.compile(
            "(?:https?:)?//[^\"'\\s<]*/build/[^\"'\\s<]*?polyfill-[A-Za-z0-9_-]+\\.js"
                    + "|/build/[^\"'\\s<]*?polyfill-[A-Za-z0-9_-]+\\.js");
    private static final Pattern IMPORT_RE = Pattern.compile(
            "^import\\s*\\{([^}]*)\\}\\s*from\\s*[\"']([^\"']+)[\"'];?");
    private static final Pattern TRAILING_EXPORT_RE =
            Pattern.compile("export\\s*\\{([^}]*)\\}\\s*;?\\s*$");
    // The anti-tamper probe that checks "Assignment to constant variable":
    //   old shape: function X(){const v=0;try{v=1}catch(e){return e}return TypeError(...)}
    //   new shape: function X(){try{(function v(){return v=1,v})()}catch(e){return e}return TypeError(...)}
    // Both are replaced by the same TypeError the probe returns at run time.
    private static final Pattern PROBE_RE = Pattern.compile(
            "([A-Za-z_$][\\w$]*)\\(\\)\\{(?:const ([A-Za-z_$][\\w$]*)=0;try\\{\\2=1\\}"
                    + "|try\\{\\(function ([A-Za-z_$][\\w$]*)\\(\\)\\{return \\3=1,\\3\\}\\)\\(\\)\\})"
                    + "catch\\(([A-Za-z_$][\\w$]*)\\)\\{return \\4\\}return TypeError\\(`Assignment to constant variable\\.`\\)\\}");
    private static final Pattern MARKER_RE = Pattern.compile("site-build:\\s*([0-9a-fA-F]+)");

    private final Object updateLock = new Object();
    private long lastCheckMs;

    private File bundleFile() {
        return new File(context.getFilesDir(), BUNDLE_NAME);
    }

    private File candidateFile() {
        return new File(context.getFilesDir(), CANDIDATE_NAME);
    }

    static {
        ASSETS.put("mf-signer.html", "text/html");
        ASSETS.put("mangafire-polyfill.js", "text/javascript");
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Context context;
    private WebView web;

    MangaSigner(Context context) {
        this.context = context.getApplicationContext();
    }

    /** Must be called on the UI thread. */
    void start() {
        if (web != null) return;

        // A candidate left by a killed update is not a bundle that was ever
        // checked: the page starts on the last good bundle (or the APK's).
        candidateFile().delete();
        web = new WebView(context);
        web.getSettings().setJavaScriptEnabled(true);
        // Every file the page loads is answered from the APK or app files, and
        // a stale WebView cache would keep an old bundle alive after an update.
        web.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                // The bundle's own output, on Android's log: without it a module
                // that fails to boot fails silently, which is what happened.
                Log.i(TAG, "page: " + message.message() + " (" + message.sourceId()
                        + ":" + message.lineNumber() + ")");
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return local(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Log.i(TAG, "manga signer page loaded: " + url);
            }
        });
        web.loadUrl(ORIGIN + "/mf-signer.html");
        Log.i(TAG, "manga signer booting");
        // Ask the site whether it ships a newer signing key than the copy this
        // app would load, once the page is up. Best effort and off the UI thread.
        Thread updater = new Thread(() -> {
            if (!awaitReady(8_000)) return;
            updateFromSite(false);
        }, "mf-signer-update");
        updater.setDaemon(true);
        updater.start();
    }

    /** One request for the signing page's own origin, answered out of the APK. */
    private WebResourceResponse local(Uri url) {
        if (url == null || !"mangafire.to".equals(url.getHost())) return null;

        String name = url.getPath() == null ? "" : url.getPath().replaceFirst("^/", "");
        String type = ASSETS.get(name);
        if (type == null) return notFound();

        Map<String, String> headers = new HashMap<>();
        headers.put("cache-control", "no-store");
        if ("mangafire-polyfill.js".equals(name)) {
            // A candidate is being tried, then the stored live bundle, then the
            // copy in the APK.
            for (File file : new File[]{candidateFile(), bundleFile()}) {
                if (!file.isFile()) continue;
                try {
                    return new WebResourceResponse(type, "utf-8", 200, "OK", headers,
                            new ByteArrayInputStream(readFile(file)));
                } catch (Exception e) {
                    Log.w(TAG, "could not serve " + file.getName(), e);
                }
            }
        }
        try (InputStream in = context.getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 16);
            byte[] buffer = new byte[32 * 1024];
            int n;
            while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
            return new WebResourceResponse(type, "utf-8", 200, "OK",
                    headers, new ByteArrayInputStream(out.toByteArray()));
        } catch (Exception e) {
            Log.w(TAG, "could not serve " + name, e);
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    /** Load the signing page again, through whichever bundle is now installed. */
    private void reload() {
        main.post(() -> {
            WebView target = web;
            if (target == null) return;
            target.evaluateJavascript(
                    "(function(){window.__mfReady=false;window.__mfDiag='reloading';})()", null);
            target.loadUrl(ORIGIN + "/mf-signer.html?t=" + System.nanoTime());
        });
    }

    /**
     * Bring the signer up to the site's current build.
     *
     * Returns true when the bundle in use is for the live build (already
     * current, or just updated and checked). False when nothing changed or the
     * candidate failed. With [force] the throttle is skipped and the bundle is
     * rebuilt even when its marker names the live build: a `key_retired`
     * refusal says the key stopped working, and the name is not the key.
     */
    boolean updateFromSite(boolean force) {
        synchronized (updateLock) {
            long now = System.currentTimeMillis();
            if (!force && now - lastCheckMs < CHECK_INTERVAL_MS) return false;
            lastCheckMs = now;
            try {
                Site site = fetchSite();
                if (!force && site.build != null && site.build.equals(currentBuild())) {
                    Log.i(TAG, "signer is current (site build " + site.build + ")");
                    return true;
                }
                String text = buildVendored(site.runtimeSource, site.polyfillSource, site.build);
                writeText(candidateFile(), text);
                Log.i(TAG, "signer candidate built from site build " + site.build
                        + " (" + text.length() + " bytes); checking it");
                reload();
                sleep(300);
                if (!awaitReady(10_000) || !verifyBundle()) {
                    Log.w(TAG, "the live signer candidate failed its check; keeping the previous bundle");
                    candidateFile().delete();
                    reload();
                    awaitReady(8_000);
                    return false;
                }
                File bundle = bundleFile();
                if (bundle.exists()) bundle.delete();
                if (!candidateFile().renameTo(bundle)) {
                    writeText(bundle, text);
                    candidateFile().delete();
                }
                reload();
                sleep(300);
                boolean ready = awaitReady(10_000);
                Log.i(TAG, "signer updated from the live site: build " + site.build
                        + (ready ? "" : " (page not ready yet)"));
                return ready;
            } catch (Exception e) {
                Log.w(TAG, "could not update the signer from mangafire.to: " + e.getMessage());
                candidateFile().delete();
                return false;
            }
        }
    }

    /**
     * The signer's state for the diagnostics copy: the build whose key it signs
     * with, and whether that bundle came from the APK or a live update.
     */
    static JSONObject describe(Context context) {
        JSONObject out = new JSONObject();
        if (context == null) return out;
        try {
            MangaSigner signer = ensure(context);
            String build = signer.currentBuild();
            out.put("build", build == null || build.isEmpty() ? "unknown" : build);
            out.put("source", signer.bundleFile().isFile() ? "updated from the live site" : "bundled with the app");
        } catch (Exception e) {
            try {
                out.put("build", "unknown");
                out.put("source", "unreadable");
            } catch (JSONException ignored) {
                // Nothing left to say about the signer.
            }
        }
        return out;
    }

    /** The build hash of the bundle the page would load right now, or null. */
    private String currentBuild() {
        String build = buildOf(candidateFile());
        if (build == null) build = buildOf(bundleFile());
        if (build == null) {
            try (InputStream in = context.getAssets().open("mangafire-polyfill.js")) {
                build = buildOf(readAll(in));
            } catch (Exception ignored) {
                build = null;
            }
        }
        return build;
    }

    private static String buildOf(File file) {
        if (file == null || !file.isFile()) return null;
        try (InputStream in = new FileInputStream(file)) {
            byte[] head = new byte[2048];
            int n = in.read(head);
            if (n <= 0) return null;
            return buildOf(java.util.Arrays.copyOf(head, n));
        } catch (Exception e) {
            return null;
        }
    }

    private static String buildOf(byte[] bytes) {
        String head = new String(bytes, 0, Math.min(bytes.length, 2048), StandardCharsets.UTF_8);
        Matcher m = MARKER_RE.matcher(head);
        return m.find() ? m.group(1) : null;
    }

    /** Does the bundle the page just loaded sign, fetch and decrypt a real call? */
    private boolean verifyBundle() {
        String signed = sign("/titles/top", "{\"page\":1,\"limit\":1}");
        if (signed == null) {
            Log.w(TAG, "candidate check: the bundle could not sign a request");
            return false;
        }
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(signed).openConnection();
            conn.setConnectTimeout(UPDATE_TIMEOUT_MS);
            conn.setReadTimeout(UPDATE_TIMEOUT_MS);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Referer", ORIGIN + "/");
            int code = conn.getResponseCode();
            if (code != 200) {
                Log.w(TAG, "candidate check: upstream HTTP " + code);
                return false;
            }
            String type = conn.getContentType() == null ? "" : conn.getContentType();
            String enc = conn.getHeaderField("X-Enc");
            boolean protectedAnswer = "1".equals(enc) || type.toLowerCase().contains("octet-stream");
            byte[] body = readAll(conn.getInputStream());
            if (body.length == 0) return false;
            JSONObject headers = new JSONObject().put("content-type",
                    type.isEmpty() ? "application/octet-stream" : type);
            if (protectedAnswer) headers.put("x-enc", "1");
            String json = decode(body, headers.toString(), signed);
            if (json == null) {
                Log.w(TAG, "candidate check: the answer could not be decoded");
                return false;
            }
            JSONObject parsed = new JSONObject(json);
            return parsed.has("data") || parsed.has("items");
        } catch (Exception e) {
            Log.w(TAG, "candidate check failed: " + e.getMessage());
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** The site's current build hash and the two chunks its signer inlines. */
    private static final class Site {
        String build;
        String polyfillUrl;
        String runtimeUrl;
        String polyfillSource;
        String runtimeSource;
    }

    private Site fetchSite() throws Exception {
        String html = httpText(HOME, null);
        Matcher buildMatch = BUILD_RE.matcher(html);
        String build = buildMatch.find() ? buildMatch.group(1) : null;
        Matcher polyMatch = POLYFILL_RE.matcher(html);
        if (!polyMatch.find()) {
            throw new IllegalStateException("no polyfill chunk on the mangafire.to home page");
        }
        String polyfillUrl = polyMatch.group();
        if (polyfillUrl.startsWith("//")) polyfillUrl = "https:" + polyfillUrl;
        else if (polyfillUrl.startsWith("/")) polyfillUrl = ORIGIN + polyfillUrl;

        String polyfillSource = httpText(polyfillUrl, HOME);
        Matcher imp = IMPORT_RE.matcher(polyfillSource);
        if (!imp.find()) throw new IllegalStateException("the polyfill chunk has no runtime import");
        String runtimeUrl = new URL(new URL(polyfillUrl), imp.group(2)).toString();
        String runtimeSource = httpText(runtimeUrl, HOME);

        Site site = new Site();
        site.build = build;
        site.polyfillUrl = polyfillUrl;
        site.runtimeUrl = runtimeUrl;
        site.polyfillSource = polyfillSource;
        site.runtimeSource = runtimeSource;
        return site;
    }

    /** One text answer from the site, with the profile their pages expect. */
    private static String httpText(String target, String referer) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setConnectTimeout(UPDATE_TIMEOUT_MS);
            conn.setReadTimeout(UPDATE_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", "*/*");
            if (referer != null) conn.setRequestProperty("Referer", referer);
            int code = conn.getResponseCode();
            if (code != 200) throw new IllegalStateException(target + " -> HTTP " + code);
            return new String(readAll(conn.getInputStream()), StandardCharsets.UTF_8);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        try (InputStream source = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 16);
            byte[] buffer = new byte[32 * 1024];
            int n;
            while ((n = source.read(buffer)) > 0) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_FETCH_BYTES) throw new IllegalStateException("response too large");
            }
            return out.toByteArray();
        }
    }

    private static byte[] readFile(File file) throws Exception {
        try (InputStream in = new FileInputStream(file)) {
            return readAll(in);
        }
    }

    private static void writeText(File file, String text) throws Exception {
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** The `{ local as exported }` list of a chunk's trailing export statement. */
    private static List<String[]> parseExports(String source, String what) {
        Matcher m = TRAILING_EXPORT_RE.matcher(source);
        if (!m.find()) throw new IllegalStateException(what + ": no trailing export{...} found — chunk layout changed");
        List<String[]> out = new ArrayList<>();
        for (String raw : m.group(1).split(",")) {
            String spec = raw.trim();
            if (spec.isEmpty()) continue;
            String[] parts = spec.split("\\s+as\\s+");
            if (parts.length == 1) out.add(new String[]{parts[0], parts[0]});
            else if (parts.length == 2) out.add(new String[]{parts[0].trim(), parts[1].trim()});
            else throw new IllegalStateException(what + ": cannot parse export \"" + spec + "\"");
        }
        return out;
    }

    /**
     * The site's two chunks as one vendored module — the JVM twin of
     * buildVendored() in server/scripts/mangafire-signer.mjs: the runtime's
     * export becomes `return { n: ... }`, the polyfill's import and trailing
     * export are rewritten inside the module scope, and the anti-tamper probe
     * (`const e=0;try{e=1}`, or the newer `(function e(){return e=1,e})()`)
     * is replaced with the same TypeError it returns at run time (esbuild
     * refuses to parse the assignment).
     */
    static String buildVendored(String runtimeSource, String polyfillSource, String build) {
        String runtime = runtimeSource == null ? "" : runtimeSource;
        String polyfill = polyfillSource == null ? "" : polyfillSource;

        List<String[]> runtimeExports = parseExports(runtime, "rolldown runtime");
        String runtimeN = null;
        for (String[] e : runtimeExports) if ("n".equals(e[1])) runtimeN = e[0];
        if (runtimeN == null) {
            throw new IllegalStateException("rolldown runtime no longer exports n — chunk layout changed");
        }
        Matcher rt = TRAILING_EXPORT_RE.matcher(runtime);
        if (!rt.find()) throw new IllegalStateException("rolldown runtime: no trailing export");
        String runtimeBody = runtime.substring(0, rt.start()) + "return { n: " + runtimeN + " };";

        Matcher imp = IMPORT_RE.matcher(polyfill);
        if (!imp.find()) {
            throw new IllegalStateException("polyfill chunk no longer imports the rolldown runtime — layout changed");
        }
        if (!Pattern.compile("\\bn\\s+as\\s+e\\b").matcher(imp.group(1)).find()) {
            throw new IllegalStateException("polyfill chunk no longer binds the runtime helper as e — layout changed");
        }
        String body = polyfill.substring(imp.end()).replaceFirst("^\\s+", "");
        List<String[]> exports = parseExports(body, "polyfill chunk");
        boolean hasA = false;
        boolean hasR = false;
        StringBuilder map = new StringBuilder();
        for (String[] e : exports) {
            if ("a".equals(e[1])) hasA = true;
            if ("r".equals(e[1])) hasR = true;
            if (map.length() > 0) map.append(", ");
            map.append(e[1]).append(": ").append(e[0]);
        }
        if (!hasA) throw new IllegalStateException("polyfill chunk no longer exports a — layout changed");
        if (!hasR) throw new IllegalStateException("polyfill chunk no longer exports r — layout changed");
        Matcher pe = TRAILING_EXPORT_RE.matcher(body);
        if (!pe.find()) throw new IllegalStateException("polyfill chunk: no trailing export");
        body = body.substring(0, pe.start()) + "return { " + map + " };";

        Matcher probe = PROBE_RE.matcher(body);
        StringBuffer patchedBody = new StringBuffer();
        int patched = 0;
        while (probe.find()) {
            patched += 1;
            probe.appendReplacement(patchedBody, Matcher.quoteReplacement(
                    probe.group(1) + "(){return new TypeError(`Assignment to constant variable.`)}"));
        }
        probe.appendTail(patchedBody);
        if (patched != 1) {
            throw new IllegalStateException("expected one anti-tamper probe to patch, found "
                    + patched + " — chunk layout changed");
        }
        body = patchedBody.toString();

        String marker = build == null ? "" : "// site-build: " + build + "\n";
        return "// mangafire-polyfill.js — vendored from mangafire.to by the app"
                + (build == null ? "" : " (site build " + build + ")") + ".\n"
                + "// Built from the site's current chunks: runtime and polyfill inlined, probe patched.\n"
                + marker
                + "const mfMod = (() => {\nconst __rt = (() => {\n" + runtimeBody + "\n})();\n"
                + "const e = __rt.n;\n" + body + "\n})();\n\nexport default mfMod;\n";
    }

    // ------------------------------------------------------------- lifecycle

    private static volatile MangaSigner instance;

    /** The process's one manga signer, started on the UI thread on first use. */
    static MangaSigner ensure(Context context) {
        MangaSigner local = instance;
        if (local != null) return local;
        synchronized (MangaSigner.class) {
            if (instance == null) {
                MangaSigner created = new MangaSigner(context.getApplicationContext());
                MainThread.post(created::start);
                instance = created;
            }
            return instance;
        }
    }

    /** Wait for the signer chunk to finish loading, or give up. */
    boolean awaitReady(long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            String[] r = evaluate("(function(){return window.__mfReady===true;})()", 1_200);
            if (r != null && "true".equals(r[0])) return true;
            try {
                Thread.sleep(120);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    /**
     * Sign one request. Returns the signed absolute URL (carrying its `vrf`
     * token and all parameters) or null when the page had nothing to give.
     *
     * Safe to call from any thread, and safe to call while another call is
     * waiting: the page answers each request under its own id, so two calls in
     * flight at once cannot be handed the same answer.
     */
    String sign(String path, String paramsJson) {
        String expression = "(function(){return String(window.__mfSign("
                + JSONObject.quote(path) + "," + JSONObject.quote(paramsJson) + "));})()";
        String[] fired = evaluate(expression, DEFAULT_TIMEOUT_MS);
        if (fired == null) return null;
        String id = fired[0];

        for (int i = 0; i < SIGN_POLLS; i++) {
            String[] value = evaluate(
                    "(function(){var v=window.__mfResultFor(" + JSONObject.quote(id) + ");"
                            + "return v===undefined||v===null?null:v;})()",
                    2_000);
            if (value != null && value[0] != null && !value[0].isEmpty()) {
                try {
                    JSONObject body = new JSONObject(value[0]);
                    String url = body.optString("url", "");
                    if (url.isEmpty()) {
                        Log.w(TAG, "unsigned " + path + ": " + body.optString("why", "?")
                                + " " + body.optString("debug", ""));
                        return null;
                    }
                    return url;
                } catch (Exception e) {
                    Log.w(TAG, "signer answered something unreadable", e);
                    return null;
                }
            }
            if (!pause()) return null;
        }
        Log.w(TAG, "signer did not answer within " + (SIGN_POLLS * POLL_MS) + "ms");
        logDiag("unsigned " + path);
        return null;
    }

    /**
     * Decrypt one encrypted answer through the page's `readProtectedBody`.
     * Returns the decrypted JSON text, or null when it could not be decoded.
     */
    String decode(byte[] body, String headersJson, String url) {
        if (body == null || body.length == 0) return null;
        String base64 = Base64.encodeToString(body, Base64.NO_WRAP);
        String expression = "(function(){return String(window.__mfDecode("
                + JSONObject.quote(base64) + "," + JSONObject.quote(headersJson) + ","
                + JSONObject.quote(url) + "));})()";
        String[] fired = evaluate(expression, DEFAULT_TIMEOUT_MS);
        if (fired == null) return null;
        String id = fired[0];

        for (int i = 0; i < DECODE_POLLS; i++) {
            String[] value = evaluate(
                    "(function(){var v=window.__mfDecodedFor(" + JSONObject.quote(id) + ");"
                            + "return v===undefined||v===null?null:v;})()",
                    2_000);
            if (value != null && value[0] != null && !value[0].isEmpty()) {
                return value[0];
            }
            if (!pause()) return null;
        }
        Log.w(TAG, "decoder did not answer within " + (DECODE_POLLS * POLL_MS) + "ms");
        logDiag("could not decode an answer");
        return null;
    }

    private static boolean pause() {
        try {
            Thread.sleep(POLL_MS);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private void logDiag(String what) {
        String[] value = evaluate(
                "(function(){return window.__mfDiag===undefined?'no diag':String(window.__mfDiag);})()",
                2_000);
        Log.w(TAG, what + " — the page says: "
                + (value == null || value[0] == null ? "nothing" : value[0]));
    }

    private String[] evaluate(String expression, long timeoutMs) {
        final WebView target = web;
        if (target == null) return null;

        final String[] out = new String[1];
        final CountDownLatch latch = new CountDownLatch(1);

        boolean posted = main.post(() -> {
            try {
                target.evaluateJavascript(expression, value -> {
                    out[0] = unwrap(value);
                    latch.countDown();
                });
            } catch (Exception e) {
                Log.w(TAG, "evaluate failed", e);
                latch.countDown();
            }
        });
        if (!posted) return null;

        try {
            if (!latch.await(timeoutMs, TimeUnit.MILLISECONDS)) return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
        return out;
    }

    /** evaluateJavascript hands back a JSON literal: `"abc"`, `null`, or a bare value. */
    private static String unwrap(String jsonValue) {
        if (jsonValue == null) return null;
        try {
            Object value = new org.json.JSONTokener(jsonValue).nextValue();
            if (value == null || value == JSONObject.NULL) return null;
            if (value instanceof String) {
                String text = (String) value;
                return text.isEmpty() ? null : text;
            }
            return String.valueOf(value);
        } catch (Exception e) {
            return null;
        }
    }
}
