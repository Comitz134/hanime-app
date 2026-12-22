package app.hanime.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * manga, straight from mangafire.to — the phone's side of the old web
 * client's `manga-api.js`, one endpoint per method of theirs.
 *
 * Their API is open to any caller, but its listing calls are signed: a `vrf`
 * token minted from the path and its canonical query. The token comes from
 * their own bundle, which only runs in a browser — [MangaSigner] runs it, this
 * class asks it, and nothing else here is special. What is signed and what is
 * sent have to be built from the same object (an extra key changes the token
 * and upstream answers 403 without saying which), so the signer answers with
 * both the query string and the token together.
 *
 * Reader pages are the one thing that cannot be handed to the UI as their own
 * URLs: their image CDN refuses a request whose referer is not the site, so the
 * bytes are fetched here — where the header can be set — and served from
 * loopback by `/manga/page`.
 */
final class Manga {

    private static final String TAG = "ShellManga";
    private static final String API = "https://mangafire.to/api/v2";
    private static final String SITE = "https://mangafire.to/";
    private static final String SITE_HOST = "mangafire.to";
    /** Hosts that have told us, by accepting a retry, which referer they want. */
    private static final Map<String, String> REFERERS = new ConcurrentHashMap<>();
    private static final int TIMEOUT_MS = 15_000;

    /**
     * How many times one upstream call is attempted, and how long it waits
     * between them. Three attempts over ~2.4 s: long enough to ride out the
     * resolver of a phone that has just woken up, short enough that a real
     * outage still reaches the reader as an error rather than a spinner.
     */
    private static final int NETWORK_ATTEMPTS = 3;
    private static final long NETWORK_RETRY_MS = 600L;

    private static final String PREFS = "sekai-manga";
    /** Positions kept before the oldest is forgotten. */
    private static final int POSITIONS = 60;

    /** Ceiling on the shelf of titles the reader added (see `library()`). */
    private static final int LIBRARY = 400;

    /**
     * Ceiling on the chapters one title can record as read.
     *
     * A number rather than no number because this is a preference file on a
     * phone, not a database: the set costs nothing at a few hundred entries and
     * should not be able to grow without a limit if something upstream ever
     * answers with nonsense.
     */
    private static final int READ_MARKS = 2000;

    private static Context application;
    private static MangaSigner signer;

    private Manga() {
    }

    static synchronized void ensure(Context context) {
        if (application == null) application = context.getApplicationContext();
        if (signer == null) signer = MangaSigner.ensure(context);
        // Sources are part of the manga area's state, not a separate service:
        // the built-in repository has to be installed before a search asks it
        // what it holds, and the signer only has to be up for Mangafire.
        MangaSources.ensure(context);
    }

    // ------------------------------------------------------------ their API

    /**
     * The seam the JVM tests replace; the app uses {@link HttpTransport}.
     *
     * It carries the whole request rather than a JSONObject, because what a
     * test has to see is the URL the route produced — the query string a
     * signing bundle mints and the API it is sent to are one thing, and a seam
     * that hid the URL could not pin the bug this exists for (see
     * `SearchQuery`).
     */
    interface Transport {
        /** One GET of a URL that already carries its own query; the answer back. */
        Reply get(String url) throws Exception;
    }

    /**
     * One answer from upstream as it came off the wire: a 200 in v2 is
     * encrypted bytes (`X-Enc: 1`, application/octet-stream) that only the
     * signer page can decode, while refusals stay plain JSON text.
     */
    static final class Reply {
        final byte[] bytes;
        final String contentType;
        final String xEnc;
        final String xBuild;

        Reply(byte[] bytes, String contentType, String xEnc, String xBuild) {
            this.bytes = bytes == null ? new byte[0] : bytes;
            this.contentType = contentType == null ? "" : contentType;
            this.xEnc = xEnc == null ? "" : xEnc;
            this.xBuild = xBuild == null ? "" : xBuild;
        }

        /** A plain JSON answer, as the JVM tests feed the seam. */
        static Reply text(String body) {
            return new Reply(body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8),
                    "application/json", "", "");
        }

        boolean encrypted() {
            return "1".equals(xEnc) || contentType.toLowerCase().contains("octet-stream");
        }

        String text() {
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }

    static Transport transport = new HttpTransport();

    /**
     * The catalogue's hosts through DoH when Android's own resolver refuses a
     * name, and through Android when it does not.
     *
     * On a network that hands the phone an IPv6-only address, Java's resolver
     * applies AI_ADDRCONFIG and turns a host that answers on IPv4 alone into
     * *no address associated with hostname* — while the browser and `ping`
     * still reach it, because they do not. MyAnimeList hit this first and the
     * relay looks its hosts up over DoH ([Mal.resolveOverDoh]); mangafire.to is
     * the same shape of failure, so it gets the same answer. The system is
     * always tried first: this only runs where the request would have failed.
     */
    static List<InetAddress> lookup(String hostname) throws UnknownHostException {
        UnknownHostException refused;
        try {
            return okhttp3.Dns.SYSTEM.lookup(hostname);
        } catch (UnknownHostException refusedBySystem) {
            refused = refusedBySystem;
            Log.w(TAG, "lookup " + hostname + " refused, trying DoH");
        }
        List<InetAddress> resolved = Mal.resolveOverDoh(hostname);
        if (!resolved.isEmpty()) return resolved;
        throw refused;
    }

    private static final okhttp3.OkHttpClient CLIENT = new okhttp3.OkHttpClient.Builder()
            .connectTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .readTimeout(TIMEOUT_MS, TimeUnit.MILLISECONDS)
            .dns(Manga::lookup)
            .build();

    /**
     * Upstream refused a call with a non-200 answer, and its body says why.
     *
     * The message stays `upstream HTTP <code>` so a screen never shows raw
     * upstream JSON; the body is kept beside it because `key_retired` is the
     * one refusal the app can repair on its own — the signer is for an old
     * site build and has to be fetched again (see MangaSigner.updateFromSite).
     */
    static final class Refusal extends IllegalStateException {
        final int code;
        final String body;

        Refusal(int code, String body) {
            super("upstream HTTP " + code);
            this.code = code;
            this.body = body == null ? "" : body;
        }

        boolean token() {
            return code == 401 || code == 403;
        }

        boolean retired() {
            return code == 403 && (body.contains("key_retired") || body.contains("out of date"));
        }
    }

