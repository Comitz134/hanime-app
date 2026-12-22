package app.hanime.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * New-chapter alerts for the manga shelf.
 *
 * The shelf stores every kept title, and a title's chapter list is cheap to
 * read, so a check that runs now and then — at boot and every six hours from
 * the app's periodic worker (ShelfAlertsWorker) — compares each shelf title's
 * newest chapter with the newest chapter the last check saw. A title seen for
 * the first time only records its newest chapter; a title whose newest chapter
 * moved gets a notification. A title the reader has already read up to the
 * newest chapter is not announced.
 *
 * The snapshot and the on/off switch live in the "sekai-alerts" preferences.
 */
final class ShelfAlerts {

    private static final String TAG = "ShellAlerts";
    private static final String PREFS = "sekai-alerts";
    private static final String CHANNEL = "shelf_alerts";
    private static final int NOTIFY_ID = 0x5E4A;
    /** How often the shelf is asked, in milliseconds. */
    private static final long EVERY_MS = 6 * 3600_000L;
    /** After a pass where nothing could be read (offline, signer cold): try again sooner. */
    private static final long RETRY_MS = 30 * 60_000L;

    private static boolean running;

    private ShelfAlerts() {
    }

    static boolean enabled(Context context) {
        if (context == null) return false;
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("on", true);
    }

    static void setEnabled(Context context, boolean on) {
        if (context == null) return;
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("on", on).apply();
    }

    /** Run the check on a daemon thread. One pass at a time; cheap when it ran recently. */
    static void maybeCheck(final Context context, final boolean force) {
        if (context == null) return;
        final Context app = context.getApplicationContext();
        if (app == null) return;
        synchronized (ShelfAlerts.class) {
            if (running) return;
            running = true;
        }
        Thread thread = new Thread(() -> {
            try {
                check(app, force);
            } catch (Exception e) {
                Log.i(TAG, "alert check failed: " + e);
            } finally {
                synchronized (ShelfAlerts.class) {
                    running = false;
                }
            }
        }, "sekai-alerts");
        thread.setDaemon(true);
        thread.start();
    }

    /**
     * One pass over the shelf. Returns what it did: `{"checked": n, "new": [...]}`
     * or `{"skipped": true}` when alerts are off or the last pass is recent.
     */
    static JSONObject check(Context app, boolean force) throws Exception {
        JSONObject out = new JSONObject();
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("on", true)) return out.put("skipped", true);

        long now = System.currentTimeMillis();
        long last = prefs.getLong("last", 0L);
        if (!force && now >= last && now - last < EVERY_MS) return out.put("skipped", true);

        Manga.ensure(app);
        JSONArray shelf = Manga.library();
        if (shelf.length() == 0) {
            prefs.edit().putLong("last", now).apply();
            return out.put("checked", 0);
        }

        JSONObject seen = new JSONObject();
        try {
            seen = new JSONObject(prefs.getString("seen", "{}"));
        } catch (Exception ignored) {
            // A snapshot that will not parse is a snapshot nobody has.
        }
        JSONObject next = new JSONObject();
        Set<String> onShelf = new HashSet<>();
        List<String> news = new ArrayList<>();
        int checked = 0;

        for (int i = 0; i < shelf.length(); i++) {
            JSONObject row = shelf.optJSONObject(i);
            if (row == null) continue;
            String hid = row.optString("id", "");
            if (hid.isEmpty()) continue;
            onShelf.add(hid);
            String title = row.optString("title", hid);
            String newest;
            try {
                newest = newestChapter(Manga.chapters(hid));
            } catch (Exception e) {
                // Offline or the signer is still warming: keep the old snapshot
                // for this title and try again on the next pass.
                String before = seen.optString(hid, "");
                if (!before.isEmpty()) next.put(hid, before);
                continue;
            }
            if (newest.isEmpty()) continue;
            checked++;
            next.put(hid, newest);

            String before = seen.optString(hid, "");
            String read = row.optString("number", "").trim();
            if (before.isEmpty() || !newer(newest, before)) continue;
            // Already read up to the newest chapter: nothing to announce.
            if (!read.isEmpty() && !newer(newest, read)) continue;
            news.add(title + " · Ch. " + newest);
        }

        SharedPreferences.Editor edit = prefs.edit().putString("seen", next.toString());
        if (checked == 0) {
            // Nothing could be read at all: try again in half an hour, not in six.
            edit.putLong("last", now - EVERY_MS + RETRY_MS);
        } else {
            edit.putLong("last", now);
        }
        edit.apply();

        if (!news.isEmpty()) notify(app, news);
        return out.put("checked", checked).put("new", new JSONArray(news));
    }

    /** The highest chapter number in a chapter list, as the catalogue spells it. */
    private static String newestChapter(JSONArray chapters) {
        String best = "";
        float bestNumber = 0f;
        for (int i = 0; i < chapters.length(); i++) {
            JSONObject chapter = chapters.optJSONObject(i);
            if (chapter == null) continue;
            String number = chapter.optString("number", "").trim();
            if (number.isEmpty()) continue;
            float value = number(number);
            if (best.isEmpty() || (value > 0f && (bestNumber <= 0f || value > bestNumber))) {
                best = number;
                bestNumber = value;
            }
        }
        return best;
    }

    private static float number(String text) {
        try {
            return Float.parseFloat(text);
        } catch (Exception e) {
            return 0f;
        }
    }

    /** Whether chapter [a] is ahead of [b]: by number when both are numbers, else by inequality. */
    private static boolean newer(String a, String b) {
        float x = number(a);
        float y = number(b);
        if (x > 0f && y > 0f) return x > y;
        return !a.equals(b);
    }

    private static void notify(Context app, List<String> news) {
        try {
            NotificationManager nm =
                    (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 33
                    && app.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                // The permission was not granted: the alert waits for the next pass
                // after the reader allows notifications.
                return;
            }
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL, "New chapters", NotificationManager.IMPORTANCE_DEFAULT);
                channel.setDescription("A title on the manga shelf got a new chapter");
                nm.createNotificationChannel(channel);
            }
            List<String> shown = news.subList(0, Math.min(3, news.size()));
            StringBuilder text = new StringBuilder();
            for (String line : shown) {
                if (text.length() > 0) text.append(" · ");
                text.append(line);
            }
            if (news.size() > shown.size()) text.append(" · +").append(news.size() - shown.size());

            Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(app, CHANNEL)
                    : new Notification.Builder(app);
            builder.setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(news.size() == 1 ? "New chapter" : news.size() + " titles have new chapters")
                    .setContentText(text.toString())
                    .setAutoCancel(true);
            Intent open = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
            if (open != null) {
                builder.setContentIntent(PendingIntent.getActivity(
                        app, 0, open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            }
            nm.notify(NOTIFY_ID, builder.build());
        } catch (Exception e) {
            Log.i(TAG, "notification failed: " + e);
        }
    }
}
