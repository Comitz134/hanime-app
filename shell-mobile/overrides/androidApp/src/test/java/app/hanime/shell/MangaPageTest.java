package app.hanime.shell;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The reader's page path at the server boundary: bounded cache, refresh bypass,
 * and rejection of clipped or empty bodies.
 *
 * The old behavior these hold against: pages stayed in a map that grew for the
 * life of the process, a refresh could be answered from that map, and a short
 * body under a bad connection was passed on as if it were a whole image.
 */
public class MangaPageTest {

    private static final int PAGE_SIZE = 1024 * 1024;

    private interface Handler {
        void handle(OutputStream out, String query) throws IOException;
    }

    private ServerSocket server;
    private Thread thread;
    private String base;
    private final Map<String, Handler> routes = new ConcurrentHashMap<>();
    private final AtomicInteger flipRequests = new AtomicInteger();
    private final AtomicInteger dropRequests = new AtomicInteger();
    private final ConcurrentHashMap<String, AtomicInteger> bigRequests = new ConcurrentHashMap<>();

    @Before
    public void setUp() throws IOException {
        routes.put("/flip", (out, query) -> {
            int n = flipRequests.incrementAndGet();
            if (n == 1) send(out, 200, "A");
            else if (n == 2) send(out, 200, "B");
            else if (n == 3) send(out, 200, "C");
            else send(out, 503, "down");
        });
        routes.put("/drop", (out, query) -> {
            int n = dropRequests.incrementAndGet();
            if (n == 1) send(out, 200, "X");
            else if (n == 2) send(out, 503, "down");
            else send(out, 200, "Y");
        });
        routes.put("/empty", (out, query) -> send(out, 200, ""));
        routes.put("/big", (out, query) -> {
            bigRequests.computeIfAbsent(query, ignored -> new AtomicInteger()).incrementAndGet();
            byte[] body = new byte[PAGE_SIZE];
            body[0] = 7;
            send(out, 200, body);
        });
        routes.put("/short", (out, query) -> {
            out.write(("HTTP/1.1 200 OK\r\n"
                    + "Content-Type: image/jpeg\r\n"
                    + "Content-Length: 100\r\n"
                    + "Connection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(new byte[10]);
            out.flush();
        });

        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        base = "http://127.0.0.1:" + server.getLocalPort();
        thread = new Thread(this::serve, "manga-page-test-server");
        thread.setDaemon(true);
        thread.start();
    }

    @After
    public void tearDown() throws IOException {
        if (server != null) server.close();
    }

    private void serve() {
        while (!server.isClosed()) {
            try (Socket client = server.accept()) {
                BufferedReader reader = new BufferedReader(
                        new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                String requestLine = reader.readLine();
                if (requestLine == null) continue;
                String line;
                while ((line = reader.readLine()) != null && !line.isEmpty()) {
                    // Headers are not needed: every route answers the same way.
                }
                String target = requestLine.split(" ")[1];
                String path = target;
                String query = "";
                int question = target.indexOf('?');
                if (question >= 0) {
                    path = target.substring(0, question);
                    query = target.substring(question + 1);
                }
                OutputStream out = client.getOutputStream();
                Handler handler = routes.get(path);
                if (handler == null) send(out, 404, "missing");
                else handler.handle(out, query);
                out.flush();
            } catch (IOException e) {
                if (server.isClosed()) return;
            }
        }
    }

    private static void send(OutputStream out, int code, String text) throws IOException {
        send(out, code, text.getBytes(StandardCharsets.UTF_8));
    }

    private static void send(OutputStream out, int code, byte[] body) throws IOException {
        String status = code == 200 ? "200 OK" : code == 404 ? "404 Not Found" : "503 Service Unavailable";
        out.write(("HTTP/1.1 " + status + "\r\n"
                + "Content-Type: image/jpeg\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Connection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(body);
    }

    private static String bodyOf(Manga.Page page) {
        assertNotNull(page);
        return new String(page.body, StandardCharsets.UTF_8);
    }

    @Test
    public void cachedPageIsReusedAndRefreshReplacesIt() {
        String url = base + "/flip";
        assertEquals("A", bodyOf(Manga.image(url)));
        assertEquals("A", bodyOf(Manga.image(url)));
        assertEquals(1, flipRequests.get());

        assertEquals("B", bodyOf(Manga.image(url, true)));
        assertEquals(2, flipRequests.get());
        assertEquals("B", bodyOf(Manga.image(url)));
        assertEquals(2, flipRequests.get());

        assertEquals("C", bodyOf(Manga.image(url, true)));
        assertEquals(3, flipRequests.get());
    }

    @Test
    public void failedRefreshForgetsTheOldCachedPage() {
        String url = base + "/drop";
        assertEquals("X", bodyOf(Manga.image(url)));
        assertNull(Manga.image(url, true));
        assertEquals(2, dropRequests.get());
        assertEquals("Y", bodyOf(Manga.image(url)));
        assertEquals(3, dropRequests.get());
    }

    @Test
    public void truncatedAndEmptyPagesAreRejected() {
        assertNull(Manga.image(base + "/short"));
        assertNull(Manga.image(base + "/empty"));
    }

    @Test
    public void pageCacheDropsTheOldestPagesWhenItReachesItsLimit() {
        for (int i = 0; i < 25; i++) {
            Manga.Page page = Manga.image(base + "/big?" + i);
            assertNotNull(page);
            assertEquals(PAGE_SIZE, page.body.length);
            assertArrayEquals(new byte[]{7}, new byte[]{page.body[0]});
        }
        // 25 MB of pages crossed the 24 MB cap, so the first page was dropped.
        assertNotNull(Manga.image(base + "/big?0"));
        assertEquals(2, bigRequests.get("0").get());
        // The newest page is still cached and is not fetched again.
        assertNotNull(Manga.image(base + "/big?24"));
        assertEquals(1, bigRequests.get("24").get());
    }
}