    static final class HttpTransport implements Transport {
        @Override
        public Reply get(String url) throws Exception {
            // OkHttp rather than HttpURLConnection for one reason: it can be
            // handed a resolver. Everything about the request is the same —
            // the referer and user agent are what their edge checks.
            okhttp3.Request request = new okhttp3.Request.Builder()
                    .url(url)
                    .header("Accept", "application/json")
                    .header("Referer", SITE)
                    // The default `User-Agent: Java/21` is a thing their edge has
                    // never seen from a client of theirs; the fork already sends
                    // this one to hanime.
                    .header("User-Agent", Streams.USER_AGENT)
                    .build();
            Exception last = null;
            for (int attempt = 0; attempt < NETWORK_ATTEMPTS; attempt++) {
                if (attempt > 0) {
                    try {
                        Thread.sleep(NETWORK_RETRY_MS * attempt);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw last;
                    }
                }
                try {
                    try (okhttp3.Response response = CLIENT.newCall(request).execute()) {
                        if (response.code() != 200) {
                            String detail = "";
                            try {
                                if (response.body() != null) detail = response.body().string();
                            } catch (Exception ignored) {
                                detail = "";
                            }
                            if (detail.length() > 500) detail = detail.substring(0, 500);
                            throw new Refusal(response.code(), detail);
                        }
                        byte[] bytes = response.body() == null ? new byte[0] : response.body().bytes();
                        return new Reply(bytes, response.header("Content-Type"),
                                response.header("X-Enc"), response.header("X-Build"));
                    }
                } catch (UnknownHostException | java.net.ConnectException
                         | java.net.SocketTimeoutException network) {
                    // A phone that has just been handed a network — a restart, a
                    // Wi-Fi switch, the screen coming on — has the radio up before
                    // its resolver is, and the first lookup after that is the one
                    // that fails. One refused name is not a catalogue that is
                    // down, so the request is asked again before the reader is
                    // told anything.
                    last = network;
                    Log.w(TAG, "upstream " + url + " attempt " + (attempt + 1) + " of "
                            + NETWORK_ATTEMPTS + " failed: " + network.getClass().getName()
                            + ": " + network.getMessage());
                }
            }
            throw last;
        }
    }

    /**
     * One signed GET of their API, shaped as a JSONObject. The signer is given
     * a moment to boot on the first call; if it never does, the request is
     * still sent unsigned, because their own `403 Missing token.` is a clearer
     * failure than a timeout invented here — but that refusal is then not the
     * reader's answer either. A cold start on a slow phone spends well past the
     * first wait loading the signer's WebView, and the title screen used to say
     * *upstream HTTP 403* over a chapter list that was one second away. So a
     * token refusal on a request that went out unsigned gets one signed retry
     * once the signer is up; a refusal of a signed request is upstream's own
     * answer and is passed straight through.
     */
    private static JSONObject get(String path, JSONObject params) throws Exception {
        MangaSigner s = signer;
        if (s != null) s.awaitReady(6_000);

        String signed = s == null ? null : s.sign(path, params.toString());
        boolean refreshed = false;
        boolean retriedUnsigned = false;
        while (true) {
            String url = signed != null ? signed : unsignedUrl(path, encode(params));
            Log.d(TAG, (signed != null ? "signed" : "unsigned") + " GET " + url);
            try {
                return read(url, s);
            } catch (IllegalStateException refused) {
                if (s == null) throw refused;
                // The signer belongs to a site build mangafire.to has retired:
                // fetch the current chunks, check them, and sign again once.
                if (!refreshed && keyRetired(refused)) {
                    refreshed = true;
                    Log.i(TAG, "signer retired upstream; updating it from mangafire.to");
                    if (s.updateFromSite(true)) {
                        signed = s.sign(path, params.toString());
                        if (signed != null) continue;
                    }
                }
                // A cold start's unsigned request that only needed a token: wait
                // for the signer and ask once more, signed.
                if (signed == null && !retriedUnsigned && tokenRefusal(refused)) {
                    retriedUnsigned = true;
                    s.awaitReady(9_000);
                    signed = s.sign(path, params.toString());
                    if (signed != null) {
                        Log.i(TAG, "signed GET " + signed + " (after a token refusal)");
                        continue;
                    }
                }
                throw refused;
            }
        }
    }

    /** One GET, decrypted through the signer page when the answer is protected. */
    private static JSONObject read(String url, MangaSigner signer) throws Exception {
        Reply reply = transport.get(url);
        if (reply.encrypted()) {
            if (signer == null) throw new IllegalStateException("encrypted answer without a signer");
            JSONObject headers = new JSONObject()
                    .put("x-enc", reply.xEnc.isEmpty() ? "1" : reply.xEnc)
                    .put("content-type", reply.contentType.isEmpty()
                            ? "application/octet-stream" : reply.contentType);
            if (!reply.xBuild.isEmpty()) headers.put("x-build", reply.xBuild);
            String json = signer.decode(reply.bytes, headers.toString(), url);
            if (json == null) throw new IllegalStateException("could not decrypt the upstream answer");
            return new JSONObject(json);
        }
        String text = reply.text();
        return text.isEmpty() ? new JSONObject() : new JSONObject(text);
    }

    private static String unsignedUrl(String path, String qs) {
        return API + path + (qs.isEmpty() ? "" : "?" + qs);
    }

    /** Upstream's answer to a request that carried no token: not a refusal of the reader. */
    private static boolean tokenRefusal(IllegalStateException refused) {
        if (refused instanceof Refusal) return ((Refusal) refused).token();
        String text = refused.getMessage() == null ? "" : refused.getMessage();
        return text.contains("403") || text.contains("401");
    }

    /** Upstream's "this page is out of date": the signer is for a retired build. */
    private static boolean keyRetired(IllegalStateException refused) {
        return refused instanceof Refusal && ((Refusal) refused).retired();
    }

    /**
     * The query string the way axios serialises it — the shape the signer
     * canonicalises: `types[]=manga`, `order[chapter_updated_at]=desc`. Empty
     * values are dropped here, before signing, so the token and the URL agree.
     */
    private static String encode(JSONObject params) throws Exception {
        StringBuilder out = new StringBuilder();
        for (String key : keys(params)) {
            Object value = params.opt(key);
            if (value == null || value == JSONObject.NULL) continue;
            if (value instanceof JSONArray) {
                JSONArray list = (JSONArray) value;
                for (int i = 0; i < list.length(); i++) {
                    put(out, key + "[]", list.optString(i, ""));
                }
            } else if (value instanceof JSONObject) {
                JSONObject object = (JSONObject) value;
                for (String sub : keys(object)) put(out, key + "[" + sub + "]", object.optString(sub, ""));
            } else {
                String text = String.valueOf(value);
                if (text.isEmpty()) continue;
                put(out, key, text);
            }
        }
        return out.toString();
    }

    private static void put(StringBuilder out, String key, String value) throws Exception {
        if (out.length() > 0) out.append('&');
        out.append(URLEncoder.encode(key, "UTF-8")).append('=')
                .append(URLEncoder.encode(value, "UTF-8").replace("+", "%20"));
    }

    private static List<String> keys(JSONObject object) {
        List<String> out = new ArrayList<>();
        java.util.Iterator<String> it = object.keys();
        while (it.hasNext()) out.add(it.next());
        return out;
    }

