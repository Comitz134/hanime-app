package app.hanime.shell;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Anime episodes kept on the phone, for watching without a connection.
 *
 * An episode reaches the player as an HLS chain behind the relay, so it cannot
 * be saved with a plain file download. This walks the same chain the relay
 * serves — the provider's resolved playlist, its master's first variant, every
 * segment — and fuses the segments into one MPEG-TS file under the app's own
 * files directory. Segments that arrive sealed (flixcloud) or encrypted
 * (AES-128) are opened on the way in, so what lands on disk is plain video the
 * player reads itself through a `file://` URL.
 *
 * The saved episode is offered as an "Offline" stream by the addon
 * (SekaiServer.animeStreams) before any network source, so the episode plays
 * from the phone even in airplane mode. One worker downloads in queue order,
 * the way the manga store does; a failed download keeps its row with the reason
 * it failed, and asking again retries it.
 */
final class AnimeOffline {

    private static final String TAG = "ShellAnimeOffline";
    static final String QUEUED = "queued";
    static final String RUNNING = "downloading";
    static final String DOWNLOADED = "downloaded";
    static final String FAILED = "failed";

    private static final String INDEX = "index.json";
    /** A ceiling, not an expectation: a nonsense playlist must not fill the phone. */
    private static final int SEGMENTS_MAX = 5000;
    private static final long BYTES_MAX = 4L * 1024 * 1024 * 1024;
    /** How many master-playlist hops are followed before the chain is called broken. */
    private static final int PLAYLIST_DEPTH = 4;

    private static final Pattern URI_ATTR = Pattern.compile("URI=\"([^\"]+)\"");

    private static Context application;
    private static File root;
    private static Map<String, Item> items;
    private static final Map<String, Job> JOBS = new LinkedHashMap<>();
    private static final LinkedBlockingQueue<Job> QUEUE = new LinkedBlockingQueue<>();
    private static Thread worker;

    private AnimeOffline() {
    }

    static synchronized void ensure(Context context) {
        if (application == null && context != null) {
            application = context.getApplicationContext();
            root = new File(application.getFilesDir(), "anime-offline");
            load();
        }
        if (worker == null) {
            worker = new Thread(new Runnable() {
                @Override
                public void run() {
                    while (true) {
                        try {
                            Job job = QUEUE.take();
                            if (!job.cancelled) runJob(job);
                        } catch (InterruptedException stopped) {
                            return;
                        } catch (Exception unexpected) {
                            Log.w(TAG, "download worker", unexpected);
                        }
                    }
                }
            }, "anime-download");
            worker.setDaemon(true);
            worker.start();
        }
    }

    // ---------------------------------------------------------------- queue

    /**
     * Ask for one episode to be kept. Answered with the state it is now in:
     * `downloaded` for one already here, `queued` for one just added, and
     * `downloading` for one already on its way. A failed episode is queued
     * again, which is what makes tapping a failed row a retry.
     */
    static synchronized String queue(String anime, int ep, String title, String episode) {
        String key = safe(anime);
        if (key.isEmpty() || ep <= 0) return FAILED;
        load();
        String id = idOf(key, ep);
        if (items != null && items.containsKey(id)) return DOWNLOADED;

        Job existing = JOBS.get(id);
        if (existing != null) {
            if (QUEUED.equals(existing.state) || RUNNING.equals(existing.state)) {
                return existing.state;
            }
            existing.cancelled = true;
            JOBS.remove(id);
        }

        Job job = new Job(id, key, ep, text(title), text(episode));
        JOBS.put(id, job);
        QUEUE.add(job);
        return QUEUED;
    }

    /** Forget one episode and its file. Queued work for it is cancelled. */
    static synchronized boolean remove(String id) {
        load();
        String key = text(id);
        if (key.isEmpty()) return false;
        Job waiting = JOBS.remove(key);
        if (waiting != null) waiting.cancelled = true;
        Item saved = items == null ? null : items.remove(key);
        if (saved == null) return waiting != null;
        delete(new File(root, saved.id + ".ts"));
        saveIndex();
        return true;
    }

    // --------------------------------------------------------------- answers

