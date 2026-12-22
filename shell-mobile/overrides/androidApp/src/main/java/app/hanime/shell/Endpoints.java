package app.hanime.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Live endpoints for the anime and film sources, from the repo's small JSON file:
 *
 * <pre>
 *   https://raw.githubusercontent.com/Comitz134/hanime-app/main/config/endpoints.json
 * </pre>
 *
 * Same shape and same merge rules as server/src/endpoints.mjs and the website
 * Worker's copy: anything missing or malformed keeps the bundled default, so a
 * broken file can only leave the app as it was. The last good answer is kept in
 * SharedPreferences and read at boot; {@link #warm} asks for a new one when that
 * answer is six hours old.
 */
final class Endpoints {

    private static final String TAG = "ShellEndpoints";
    private static final String PREFS = "sekai-endpoints";
    private static final String REMOTE =
            "https://raw.githubusercontent.com/Comitz134/hanime-app/main/config/endpoints.json";
    private static final long TTL_MS = 6 * 3600_000L;
    private static final long RETRY_MS = 10 * 60_000L;
    private static final int TIMEOUT_MS = 10_000;

    /** The same values as config/endpoints.json at the time of this release. */
    private static final String DEFAULTS_JSON = "{"
            + "\"updated\":\"2026-12-22\","
            + "\"lunarx\":{\"api\":\"https://api.lunarx.cz\",\"referer\":\"https://lunarx.lol/\"},"
            + "\"flixcloud\":{\"origin\":\"https://flixcloud.cc\",\"referer\":\"https://flixcloud.cc/\"},"
            + "\"vixsrc\":{\"origin\":\"https://vixsrc.to\"},"
            + "\"filmDoors\":["
            + "{\"id\":\"orion\",\"label\":\"Orion\",\"movie\":\"https://player.cinehd.tw/embed/movie/{id}?autoplay=1\",\"tv\":\"https://player.cinehd.tw/embed/tv/{id}/{season}/{episode}?autoplay=1\"},"
            + "{\"id\":\"max\",\"label\":\"Max\",\"movie\":\"https://ythd.org/embed/{id}\",\"tv\":\"https://ythd.org/embed/{id}/{season}-{episode}\"},"
            + "{\"id\":\"vidpro\",\"label\":\"Vidpro\",\"movie\":\"https://vixsrc.to/movie/{id}\",\"tv\":\"https://vixsrc.to/tv/{id}/{season}/{episode}\"},"
            + "{\"id\":\"v2\",\"label\":\"V2\",\"movie\":\"https://player2.vidplus.pro/embed/movie/{id}?autoplay=true\",\"tv\":\"https://player2.vidplus.pro/embed/tv/{id}/{season}/{episode}\"},"
            + "{\"id\":\"premium\",\"label\":\"Premium\",\"movie\":\"https://player.vidplus.pro/embed/movie/{id}?autoplay=true&download=true\",\"tv\":\"https://player.vidplus.pro/embed/tv/{id}/{season}/{episode}\"},"
            + "{\"id\":\"4k\",\"label\":\"4K\",\"movie\":\"https://player.videasy.to/movie/{id}\",\"tv\":\"https://player.videasy.to/tv/{id}/{season}/{episode}\"},"
            + "{\"id\":\"vidfast\",\"label\":\"Vidfast\",\"movie\":\"https://vidfast.vc/movie/{id}?autoplay=true\",\"tv\":\"https://vidfast.vc/tv/{id}/{season}/{episode}?autoplay=true\"}"
            + "]}";

    /** One film door: a label, and a URL template per kind. */
    static final class Door {
        final String id;
        final String label;
        final String movie;
        final String tv;

        Door(String id, String label, String movie, String tv) {
            this.id = id;
            this.label = label;
            this.movie = movie;
            this.tv = tv;
        }
    }

    private static volatile String lunarxApi;
    private static volatile String lunarxReferer;
    private static volatile String flixOrigin;
    private static volatile String flixReferer;
    private static volatile String vixOrigin;
    private static volatile String updated = "";
    private static volatile List<Door> doors;

    private static volatile boolean loaded;
    private static long lastAttempt;

    static {
        apply(defaults());
    }

    private Endpoints() {
    }

    // ---------------------------------------------------------------- values

    static String lunarx() {
        return lunarxApi;
    }

    static String lunarxReferer() {
        return lunarxReferer;
    }

    static String flixOrigin() {
        return flixOrigin;
    }

    static String flixReferer() {
        return flixReferer;
    }

    static String vixsrcOrigin() {
        return vixOrigin;
    }

    /** The config's own `updated` stamp, for the diagnostics copy. */
    static String updated() {
        return updated == null ? "" : updated;
    }

    static String vixsrcReferer() {
        return vixOrigin + "/";
    }

    static List<Door> filmDoors() {
        return doors;
    }

    /** The host of an origin URL, lower-case and without a leading www.; or null. */
    static String hostOf(String url) {
        if (url == null) return null;
        try {
            String host = new URL(url).getHost();
            if (host == null) return null;
            host = host.toLowerCase(Locale.ROOT);
            return host.startsWith("www.") ? host.substring(4) : host;
        } catch (Exception e) {
            return null;
        }
    }

    // ------------------------------------------------------------------ boot

    /** Read the cached answer (if any), then ask for a fresh one off the main thread. */
    static void warm(Context context) {
        if (context == null) return;
        final Context app = context.getApplicationContext();
        if (app == null) return;
        load(app);
        Thread thread = new Thread(() -> refresh(app), "sekai-endpoints");
        thread.setDaemon(true);
        thread.start();
    }

    private static synchronized void load(Context app) {
        if (loaded) return;
        loaded = true;
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String saved = prefs.getString("config", null);
        if (saved == null) return;
        try {
            apply(merge(new JSONObject(saved)));
        } catch (Exception e) {
            Log.i(TAG, "endpoints: cached config unreadable, using the bundled values");
        }
    }

    private static synchronized void refresh(Context app) {
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long at = prefs.getLong("at", 0L);
        if (now >= at && now - at < TTL_MS) return;
        if (now >= lastAttempt && now - lastAttempt < RETRY_MS) return;
        lastAttempt = now;
        try {
            JSONObject merged = merge(new JSONObject(httpGet(REMOTE)));
            apply(merged);
            prefs.edit().putString("config", merged.toString()).putLong("at", now).apply();
            Log.i(TAG, "endpoints: " + merged.optString("updated") + " from the remote file");
        } catch (Exception e) {
            Log.i(TAG, "endpoints: bundled/cached values (" + e.getMessage() + ")");
        }
    }

    // ----------------------------------------------------------------- merge

    private static final Pattern HTTPS = Pattern.compile("^https://[^\\s\"'<>]+$");

    private static JSONObject defaults() {
        try {
            return new JSONObject(DEFAULTS_JSON);
        } catch (Exception e) {
            throw new IllegalStateException("endpoints defaults are not JSON", e);
        }
    }

    private static String cleanUrl(Object value, boolean stripSlash) {
        if (!(value instanceof String)) return null;
        String text = ((String) value).trim();
        if (!HTTPS.matcher(text).find()) return null;
        try {
            new URL(text);
        } catch (Exception e) {
            return null;
        }
        return stripSlash ? text.replaceAll("/+$", "") : text;
    }

    private static JSONObject cleanDoor(JSONObject door) {
        if (door == null) return null;
        String id = door.optString("id", "").trim().toLowerCase(Locale.ROOT);
        String movie = cleanUrl(door.opt("movie"), false);
        String tv = cleanUrl(door.opt("tv"), false);
        if (id.isEmpty() || movie == null || tv == null) return null;
        if (!movie.contains("{id}") || !tv.contains("{id}")) return null;
        String label = door.optString("label", "").trim();
        if (label.isEmpty()) label = id;
        try {
            return new JSONObject()
                    .put("id", id)
                    .put("label", label)
                    .put("movie", movie)
                    .put("tv", tv);
        } catch (Exception e) {
            return null;
        }
    }

    /** Merge a remote answer over the bundled defaults. Never throws. */
    static JSONObject merge(JSONObject remote) {
        JSONObject base = defaults();
        if (remote == null) return base;
        try {
            JSONObject lx = new JSONObject(base.getJSONObject("lunarx").toString());
            JSONObject fl = new JSONObject(base.getJSONObject("flixcloud").toString());
            JSONObject vx = new JSONObject(base.getJSONObject("vixsrc").toString());
            JSONArray list = base.getJSONArray("filmDoors");

            String updated = remote.optString("updated", "").trim();
            if (!updated.isEmpty()) base.put("updated", updated);

            JSONObject rlx = remote.optJSONObject("lunarx");
            if (rlx != null) {
                String api = cleanUrl(rlx.opt("api"), true);
                if (api != null) lx.put("api", api);
                String referer = cleanUrl(rlx.opt("referer"), false);
                if (referer != null) lx.put("referer", referer);
            }
            JSONObject rfl = remote.optJSONObject("flixcloud");
            if (rfl != null) {
                String origin = cleanUrl(rfl.opt("origin"), true);
                if (origin != null) fl.put("origin", origin);
                String referer = cleanUrl(rfl.opt("referer"), false);
                if (referer != null) fl.put("referer", referer);
            }
            JSONObject rvx = remote.optJSONObject("vixsrc");
            if (rvx != null) {
                String origin = cleanUrl(rvx.opt("origin"), true);
                if (origin != null) vx.put("origin", origin);
            }
            JSONArray rdo = remote.optJSONArray("filmDoors");
            if (rdo != null) {
                JSONArray cleaned = new JSONArray();
                for (int i = 0; i < rdo.length(); i++) {
                    JSONObject door = cleanDoor(rdo.optJSONObject(i));
                    if (door != null) cleaned.put(door);
                }
                if (cleaned.length() > 0) list = cleaned;
            }
            base.put("lunarx", lx);
            base.put("flixcloud", fl);
            base.put("vixsrc", vx);
            base.put("filmDoors", list);
        } catch (Exception e) {
            return defaults();
        }
        return base;
    }

    /** Put a merged config into force. A config that does not parse changes nothing. */
    private static void apply(JSONObject cfg) {
        try {
            JSONObject lx = cfg.getJSONObject("lunarx");
            JSONObject fl = cfg.getJSONObject("flixcloud");
            JSONObject vx = cfg.getJSONObject("vixsrc");
            JSONArray list = cfg.getJSONArray("filmDoors");
            List<Door> next = new ArrayList<>();
            for (int i = 0; i < list.length(); i++) {
                JSONObject d = list.optJSONObject(i);
                if (d == null) continue;
                next.add(new Door(d.getString("id"), d.getString("label"), d.getString("movie"), d.getString("tv")));
            }
            if (next.isEmpty()) return;
            updated = cfg.optString("updated", "");
            lunarxApi = lx.getString("api");
            lunarxReferer = lx.getString("referer");
            flixOrigin = fl.getString("origin");
            flixReferer = fl.getString("referer");
            vixOrigin = vx.getString("origin");
            doors = next;
        } catch (Exception e) {
            Log.i(TAG, "endpoints: unreadable config, keeping the current values");
        }
    }

    private static String httpGet(String url) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(TIMEOUT_MS);
        conn.setReadTimeout(TIMEOUT_MS);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("accept", "application/json");
        conn.setRequestProperty("user-agent", "hanime-app-endpoints");
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) throw new IllegalStateException("endpoints HTTP " + code);
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 12);
                byte[] buffer = new byte[8192];
                int n;
                while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            conn.disconnect();
        }
    }
}