    // --------------------------------------------------------------- shelves

    /**
     * The homepage shelf: trending titles, from the first source the reader
     * left on. No paging — one shelf, one answer.
     *
     * Not every source at once: a shelf is a mood, and interleaving five
     * catalogues into it is a list rather than a shelf. Search is where sources
     * mix, because there the reader named what they are looking for.
     */
    static JSONArray trending(int limit) throws Exception {
        MangaSources.Source primary = MangaSources.primary();
        if (primary == null) return new JSONArray();
        if (primary.isNative()) return trendingMangafire(limit);
        JSONObject answer = MangaSources.browse(primary, "", 1, limit, "", "", "");
        JSONArray items = answer.optJSONArray("items");
        JSONArray out = new JSONArray();
        if (items != null) {
            for (int i = 0; i < items.length() && i < limit; i++) out.put(items.get(i));
        }
        return out;
    }

    /** The built-in shelf, for as long as Mangafire is one of the sources. */
    private static JSONArray trendingMangafire(int limit) throws Exception {
        JSONObject body = get("/titles/top", new JSONObject()
                .put("page", 1).put("limit", limit));
        return shape(body.optJSONArray("data"));
    }

    /**
     * The parameters `/manga/search.json` is asking for, resolved once and held
     * in one object.
     *
     * `page` and `limit` in particular. The two were crossed here once — the
     * caller's limit was handed to upstream as the *page*, so every keyword
     * search asked for page 24 of page 24 and came back empty, which reads as a
     * catalogue with nothing in it rather than as a bug. The resolution lives
     * in one function so the JVM tests can hold it (`MangaRouteTest`), because
     * nothing about it needs a phone.
     */
    static final class SearchQuery {
        final String q;
        final int page;
        final int limit;
        final String type;
        final String status;
        final String genre;

        SearchQuery(String q, int page, int limit, String type, String status, String genre) {
            this.q = q;
            this.page = page;
            this.limit = limit;
            this.type = type;
            this.status = status;
            this.genre = genre;
        }
    }

    /** Rows a caller gets when it names none — the page size the app asks for. */
    static final int SEARCH_LIMIT = 24;
    /** A caller's page size is a hint, not an order. */
    private static final int SEARCH_LIMIT_MAX = 100;

    /** `/manga/search.json`'s own query, as the route reads it. */
    static SearchQuery searchQuery(Map<String, String> query) {
        int page = intOr(query.get("page"));
        int limit = intOr(query.get("limit"));
        return new SearchQuery(
                trim(query.get("q")),
                page <= 0 ? 1 : page,
                limit <= 0 ? SEARCH_LIMIT : Math.min(limit, SEARCH_LIMIT_MAX),
                trim(query.get("type")),
                trim(query.get("status")),
                trim(query.get("genre")));
    }

    /**
     * The same call, from the resolved parameters — what the route uses.
     *
     * A keyword asks every source the reader enabled and returns one
     * interleaved list, each card tagged with the catalogue it came from (see
     * [MangaSources.search]). A browse, with no keyword, stays with the first
     * source: "latest chapters" is one catalogue's ordering, and mixing several
     * makes it no catalogue's.
     */
    static JSONObject search(SearchQuery search) throws Exception {
        return MangaSources.search(search.q, search.page, search.limit,
                search.type, search.status, search.genre);
    }

    private static String trim(String value) {
        return value == null ? "" : value.trim();
    }

    private static int intOr(String value) {
        try {
            return Integer.parseInt(trim(value));
        } catch (Exception ignored) {
            return 0;
        }
    }

    /**
     * A wall-clock instant in milliseconds from a query value, or 0 for none.
     *
     * Not `intOr`: epoch milliseconds overflow an int, and a truncated stamp
     * parses as a number in 1970 rather than as a failure — an imported shelf's
     * order would disappear with nothing to show for it, which is precisely the
     * bug this exists to keep fixed.
     */
    static long atOr(String value) {
        try {
            return Long.parseLong(trim(value));
        } catch (Exception ignored) {
            return 0L;
        }
    }

    /**
     * Search and browse in one call: a keyword ranks by relevance, and the same
     * call without one is the catalogue ordered by the latest chapter update,
     * which is what their own browse page shows.
     */
    static JSONObject searchMangafire(String q, int page, int limit, String type, String status, String genre)
            throws Exception {
        JSONObject params = new JSONObject().put("page", page).put("limit", limit);
        if (q != null && !q.isEmpty()) {
            params.put("keyword", q);
        } else {
            params.put("order", new JSONObject().put("chapter_updated_at", "desc"));
        }
        if (type != null && !type.isEmpty()) params.put("types", new JSONArray().put(type));
        if (status != null && !status.isEmpty()) params.put("statuses", new JSONArray().put(status));
        if (genre != null && !genre.isEmpty()) params.put("genres_in", new JSONArray().put(genre));

        JSONObject body = get("/titles", params);
        return new JSONObject()
                .put("items", shape(body.optJSONArray("data")))
                .put("page", page)
                .put("hasNext", hasMore(body.optJSONObject("meta"), page));
    }

    /** One title: synopsis, genres, ratings — everything but the chapters. */
    static JSONObject detail(String hid) throws Exception {
        MangaSources.Route route = MangaSources.route(hid);
        if (!route.source.isNative()) {
            return MangaSources.jsTitle(route.source, route.raw);
        }
        hid = route.raw;
        JSONObject body = get("/titles/" + urlPart(hid), new JSONObject());
        JSONObject data = body.optJSONObject("data");
        return shapeTitle(data == null ? new JSONObject() : data, hid);
    }

    /**
     * The chapter list, newest first, paged at their maximum of 200 and walked
     * for long series. A title with no English translation answers empty for
     * `language=en`, and the same list unfiltered is still worth showing.
     */
    static JSONArray chapters(String hid) throws Exception {
        MangaSources.Route route = MangaSources.route(hid);
        if (!route.source.isNative()) {
            return MangaSources.jsChapters(route.source, route.raw);
        }
        hid = route.raw;
        String base = "/titles/" + urlPart(hid) + "/chapters";
        JSONArray items = new JSONArray();
        int page = 1;
        boolean more = true;
        while (more && page <= 5) {
            JSONObject body = get(base, new JSONObject()
                    .put("sort", "number").put("order", "desc")
                    .put("page", page).put("limit", 200).put("language", "en"));
            append(items, body.optJSONArray("data"));
            more = hasMore(body.optJSONObject("meta"), page);
            page += 1;
        }

        if (items.length() == 0) {
            JSONObject body = get(base, new JSONObject()
                    .put("sort", "number").put("order", "desc").put("page", 1).put("limit", 200));
            append(items, body.optJSONArray("data"));
        }
        return shapeChapters(items);
    }