    /** The saved episodes and the queue, as the Downloads screen draws them. */
    static synchronized JSONObject index() {
        load();
        JSONArray rows = new JSONArray();
        int active = 0;
        long totalBytes = 0;
        try {
            for (Job job : JOBS.values()) {
                JSONObject row = new JSONObject()
                        .put("id", job.id)
                        .put("anime", job.anime)
                        .put("ep", job.ep)
                        .put("title", job.title)
                        .put("episode", job.episode)
                        .put("provider", job.provider)
                        .put("state", job.state)
                        .put("done", job.done)
                        .put("total", job.total)
                        .put("bytes", job.bytes)
                        .put("saved", job.at);
                if (job.error != null && !job.error.isEmpty()) row.put("message", job.error);
                rows.put(row);
                if (QUEUED.equals(job.state) || RUNNING.equals(job.state)) active++;
            }
            if (items != null) {
                for (Item item : items.values()) {
                    rows.put(new JSONObject()
                            .put("id", item.id)
                            .put("anime", item.anime)
                            .put("ep", item.ep)
                            .put("title", item.title)
                            .put("episode", item.episode)
                            .put("provider", item.provider)
                            .put("state", DOWNLOADED)
                            .put("done", 1)
                            .put("total", 1)
                            .put("bytes", item.bytes)
                            .put("saved", item.at));
                    totalBytes += item.bytes;
                }
            }
        } catch (JSONException impossible) {
            // Strings and numbers only: this cannot happen.
        }
        JSONObject out = new JSONObject();
        try {
            out.put("items", rows);
            out.put("active", active);
            out.put("bytes", totalBytes);
        } catch (JSONException impossible) {
            // As above.
        }
        return out;
    }

    /** The addon stream for one saved episode, or null when it is not on this phone. */
    static synchronized JSONObject stream(String anime, int ep) {
        load();
        String key = safe(anime);
        if (key.isEmpty() || ep <= 0) return null;
        String id = idOf(key, ep);
        Item saved = items == null ? null : items.get(id);
        if (saved == null) return null;
        File file = new File(root, id + ".ts");
        if (!file.isFile() || file.length() <= 0) return null;
        try {
            return new JSONObject()
                    .put("name", "Offline")
                    .put("title", saved.episode.isEmpty() ? "Episode " + ep : saved.episode)
                    .put("description", "Saved on this phone")
                    .put("url", "file://" + file.getAbsolutePath());
        } catch (JSONException impossible) {
            return null;
        }
    }

    // ------------------------------------------------------------- internals

    private static void runJob(Job job) {
        job.state = RUNNING;
        File part = new File(root, job.id + ".ts.part");
        String lastError = "No source could be saved.";
        try {
            if (!root.isDirectory() && !root.mkdirs()) {
                throw new IllegalStateException("The phone would not make room for the episode.");
            }
            List<SekaiServer.InApp> candidates = SekaiServer.animeCandidates(job.anime, job.ep, null);
            if (candidates.isEmpty()) {
                throw new IllegalStateException("No source for this episode answered.");
            }
            for (SekaiServer.InApp candidate : candidates) {
                if (job.cancelled) return;
                job.provider = candidate.label;
                try {
                    save(candidate, part, job);
                    if (job.cancelled) {
                        delete(part);
                        return;
                    }
                    File target = new File(root, job.id + ".ts");
                    delete(target);
                    if (!part.renameTo(target)) {
                        throw new IllegalStateException("The phone would not store the episode.");
                    }
                    synchronized (AnimeOffline.class) {
                        Item item = new Item(job.id, job.anime, job.ep, job.title, job.episode,
                                job.provider, target.length(), System.currentTimeMillis());
                        items.put(item.id, item);
                        saveIndex();
                        job.bytes = item.bytes;
                        job.state = DOWNLOADED;
                        JOBS.remove(job.id);
                    }
                    return;
                } catch (Exception failed) {
                    delete(part);
                    lastError = failed.getMessage() == null ? "The source stopped sending." : failed.getMessage();
                    Log.w(TAG, "source " + candidate.label + " failed for " + job.id, failed);
                }
            }
            throw new IllegalStateException(lastError);
        } catch (Exception e) {
            delete(part);
            job.state = FAILED;
            job.error = e.getMessage() == null ? "The download failed." : e.getMessage();
            Log.w(TAG, "download " + job.id + " failed", e);
        }
    }

