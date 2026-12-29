// sw.js — the SEKAI website's offline shell.
//
// Install keeps a copy of the page files (HTML, CSS, JS, fonts, icons and
// the landing screenshots). Fetches then go to the network first, so a new
// deploy is seen at once, and fall back to that copy when the network is
// slow or gone. API calls (/api/*) and other origins are never touched.

const CACHE = 'sekai-shell-v1';

const SHELL = [
  '/',
  '/index.html',
  '/style.css',
  '/landing.css',
  '/manifest.webmanifest',
  '/logo.png',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/fonts/jetbrains-sans-regular.ttf',
  '/fonts/jetbrains-sans-semibold.ttf',
  '/fonts/jetbrains-sans-bold.ttf',
  '/assets/screens/web-home.jpg',
  '/assets/screens/web-mobile.jpg',
  '/assets/screens/web-shelf.jpg',
  '/assets/screens/web-reader.jpg',
  '/js/account-model.js',
  '/js/account-sync.js',
  '/js/account.js',
  '/js/anime.js',
  '/js/api.js',
  '/js/app.js',
  '/js/cheerio.js',
  '/js/home.js',
  '/js/landing.js',
  '/js/library.js',
  '/js/manga-api.js',
  '/js/manga-onboarding.js',
  '/js/manga-sources.js',
  '/js/manga.js',
  '/js/mangafire-polyfill.js',
  '/js/mangafire-signer-update.js',
  '/js/movies.js',
  '/js/player.js',
  '/js/search.js',
  '/js/settings.js',
  '/js/store.js',
  '/js/ui.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('sekai-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match(req))
          || (await caches.match('/index.html'))
          || (await caches.match('/'))
          || new Response('Offline', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } })),
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => (await caches.match(req))
        || new Response('', { status: 504, statusText: 'Offline' })),
  );
});