    /** v2 pages with `meta.has_more`; the old `lastPage` is read if ever sent. */
    private static boolean hasMore(JSONObject meta, int page) {
        if (meta == null) return false;
        if (meta.has("has_more")) return meta.optBoolean("has_more", false);
        if (meta.has("hasMore")) return meta.optBoolean("hasMore", false);
        return page < meta.optInt("lastPage", page);
    }

    /**
     * A chapter's page addresses, as upstream lists them — the reading order.
     *
     * Separate from [pages] because downloading wants the addresses themselves:
     * the reader is handed loopback URLs it can load, while the downloader has
     * to fetch each page from upstream, where the referer can be set. Both walk
     * the same answer, in the same order.
     */
    static JSONArray pageUrls(String chapterId) throws Exception {
        MangaSources.Route route = MangaSources.route(chapterId);
        if (!route.source.isNative()) {
            return MangaSources.jsPageUrls(route.source, route.raw);
        }
        chapterId = route.raw;
        JSONObject body = get("/chapters/" + urlPart(chapterId), new JSONObject());
        JSONObject data = body.optJSONObject("data");
        JSONObject pages = data == null ? null : data.optJSONObject("pages");
        JSONArray raw = pages != null ? pages.optJSONArray("items")
                : (data == null ? null : data.optJSONArray("pages"));
        JSONArray out = new JSONArray();
        if (raw != null) {
            for (int i = 0; i < raw.length(); i++) {
                JSONObject page = raw.optJSONObject(i);
                String url = page == null ? "" : page.optString("url", "");
                if (url.isEmpty()) continue;
                out.put(url);
            }
        }
        return out;
    }

    /** A chapter's pages, as absolute loopback URLs the reader can load. */
    static JSONObject pages(String chapterId) throws Exception {
        JSONArray urls = pageUrls(chapterId);
        JSONArray out = new JSONArray();
        for (int i = 0; i < urls.length(); i++) {
            String url = urls.optString(i, "");
            if (url.isEmpty()) continue;
            out.put(new JSONObject().put("u", proxied(url)));
        }
        return new JSONObject().put("pages", out);
    }

    /** Types, statuses and genres with their upstream enum values. */
    static JSONObject filters() throws Exception {
        JSONObject body = get("/filter-options", new JSONObject());
        JSONObject data = body.optJSONObject("data");
        return data == null ? body : data;
    }

    // --------------------------------------------------------------- shaping