    /**
     * Follow one candidate's playlist chain, fetch every segment, and write the
     * fused video into [part]. Throws with a sentence the Downloads screen can
     * show when the source cannot be saved whole.
     */
    private static void save(SekaiServer.InApp candidate, File part, Job job) throws Exception {
        HlsRelay.Link link = new HlsRelay.Link(candidate.playlist, candidate.referer, candidate.origin, candidate.key);
        String media = null;
        for (int depth = 0; depth < PLAYLIST_DEPTH; depth++) {
            byte[] body = HlsRelay.body(link);
            if (body == null) throw new IllegalStateException("The playlist did not answer.");
            String playlist = HlsRelay.playlistBody(body, link);
            if (playlist == null) throw new IllegalStateException("That source did not send a playlist.");
            String variant = HlsRelay.firstVariant(playlist, link.url);
            if (variant == null) {
                media = playlist;
                break;
            }
            link = HlsRelay.follow(variant, link);
        }
        if (media == null) throw new IllegalStateException("The playlist nested too deep.");
        if (media.contains("#EXT-X-MAP")) {
            throw new IllegalStateException("That source uses a format this phone cannot keep.");
        }

        List<String> lines = Arrays.asList(media.split("\r?\n", -1));
        int count = 0;
        for (String raw : lines) {
            String line = raw.trim();
            if (!line.isEmpty() && !line.startsWith("#")) count++;
        }
        if (count == 0) throw new IllegalStateException("That playlist had no video to save.");
        if (count > SEGMENTS_MAX) {
            throw new IllegalStateException("This episode is longer than a phone should keep.");
        }

        job.total = count;
        job.done = 0;
        job.bytes = 0;

        byte[] aesKey = null;
        byte[] iv = null;
        int index = 0;
        try (FileOutputStream out = new FileOutputStream(part)) {
            for (String raw : lines) {
                String line = raw.trim();
                if (line.startsWith("#EXT-X-KEY")) {
                    String method = attribute(line, "METHOD");
                    if (method.isEmpty() || "NONE".equalsIgnoreCase(method)) {
                        aesKey = null;
                        iv = null;
                        continue;
                    }
                    if (!"AES-128".equalsIgnoreCase(method)) {
                        throw new IllegalStateException("That source encrypts the video in a way this phone cannot keep.");
                    }
                    String uri = attribute(line, "URI");
                    if (uri.isEmpty()) throw new IllegalStateException("The playlist key had no address.");
                    HlsRelay.Link keyLink = HlsRelay.follow(HlsRelay.resolve(uri, link.url), link);
                    byte[] keyBytes = HlsRelay.body(keyLink);
                    if (keyBytes == null || keyBytes.length != 16) {
                        throw new IllegalStateException("The playlist key did not come back.");
                    }
                    aesKey = keyBytes;
                    iv = hexBytes(attribute(line, "IV"));
                    continue;
                }
                if (line.isEmpty() || line.startsWith("#")) continue;
                if (job.cancelled) throw new IllegalStateException("Cancelled.");
                String url = HlsRelay.resolve(line, link.url);
                byte[] body = HlsRelay.body(HlsRelay.follow(url, link));
                if (body == null) throw new IllegalStateException("A video part did not come back.");
                byte[] plain = HlsRelay.segmentBody(body, link);
                if (aesKey != null) plain = decrypt(plain, aesKey, iv != null ? iv : sequenceIv(index));
                out.write(plain);
                job.bytes += plain.length;
                if (job.bytes > BYTES_MAX) {
                    throw new IllegalStateException("This episode is larger than a phone should keep.");
                }
                index++;
                job.done = index;
            }
            out.flush();
            out.getFD().sync();
        }
        if (index == 0) throw new IllegalStateException("That playlist had no video to save.");
    }