    /** Titles as the app's cards want them: one flat row per title. */
    private static JSONArray shape(JSONArray items) throws Exception {
        JSONArray out = new JSONArray();
        if (items == null) return out;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String hid = text(item, "hid");
            if (hid.isEmpty()) hid = text(item, "id");
            if (hid.isEmpty()) continue;
            out.put(shapeTitle(item, hid));
        }
        return out;
    }

    private static JSONObject shapeTitle(JSONObject item, String hid) throws Exception {
        JSONObject poster = item.optJSONObject("poster");
        String art = poster == null ? "" : first(poster, "medium", "large", "small", "original");
        if (art.isEmpty()) art = text(item, "poster");

        JSONObject out = new JSONObject()
                .put("id", hid)
                .put("title", text(item, "title"))
                .put("poster", art);
        String type = text(item, "type");
        if (!type.isEmpty()) out.put("type", type);
        String year = text(item, "year");
        if (!year.isEmpty()) out.put("year", year);
        String status = text(item, "status");
        if (!status.isEmpty()) out.put("status", status);
        // v2 spells the synopsis as HTML and keeps the rating in `rated_avg`.
        String description = text(item, "synopsis_html");
        if (description.isEmpty()) description = text(item, "description");
        if (!description.isEmpty()) out.put("description", strip(description));
        String rating = text(item, "rated_avg");
        if (rating.isEmpty()) {
            JSONObject score = item.optJSONObject("rating");
            if (score != null) rating = text(score, "average");
        }
        if (rating.isEmpty()) rating = text(item, "rating");
        if (rating.isEmpty()) rating = text(item, "score");
        if (!rating.isEmpty()) out.put("rating", rating);
        String mal = text(item, "mal_id");
        if (mal.isEmpty()) mal = text(item, "malId");
        if (!mal.isEmpty()) out.put("malId", mal);
        String latest = text(item, "latest_chapter");
        if (latest.isEmpty()) latest = text(item, "latestChapter");
        if (!latest.isEmpty()) out.put("latestChapter", latest);

        // v2 detail splits tags across genres, themes and demographics; all
        // are `{id, name}` objects, and the app only ever draws the name.
        JSONArray names = new JSONArray();
        collectTags(names, item.optJSONArray("genres"));
        collectTags(names, item.optJSONArray("themes"));
        collectTags(names, item.optJSONArray("demographics"));
        if (names.length() > 0) out.put("genres", names);
        return out;
    }

    private static void collectTags(JSONArray into, JSONArray tags) {
        if (tags == null) return;
        for (int i = 0; i < tags.length(); i++) {
            Object entry = tags.opt(i);
            String name = "";
            if (entry instanceof JSONObject) {
                JSONObject tag = (JSONObject) entry;
                name = text(tag, "name");
                if (name.isEmpty()) name = text(tag, "title");
            } else if (entry != null && entry != JSONObject.NULL) {
                name = String.valueOf(entry).trim();
            }
            if (!name.isEmpty()) into.put(name);
        }
    }

    private static JSONArray shapeChapters(JSONArray items) throws Exception {
        JSONArray out = new JSONArray();
        if (items == null) return out;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = text(item, "id");
            if (id.isEmpty()) continue;
            // `created` is when the chapter was posted, in epoch seconds — the
            // only fact the next-chapter estimate can read a rhythm from. The
            // display date (`at`) stays a string because it is drawn as one;
            // v2 sends epoch seconds there, so it is dated here.
            long created = stamp(item);
            out.put(new JSONObject()
                    .put("id", id)
                    .put("number", text(item, "number"))
                    .put("name", text(item, "name"))
                    .put("at", date(created))
                    .put("created", created));
        }
        return out;
    }

    /** Epoch seconds as the short date the chapter list draws, or "". */
    private static String date(long epochSeconds) {
        if (epochSeconds <= 0) return "";
        return new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
                .format(new java.util.Date(epochSeconds * 1000L));
    }

    private static String text(JSONObject object, String key) {
        if (object == null) return "";
        Object value = object.opt(key);
        if (value == null || value == JSONObject.NULL) return "";
        return String.valueOf(value);
    }

    /**
     * When a chapter went up, in epoch seconds, or 0.
     *
     * mangafire's listing mixes its spellings — `meta.lastPage` is camelCase and
     * the order it is asked for is `chapter_updated_at` — so both spellings of
     * the posting date are read rather than betting on one. A number is taken as
     * it is; a number written as a string is parsed; anything else (a null, an
     * ISO string this app has no parser for) stays 0, which is the estimate's
     * honest "not dated" rather than a wrong date.
     */
    private static long stamp(JSONObject item) {
        for (String key : new String[] {"createdAt", "created_at", "created", "updatedAt", "updated_at"}) {
            Object raw = item.opt(key);
            if (raw == null) continue;
            if (raw instanceof Number) {
                long value = ((Number) raw).longValue();
                if (value > 0) return value;
                continue;
            }
            try {
                long value = Long.parseLong(String.valueOf(raw).trim());
                if (value > 0) return value;
            } catch (NumberFormatException ignored) {
                // Not a stamp this reader understands; try the next spelling.
            }
        }
        return 0L;
    }

    private static String first(JSONObject object, String... keys) {
        for (String key : keys) {
            String value = text(object, key);
            if (!value.isEmpty()) return value;
        }
        return "";
    }

    private static String strip(String html) {
        return html.replaceAll("<[^>]+>", " ").replaceAll("\\s{2,}", " ").trim();
    }

    private static String urlPart(String value) throws Exception {
        return URLEncoder.encode(value, "UTF-8").replace("+", "%20");
    }

    private static void append(JSONArray into, JSONArray from) {
        if (from == null) return;
        for (int i = 0; i < from.length(); i++) into.put(from.opt(i));
    }

    /** A reader page as the reader loads it: through this server's own proxy. */
    static String proxied(String url) {
        try {
            return "http://127.0.0.1:" + SekaiServer.PORT + "/manga/page?u="
                    + URLEncoder.encode(url, "UTF-8");
        } catch (Exception e) {
            return url;
        }
    }

    // ---------------------------------------------------------- reader pages

    //
    // A bounded LRU rather than a growing map: a reader in one sitting crosses
    // hundreds of chapters, and the old 96 MB map kept the first pages it ever
    // fetched until the process died. Twenty-four megabytes holds the pages on
    // screen and a few chapters around them, and the eldest are dropped when a
    // new page arrives. Access order is what makes "eldest" the least recently
    // viewed page rather than the first one ever cached.
    private static final Map<String, Page> PAGES = new LinkedHashMap<>(32, 0.75f, true);
    private static final long PAGE_CACHE_BYTES = 24L * 1024 * 1024;
    private static long pageBytes;

    static final class Page {
        final byte[] body;
        final String contentType;

        Page(byte[] body, String contentType) {
            this.body = body;
            this.contentType = contentType;
        }
    }

    /** One page's bytes, with the referer their CDN insists on. */
    static Page image(String target) {
        return image(target, false);
    }

    /** One page's bytes, bypassing the page cache when [refresh] is true. */
    static Page image(String target, boolean refresh) {
        return fetch(target, true, refresh);
    }

    /**
     * One page's bytes, with the referer their CDN insists on. Cached by URL when
     * [keep] — a chapter is re-read more often than it is read, and a strip of
     * images is the one thing here whose absence is visible on screen.
     *
     * A download passes false: its pages are about to live on disk, and holding
     * every one of them in memory as well would evict the pages actually being
     * read on a long series.
     */
    static Page fetch(String target, boolean keep) {
        return fetch(target, keep, false);
    }

    private static Page fetch(String target, boolean keep, boolean refresh) {
        Page hit;
        if (keep && !refresh) {
            synchronized (PAGES) {
                hit = PAGES.get(target);
            }
            if (hit != null) return hit;
        }

        String host = hostOf(target);
        String referer = refererFor(host);
        PageResponse response = download(target, referer);

        // A host this build has never seen gets one retry with the site
        // referer when it answers 403, because that is the answer "no referer"
        // earns on their CDN. The answer is remembered per host, so a rename
        // costs one refused page rather than a black chapter.
        if (response.code == 403 && referer == null) {
            PageResponse retried = download(target, SITE);
            if (retried.code == 200) {
                REFERERS.put(host, SITE);
                Log.i(TAG, "page host " + host + " takes the site referer");
            }
            response = retried;
        }

        if (response.code != 200 || response.body == null || response.body.length == 0) {
            // A refresh that fails must not leave the old page behind as a
            // cache hit: the next normal open would show it again.
            if (keep && refresh) forgetPage(target);
            Log.w(TAG, "page failed: " + target + " HTTP " + response.code);
            return null;
        }

        byte[] body = response.body;
        Page page = new Page(
                body, response.type == null || response.type.isEmpty() ? "image/jpeg" : response.type);
        if (keep) rememberPage(target, page);
        return page;
    }

    /** Put one page in the LRU, dropping the least recently read until it fits. */
    private static void rememberPage(String target, Page page) {
        synchronized (PAGES) {
            Page previous = PAGES.remove(target);
            if (previous != null) pageBytes -= previous.body.length;
            if (page.body.length > PAGE_CACHE_BYTES) return;
            PAGES.put(target, page);
            pageBytes += page.body.length;
            Iterator<Map.Entry<String, Page>> eldest = PAGES.entrySet().iterator();
            while (pageBytes > PAGE_CACHE_BYTES && eldest.hasNext()) {
                Map.Entry<String, Page> entry = eldest.next();
                pageBytes -= entry.getValue().body.length;
                eldest.remove();
            }
        }
    }

    private static void forgetPage(String target) {
        synchronized (PAGES) {
            Page previous = PAGES.remove(target);
            if (previous != null) pageBytes -= previous.body.length;
        }
    }

    /** One page host's answer, usable or not. */
    private static final class PageResponse {
        final byte[] body;
        final String type;
        final int code;

        PageResponse(byte[] body, String type, int code) {
            this.body = body;
            this.type = type;
            this.code = code;
        }
    }

    /** Fetch one page's bytes, with the given referer when there is one. */
    private static PageResponse download(String target, String referer) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(30_000);
            if (referer != null) conn.setRequestProperty("Referer", referer);
            conn.setRequestProperty("Accept", "image/avif,image/webp,image/*,*/*;q=0.8");
            conn.setRequestProperty("User-Agent", Streams.USER_AGENT);
            try {
                int code = conn.getResponseCode();
                if (code != 200) return new PageResponse(null, null, code);
                String type = conn.getContentType();
                long expected = expectedLength(conn.getContentLengthLong(),
                        conn.getHeaderField("Content-Encoding"));
                try (InputStream in = conn.getInputStream()) {
                    byte[] body = readBytes(in);
                    if (!complete(body, expected)) {
                        Log.w(TAG, "page truncated: " + target + " got " + body.length
                                + (expected >= 0 ? " of " + expected : " bytes"));
                        return new PageResponse(null, null, -1);
                    }
                    return new PageResponse(body, type, code);
                }
            } finally {
                conn.disconnect();
            }
        } catch (UnknownHostException refused) {
            // A name the system resolver would not answer: the same fallback
            // the API uses, for the same reason (see [lookup]).
            try {
                okhttp3.Request.Builder request = new okhttp3.Request.Builder()
                        .url(target)
                        .header("Accept", "image/avif,image/webp,image/*,*/*;q=0.8")
                        .header("User-Agent", Streams.USER_AGENT);
                if (referer != null) request.header("Referer", referer);
                try (okhttp3.Response response = CLIENT.newCall(request.build()).execute()) {
                    if (!response.isSuccessful() || response.body() == null) {
                        return new PageResponse(null, null, response.code());
                    }
                    long expected = expectedLength(response.body().contentLength(),
                            response.header("Content-Encoding"));
                    byte[] body = response.body().bytes();
                    if (!complete(body, expected)) {
                        Log.w(TAG, "page truncated: " + target + " got " + body.length
                                + (expected >= 0 ? " of " + expected : " bytes"));
                        return new PageResponse(null, null, -1);
                    }
                    return new PageResponse(body, response.header("Content-Type"), response.code());
                }
            } catch (Exception failure) {
                Log.w(TAG, "page failed: " + target, failure);
                return new PageResponse(null, null, -1);
            }
        } catch (Exception e) {
            Log.w(TAG, "page failed: " + target, e);
            return new PageResponse(null, null, -1);
        }
    }

    /**
     * Which referer a page host wants, decided from the host itself.
     *
     * Their CDN is a family of numbered names (`mfcdn.to`, `mfcdn2.xyz`,
     * `pw6.mfcdn2.xyz`), and a substring test written against today's name is
     * how a whole chapter went black: the next rename answered 403 to every
     * page. The host is parsed into DNS labels here - their site and any
     * `mfcdn*` domain belong to mangafire, anything else gets no referer,
     * because a script source cannot say which site it is reading and inventing
     * one would be a lie another host might act on.
     */
    private static String refererFor(String host) {
        String learned = REFERERS.get(host);
        if (learned != null) return learned;
        return defaultReferer(host);
    }

    private static String defaultReferer(String host) {
        if (host == null || host.isEmpty()) return null;
        if (host.equals(SITE_HOST) || host.endsWith("." + SITE_HOST)) return SITE;
        for (String label : host.split("\\.")) {
            if (label.startsWith("mfcdn")) return SITE;
        }
        return null;
    }

    /** The URL's host, lowercased and without a trailing dot, or empty. */
    private static String hostOf(String url) {
        try {
            String host = new URL(url).getHost();
            if (host == null) return "";
            host = host.toLowerCase(java.util.Locale.ROOT);
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            return host;
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------- positions

    /**
     * Where each title was left. A phone closes apps without warning, so a
     * position is written as the reader turns a page rather than when a chapter
     * ends — the cost of a write is a few hundred bytes of preferences.
     */
    static JSONArray positions() {
        JSONArray out = new JSONArray();
        SharedPreferences prefs = prefs();
        if (prefs == null) return out;

        List<JSONObject> rows = new ArrayList<>();
        for (String hid : prefs.getStringSet("hids", new java.util.HashSet<>())) {
            String raw = prefs.getString("hid:" + hid, null);
            if (raw == null) continue;
            try {
                rows.add(new JSONObject(raw));
            } catch (Exception ignored) {
                // A row that will not parse is a row nobody can use.
            }
        }
        rows.sort((a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        for (JSONObject row : rows) out.put(row);
        return out;
    }

    /** Record the reader's place in one title, and forget the oldest past sixty. */
    static void savePosition(JSONObject row) {
        SharedPreferences prefs = prefs();
        if (prefs == null) return;
        String hid = row.optString("id", "");
        if (hid.isEmpty()) return;

        java.util.Set<String> hids = new java.util.HashSet<>(prefs.getStringSet("hids", new java.util.HashSet<>()));
        hids.add(hid);

        SharedPreferences.Editor edit = prefs.edit().putString("hid:" + hid, row.toString());
        // The shelf remembers when this title was last read, so that it can be
        // ordered by that without re-reading every position. The stamp is the
        // position's own: the reader turning a page (now), or an import writing
        // the chapter MyAnimeList says was read (the account's own time).
        // The shelf follows a page turning and an import (both carry a moment
        // worth keeping) but not a tracker sync: that one copies the *account's*
        // order of reading, and stamping it now would make every title in the
        // walk look read at the moment the walk ran — the ordering bug this
        // whole change exists for, reintroduced by its own repair button. The
        // caller says so with `quiet`, which is not part of the stored row.
        long readAt = row.optLong("at", System.currentTimeMillis());
        boolean quiet = !row.optString("quiet", "").isEmpty();
        row.remove("quiet");
        String shelved = prefs.getString("lib:" + hid, null);
        if (shelved != null && !quiet) {
            try {
                JSONObject row2 = new JSONObject(shelved);
                row2.put("read", Math.max(readAt, row2.optLong("read", 0)));
                edit.putString("lib:" + hid, row2.toString());
            } catch (Exception ignored) {
                // An unreadable shelf row is replaced the next time it is added.
            }
        }
        if (hids.size() > POSITIONS) {
            JSONArray rows = positions();
            // The row being written is not in `rows` yet, so the tail is cut one
            // short of the cap: the write is what fills the last slot.
            for (int i = POSITIONS - 1; i < rows.length(); i++) {
                JSONObject old = rows.optJSONObject(i);
                String gone = old == null ? "" : old.optString("id", "");
                if (gone.isEmpty()) continue;
                hids.remove(gone);
                edit.remove("hid:" + gone);
            }
        }
        edit.putStringSet("hids", hids).apply();
    }

    // ------------------------------------------------------------ read marks

    /**
     * Which chapters of a title the reader has actually put on screen.
     *
     * A position is where the reader *is*, and one position implies every
     * chapter below it — true of someone reading forward from the old end, and
     * wrong for someone who jumps: open chapter 40 of a hundred and a boundary
     * calls sixty chapters read, thirty-nine of which were never opened. That
     * arithmetic is what the title page's fraction, its bar and the *read* ink
     * on the list are drawn from, so a wrong boundary is a wrong answer in the
     * one place a reader looks to find out how far along they are.
     *
     * This is the record that replaces the inference. What is stored is the set
     * of chapter **numbers**, not chapter ids, because a number is what
     * survives the duplicate rule (two rows, one number), what a tracker
     * speaks, and what upstream re-issues ids around. A mark for a chapter the
     * catalogue no longer lists simply stops matching anything.
     */
    static java.util.Set<String> readMarks(String hid) {
        java.util.Set<String> out = new java.util.HashSet<>();
        SharedPreferences prefs = prefs();
        if (prefs == null || hid.isEmpty()) return out;
        out.addAll(prefs.getStringSet("read:" + hid, new java.util.HashSet<>()));
        return out;
    }

    /**
     * Write down that one or more chapters of [hid] have been read.
     *
     * [onlyIfEmpty] is the one-time migration: a title that was read before
     * this record existed has a position and no marks, so the caller offers the
     * chapters the old boundary rule claimed. It must not run over a record
     * that already exists — that record is the reader's own history, and a
     * boundary recomputed from the last position would overwrite it with a
     * guess on every visit.
     *
     * Nothing here touches the position or the shelf: a read is a fact about a
     * chapter, and moving the reader's place is a different fact written by a
     * different call.
     */
    static void markRead(String hid, java.util.Collection<String> numbers, boolean onlyIfEmpty) {
        SharedPreferences prefs = prefs();
        if (prefs == null || hid.isEmpty() || numbers == null) return;

        java.util.Set<String> marks = readMarks(hid);
        if (onlyIfEmpty && !marks.isEmpty()) return;

        java.util.Set<String> hids = new java.util.HashSet<>(
                prefs.getStringSet("readhids", new java.util.HashSet<>()));
        java.util.Set<String> next = withMarks(marks, numbers, READ_MARKS);
        boolean added = next.size() != marks.size();
        marks = next;
        if (!added) {
            // Still remember that this title has a record, so that the
            // migration does not offer the same seed on the next visit — an
            // empty record and no record are different answers.
            if (!hids.contains(hid)) {
                hids.add(hid);
                prefs.edit().putStringSet("readhids", hids).apply();
            }
            return;
        }
        hids.add(hid);
        prefs.edit()
                .putStringSet("read:" + hid, marks)
                .putStringSet("readhids", hids)
                .apply();
    }

    /**
     * The record after offering these chapters, without touching storage.
     *
     * The rule a record has to keep, and the reason this is a function rather
     * than a loop inside a write: a mark is a *trimmed number* and never a
     * blank, the set is bounded so a nonsense answer cannot grow a preference
     * file without limit, and offering the same chapter twice is offering it
     * once. A blank is skipped rather than stored because every nameless extra
     * would collide into one mark and claim a chapter nobody read.
     */
    static java.util.Set<String> withMarks(
            java.util.Set<String> marks, java.util.Collection<String> offered, int cap) {
        java.util.Set<String> out = new java.util.HashSet<>(
                marks == null ? java.util.Collections.emptySet() : marks);
        if (offered == null) return out;
        for (String raw : offered) {
            if (out.size() >= cap) break;
            String number = raw == null ? "" : raw.trim();
            if (number.isEmpty()) continue;
            out.add(number);
        }
        return out;
    }

    /** One chapter read, the shape the reader itself calls. */
    static void markRead(String hid, String number) {
        if (number == null || number.trim().isEmpty()) return;
        markRead(hid, java.util.Collections.singletonList(number), false);
    }

    /**
     * Every title's marks, for a caller that wants more than one title.
     *
     * The app asks about one title at a time (the one whose chapter list is on
     * screen); this exists so an import or a diagnostic can see the whole
     * record in one request rather than a hundred.
     */
    static JSONArray allReadMarks() {
        JSONArray out = new JSONArray();
        SharedPreferences prefs = prefs();
        if (prefs == null) return out;
        for (String hid : prefs.getStringSet("readhids", new java.util.HashSet<>())) {
            JSONArray numbers = new JSONArray();
            List<String> sorted = new ArrayList<>(readMarks(hid));
            java.util.Collections.sort(sorted);
            for (String number : sorted) numbers.put(number);
            try {
                out.put(new JSONObject().put("id", hid).put("chapters", numbers));
            } catch (Exception ignored) {
                // A row that will not build is a row nobody can use.
            }
        }
        return out;
    }

    // --------------------------------------------------------------- library

    /**
     * The titles the reader put on their shelf.
     *
     * A position is where a title was left; the library is whether the title is
     * wanted at all. They are kept apart on purpose — a position is written by
     * the reader turning pages and nothing else, while the shelf changes when
     * the reader says so (or when a MyAnimeList list is imported). The two meet
     * here: a row carries its position when there is one, so the shelf can show
     * "Ch. 12" on the titles that have been read and nothing on the ones that
     * have not.
     */
    static JSONArray library() {
        JSONArray out = new JSONArray();
        SharedPreferences prefs = prefs();
        if (prefs == null) return out;
        migrateChapterCounts(prefs);

        Map<String, JSONObject> where = new HashMap<>();
        JSONArray read = positions();
        for (int i = 0; i < read.length(); i++) {
            JSONObject row = read.optJSONObject(i);
            if (row != null) where.put(row.optString("id", ""), row);
        }

        List<JSONObject> rows = new ArrayList<>();
        for (String hid : prefs.getStringSet("libhids", new java.util.HashSet<>())) {
            String raw = prefs.getString("lib:" + hid, null);
            if (raw == null) continue;
            try {
                JSONObject row = new JSONObject(raw);
                JSONObject at = where.get(hid);
                if (at != null) {
                    row.put("chapter", at.optString("chapter", ""));
                    row.put("number", at.optString("number", ""));
                    row.put("page", at.optInt("page", 0));
                }
                // Last read is the shelf's own stamp, not the position's: a
                // position is also written *by an import* (to make "Ch. 41"
                // appear), and one stamped now made every imported title look
                // read at import time — which is exactly how a shelf ends up
                // ordered by when it was imported. `savePosition` keeps this
                // stamp current when a page actually turns, and the import
                // passes MyAnimeList's own `updated_at` when it writes one.
                //
                // No fallback to the position's stamp: for a shelf brought over
                // from MyAnimeList those positions were written *by the import*,
                // so falling back to them is what made "last read" mean "when
                // the import ran". A row with no stamp is a row nobody has read
                // here, and it sorts after the ones that have.
                rows.add(row);
            } catch (Exception ignored) {
                // A row that will not parse is a row nobody can use.
            }
        }
        rows.sort((a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        for (JSONObject row : rows) out.put(row);
        return out;
    }

    /** Put one title on the shelf. Adding a title already there is a no-op. */
    static void addToLibrary(JSONObject row) {
        SharedPreferences prefs = prefs();
        if (prefs == null) return;
        String hid = row.optString("id", "");
        if (hid.isEmpty()) return;

        // A shelf that only grows is a preferences file that grows: the oldest
        // row goes once the ceiling is reached, exactly as a position does.
        java.util.Set<String> hids = new java.util.HashSet<>(
                prefs.getStringSet("libhids", new java.util.HashSet<>()));
        hids.add(hid);
        JSONObject stored = row;
        if (hids.size() > LIBRARY) {
            JSONArray rows = library();
            for (int i = LIBRARY - 1; i < rows.length(); i++) {
                JSONObject old = rows.optJSONObject(i);
                String gone = old == null ? "" : old.optString("id", "");
                if (gone.isEmpty()) continue;
                hids.remove(gone);
                prefs.edit().remove("lib:" + gone).apply();
            }
        }
        // A title already on the shelf keeps the moment it was added: re-adding
        // it (an import over a title read yesterday) must not reshuffle.
        String existing = prefs.getString("lib:" + hid, null);
        if (existing != null) {
            try {
                JSONObject kept = new JSONObject(existing);
                stored.put("at", kept.optLong("at", row.optLong("at")));
                // The moment of last read *is* refreshed, unlike the moment of
                // adding, and the import's value wins rather than the newer of
                // the two. A re-import is the only way to correct a stamp this
                // app wrote wrongly (a tracker sync stamping "now" did exactly
                // that once), and `max` could never move a stamp backwards. The
                // account is the source of truth for when a title was last read
                // — the app writes every chapter it sees to it — so its word
                // replaces the local guess.
                long imported = row.optLong("read", 0);
                if (imported > 0) stored.put("read", imported);
                else stored.put("read", kept.optLong("read", 0));
                // The account's id outlives the row it was matched by: a second
                // import must not have to match the same title by name again.
                long importedMal = row.optLong("mal", 0);
                if (importedMal > 0) stored.put("mal", importedMal);
                else if (kept.optLong("mal", 0) > 0) stored.put("mal", kept.optLong("mal", 0));
                // A length already counted is kept across a re-add: an import
                // that puts a title back on the shelf knows nothing about the
                // chapter list, and dropping the count would make the row fall
                // back to "Ch. 12" until it is opened again.
                if (row.optInt("chapters", 0) <= 0 && kept.optInt("chapters", 0) > 0) {
                    stored.put("chapters", kept.optInt("chapters", 0));
                }
            } catch (Exception ignored) {
                // Unreadable is as good as absent: the new row replaces it.
            }
        }
        prefs.edit()
                .putStringSet("libhids", hids)
                .putString("lib:" + hid, stored.toString())
                .apply();
    }

    /**
     * Drop lengths written under the old rule, once per install.
     *
     * A row's `chapters` used to be the number of rows in the chapter list. It
     * is now the highest whole chapter number, because a catalogue that lists
     * `167.1` and `167.2` did not turn chapter 167 into three chapters — and
     * both are an int, so a stored number cannot say which rule wrote it. Rather
     * than let every existing shelf read "of 169" until each title is opened
     * again, the stored lengths are forgotten here and refilled by the shelf's
     * own pass, fifteen rows at a time. A title nobody opens for a while shows
     * "Ch. 12" without a denominator, which is honest; the old number was not.
     */
    private static void migrateChapterCounts(SharedPreferences prefs) {
        if (prefs.getInt("countsVersion", 0) >= 2) return;
        SharedPreferences.Editor edit = prefs.edit();
        java.util.Set<String> hids = new java.util.HashSet<>(
                prefs.getStringSet("libhids", new java.util.HashSet<>()));
        for (String hid : hids) {
            String raw = prefs.getString("lib:" + hid, null);
            if (raw == null) continue;
            try {
                JSONObject row = new JSONObject(raw);
                if (!row.has("chapters")) continue;
                row.remove("chapters");
                edit.putString("lib:" + hid, row.toString());
            } catch (Exception ignored) {
                // A row that will not parse has no length worth keeping anyway.
            }
        }
        edit.putInt("countsVersion", 2).apply();
    }

    /**
     * How long a title's series is, as the app worked it out from its chapters.
     *
     * The length belongs to the row rather than being fetched with the shelf:
     * the shelf has no business calling upstream for a hundred titles every time
     * the Library tab opens. The app sends it once it has read the chapter list —
     * which it already does to open a title — and this remembers it only for a
     * title that is on the shelf: stamping a length onto a title nobody kept
     * would be the shelf growing behind the reader's back.
     *
     * The number is the highest whole chapter number, not the number of rows:
     * see `mangaChapterTotal` on the Kotlin side.
     */
    static void setLibrarySize(String hid, int chapters) {
        SharedPreferences prefs = prefs();
        if (prefs == null || hid.isEmpty() || chapters <= 0) return;
        String raw = prefs.getString("lib:" + hid, null);
        if (raw == null) return;
        try {
            JSONObject row = new JSONObject(raw);
            if (row.optInt("chapters", 0) == chapters) return;
            row.put("chapters", chapters);
            prefs.edit().putString("lib:" + hid, row.toString()).apply();
        } catch (Exception ignored) {
            // A row that will not parse is one no count can be added to.
        }
    }

    /** Take one title off the shelf. Its position, if any, stays where it was. */
    static void removeFromLibrary(String hid) {
        SharedPreferences prefs = prefs();
        if (prefs == null || hid.isEmpty()) return;
        java.util.Set<String> hids = new java.util.HashSet<>(
                prefs.getStringSet("libhids", new java.util.HashSet<>()));
        hids.remove(hid);
        prefs.edit().putStringSet("libhids", hids).remove("lib:" + hid).apply();
    }

    /**
     * The reader's own panel, as one object.
     *
     * Stored as a single string rather than a preference per switch: the panel
     * is the app's, its shape belongs to the reader screen instead of this
     * file, and adding a control later must not need another key here. An empty
     * object is a phone that has never opened the panel, which is what lets the
     * Kotlin side keep its own defaults.
     */
    static JSONObject readerPrefs() {
        SharedPreferences prefs = prefs();
        String stored = prefs == null ? "" : prefs.getString("readerPrefs", "");
        if (stored == null || stored.isEmpty()) return new JSONObject();
        try {
            return new JSONObject(stored);
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    /** Write the panel back, and answer with what the app now holds. */
    static JSONObject saveReaderPrefs(JSONObject panel) {
        SharedPreferences prefs = prefs();
        if (prefs != null && panel != null) {
            prefs.edit().putString("readerPrefs", panel.toString()).apply();
        }
        return readerPrefs();
    }

    private static SharedPreferences prefs() {
        Context context = application;
        return context == null ? null : context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ------------------------------------------------------------------ io

    private static String readAll(InputStream in) throws Exception {
        return new String(readBytes(in), StandardCharsets.UTF_8);
    }

    private static byte[] readBytes(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 16);
        byte[] buffer = new byte[32 * 1024];
        int n;
        while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
        return out.toByteArray();
    }

    /**
     * Whether a page arrived whole. A short body under a bad connection used to
     * be sent on as if it were a complete image, and cached; checking the
     * Content-Length (when upstream sent one) keeps a clipped page from being
     * shown or remembered.
     */
    private static boolean complete(byte[] body, long expected) {
        if (body == null || body.length == 0) return false;
        return expected < 0 || body.length == expected;
    }

    /**
     * The byte count to hold a decoded body to. A compressed response declares
     * the compressed size, while the stream hands back the decoded bytes, so
     * that header cannot be compared with the body length.
     */
    private static long expectedLength(long declared, String encoding) {
        if (encoding == null || encoding.isEmpty() || "identity".equalsIgnoreCase(encoding)) {
            return declared;
        }
        return -1;
    }
}