    private static byte[] decrypt(byte[] body, byte[] key, byte[] iv) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/CBC/PKCS5Padding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        return cipher.doFinal(body);
    }

    /** The default IV for AES-128 HLS: the segment's sequence number, 16 bytes big-endian. */
    private static byte[] sequenceIv(long sequence) {
        byte[] iv = new byte[16];
        for (int i = 0; i < 8; i++) iv[15 - i] = (byte) ((sequence >>> (8 * i)) & 0xff);
        return iv;
    }

    /** The value of an attribute in a playlist tag: `METHOD=AES-128` -> "AES-128". */
    private static String attribute(String line, String name) {
        String prefix = name + "=";
        int at = -1;
        // The attribute must start the tag or follow another one: not the tail
        // of a longer name.
        for (int i = line.indexOf(prefix); i >= 0; i = line.indexOf(prefix, i + 1)) {
            if (i == 0 || line.charAt(i - 1) == ':' || line.charAt(i - 1) == ',') {
                at = i;
                break;
            }
        }
        if (at < 0) return "";
        int start = at + prefix.length();
        if (start >= line.length()) return "";
        if (line.charAt(start) == '"') {
            int end = line.indexOf('"', start + 1);
            return end < 0 ? "" : line.substring(start + 1, end);
        }
        int end = line.indexOf(',', start);
        return (end < 0 ? line.substring(start) : line.substring(start, end)).trim();
    }

    private static byte[] hexBytes(String hex) {
        String clean = text(hex);
        if (clean.startsWith("0x") || clean.startsWith("0X")) clean = clean.substring(2);
        if (clean.isEmpty() || (clean.length() & 1) != 0) return null;
        try {
            byte[] out = new byte[clean.length() / 2];
            for (int i = 0; i < out.length; i++) {
                out[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
            }
            return out.length == 16 ? out : null;
        } catch (NumberFormatException notHex) {
            return null;
        }
    }

    // ------------------------------------------------------------ the store

    private static synchronized void load() {
        if (items != null) return;
        items = new LinkedHashMap<>();
        if (root == null) return;
        try {
            File file = new File(root, INDEX);
            if (!file.isFile()) return;
            byte[] bytes = bytes(file);
            if (bytes == null) return;
            JSONArray rows = new JSONArray(new String(bytes, StandardCharsets.UTF_8));
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row == null) continue;
                String id = text(row.optString("id", ""));
                if (id.isEmpty()) continue;
                File video = new File(root, id + ".ts");
                if (!video.isFile() || video.length() <= 0) continue;
                Item item = new Item(id, row.optString("anime", ""), row.optInt("ep", 0),
                        row.optString("title", ""), row.optString("episode", ""),
                        row.optString("provider", ""), video.length(), row.optLong("saved", 0L));
                items.put(id, item);
            }
        } catch (Exception broken) {
            Log.w(TAG, "the saved episodes could not be read", broken);
        }
    }

    private static void saveIndex() {
        if (root == null || items == null) return;
        try {
            JSONArray rows = new JSONArray();
            for (Item item : items.values()) {
                rows.put(new JSONObject()
                        .put("id", item.id)
                        .put("anime", item.anime)
                        .put("ep", item.ep)
                        .put("title", item.title)
                        .put("episode", item.episode)
                        .put("provider", item.provider)
                        .put("bytes", item.bytes)
                        .put("saved", item.at));
            }
            write(new File(root, INDEX), rows.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            Log.w(TAG, "the saved episodes could not be written", e);
        }
    }

    // -------------------------------------------------------------- helpers

    private static String idOf(String key, int ep) {
        return key + "-ep" + ep;
    }

    /** A name safe to put under the files directory; empty for anything else. */
    static String safe(String value) {
        String text = text(value);
        if (text.isEmpty() || text.length() > 80) return "";
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            boolean ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
                    || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_' || ch == '.';
            if (!ok) return "";
        }
        return text.equals(".") || text.equals("..") ? "" : text;
    }

    private static byte[] bytes(File file) {
        if (file == null || !file.isFile()) return null;
        try (FileInputStream in = new FileInputStream(file)) {
            return readAll(in);
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int n;
        while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
        return out.toByteArray();
    }

    private static void write(File file, byte[] body) throws Exception {
        File parent = file.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) return;
        // Written beside the real file and renamed, so a phone that dies during
        // a write leaves either the old file or the new one, never a torn one.
        File temp = new File(file.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(body);
            out.flush();
            out.getFD().sync();
        }
        if (!temp.renameTo(file)) {
            delete(file);
            if (!temp.renameTo(file)) {
                delete(temp);
                throw new IllegalStateException("The phone would not write the episode list.");
            }
        }
    }

    private static void delete(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) delete(child);
        }
        if (!file.delete()) Log.w(TAG, "could not delete " + file);
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }

    // -------------------------------------------------------------- records

    /** One episode saved on the phone. */
    static final class Item {
        final String id;
        final String anime;
        final int ep;
        final String title;
        final String episode;
        final String provider;
        final long bytes;
        final long at;

        Item(String id, String anime, int ep, String title, String episode,
             String provider, long bytes, long at) {
            this.id = id;
            this.anime = anime;
            this.ep = ep;
            this.title = title;
            this.episode = episode;
            this.provider = provider;
            this.bytes = bytes;
            this.at = at;
        }
    }

    /** One episode being fetched, or one that failed. */
    static final class Job {
        final String id;
        final String anime;
        final int ep;
        final String title;
        final String episode;
        final long at = System.currentTimeMillis();
        volatile String state = QUEUED;
        volatile String provider = "";
        volatile String error = "";
        volatile int done;
        volatile int total;
        volatile long bytes;
        volatile boolean cancelled;

        Job(String id, String anime, int ep, String title, String episode) {
            this.id = id;
            this.anime = anime;
            this.ep = ep;
            this.title = title;
            this.episode = episode;
        }
    }
}
