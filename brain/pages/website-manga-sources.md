---
id: website-manga-sources
title: The website reads manga pages from Keiyoushi web sources
category: decision
status: active
tags: [manga, sources, website, keiyoushi, vercel]
created: "2026-12-20T03:11:07"
updated: "2026-12-29T02:53:48"
---

<!-- compiled_truth -->
The website reads manga pages from enabled Keiyoushi sources that run in the browser. Keiyoushi's own repository (`index.pb` / `index.min.json`) lists Android APK/JAR extensions; a browser cannot load them. The site therefore seeds the Keiyoushi web port, Tsuyoushi (`https://kirielios.github.io/tsuyoushi/index.json`, format `mangareader-kei/1`), which publishes Keiyoushi extensions compiled to browser JavaScript bundles (`__tsuyoushi.create(host, meta)`, Apache-2.0). Settings -> Manga sources shows the seeded repository (644 manga sources; anime-kind entries filtered out) plus an Add repository field for any other `mangareader-kei/1` index. Adding the official Keiyoushi URL is refused with a note that Android extensions cannot run on a website.

## How a source runs

`site/public/js/manga-sources.js` loads the index and bundles through `/api/manga/file?u=` (so upstream needs no CORS), evaluates each bundle in the page, and supplies the host contract: cheerio `load` from the vendored browser bundle `site/public/js/cheerio.js` (cheerio 1.0.0, MIT), a Chrome user agent, per-source prefs in localStorage, canvas `image.size/compose` for descrambling, and `fetch` that posts `{url, method, headers, body}` to `/api/manga/proxy`. The site API validates the URL (http/https, non-private host), strips hop-by-hop and CDN headers, follows redirects, caps bodies at 16 MB, collects `Set-Cookie`, and returns status, final URL, headers and a base64 body. The browser host keeps a cookie jar per source. Covers use `/api/manga/img?u=...&ref=...` with the source site's Referer; MangaDex cover images sit behind MangaDex's edge challenge, so those cards fall back to the title placeholder.

## Reading, search and ids

Source-aware titles use ids `ext.<base64url(sourceId)>.<base64url(mangaUrl)>` (MangaFire ids unchanged). `manga.js` opens extension titles through `fetchMangaUpdate({url, title})`, maps chapters and pages to the site shapes, and the reader fetches each page with the extension's own `getImage` (headers, tokens and image composition) and shows the returned bytes as object URLs, loading pages lazily with IntersectionObserver. Search asks every enabled source and draws one shelf per source (`name · language`) while MangaFire keeps its shelf; Search -> Manga Discover adds a popular shelf per enabled source under the MangaFire grid. MangaDex (`kei:all.mangadex:en`) and MangaPill (`kei:en.mangapill:en`) are enabled by default so pages load on a first visit. Save, Continue Reading (`?read=`), History and the account manga shelf work with the composite ids. Since 2026-12-29 chapters are ordered by chapter number (`readingOrder`), so Start reading opens the lowest chapter number and reader Next/Previous skip a chapter number listed twice; our own reader offers Strip (default), Single and Double layouts, saves the page position per chapter locally (`sekai:web:reader:v1`), and title pages keep local read marks (`sekai:web:manga-read:v1`) with **Mark earlier chapters read**.

## MangaFire fallback

MangaFire's own pages still cannot be fetched by the site API: mfcdn rejects Cloudflare Worker requests (`Cf-Worker`) and Vercel Function requests (both 403; see [[website-on-vercel]]). Since 2026-12-28 the MangaFire chapter opens in MangaFire's own reader embedded in our reader window (a sandboxed iframe to mangafire.to) instead of a blocked card; a local server that proxies the pages still gets the direct page list after the `/api/manga/page` probe. An **Other sources** button in the embedded strip lazily runs `findMangaOnSources(title)` and lists matching titles on the enabled web sources (for example MangaDex · Overgeared, MangaPill · Berserk), which open our own reader where pages load.

Verified 2026-12-29 on the old Freebuff Sites preview and production (headless Edge CDP, 50/50 checks, including the own reader layout/resume/read-marks flows on MangaPill Berserk and the embedded MangaFire reader Next button; see [[website-on-vercel]]). On Vercel (2026-12-29) the server canary against `https://sekai-web.vercel.app` passed MangaDex (20 pages, 1 MB JPEG), MangaPill Berserk (24 pages, 260 KB JPEG) and Asura Scans (Overgeared 354 chapters, 24 pages WebP); mfcdn page images still answer 403, so the embedded MangaFire reader is unchanged.

## Verified

- Local Node harness running `site/worker.js` and the real browser module: MangaDex and MangaPill popular/search/title/chapters and page images fetched with JPEG magic; proxy guards returned 405 (GET), 403 (other Origin) and 400 (private host).
- Preview deploy tested with Node against the live site: MangaPill Berserk 405 chapters, 24 pages, first page 260 KB image/jpeg; MangaDex 4 chapters, 20 pages, first page 1,004,073 bytes image/jpeg.
- Headless Edge CDP on preview, zero page errors: Settings card showed Keiyoushi (web port) 644 extensions, picker filter and toggle worked, Search "berserk" drew shelves Anime, Movies & Series, Manga, MangaDex · English, MangaPill · English; MangaPill Berserk title (120 shown chapter rows, MangaPill badge), first chapter opened 24 reader images with 7 blob images loaded (first 1200x1694); MangaFire title /manga/m2vv blocked reader listed 4 fallback links including MangaPill · Berserk. MangaDex cover images failed both direct and proxied (edge challenge); page images work.

- Preview + production 2026-12-28: the embedded MangaFire reader for Overgeared (chapter 353, frame loaded page images, Other sources listed MangaDex · Overgeared); MangaPill Berserk ext title still loaded 120 chapters and 24 reader page images after the chapter-list refactor, zero console errors. The bundled MangaFire signer was re-vendored (build 3b7db448b2b1df77bf1492bb46242001, chunk polyfill-my6myr64BCzC0KQi.js) for the site and the phone asset.


## Timeline

- time: 2026-12-20T03:11:07
  kind: decision
  summary: "Created this page: The website reads manga pages from Keiyoushi web sources"
  source: "site/public/js/manga-sources.js, site/worker.js, preview verification 2026-12-20"
  affects: [website-manga-sources]

- time: 2026-12-20T03:11:08
  kind: decision
  summary: "Website manga sources: Keiyoushi web port (Tsuyoushi), browser extension host, Worker proxy, reading/search/fallback and verification"
  source: "site/public/js/manga-sources.js, site/worker.js, site/README.md"
  affects: [website-manga-sources]

- time: 2026-12-22T02:32:46
  kind: decision
  summary: "The website source setup syncs with the phone through the account blob manga_sources field (newer at wins)"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [website-manga-sources]

- time: 2026-12-22T03:36:15
  kind: evidence
  summary: "Asura Scans title page threw 'Cannot read properties of undefined (reading slug)': host passed a plain {url,title} to fetchMangaUpdate, extensions expect SManga.memo ({}); fixed with smangaRef(). Also Asura answers a page GET without browser Accept with a Cloudflare challenge: host retries once with browser Accept on challenge HTML (MangaPill CDN serves HTML to Accept: text/html, so the default stays unset). Verified Overgeared 354 ch, 24 pages, webp image via live Worker"
  source: "2026-12-22 asura fix, node harness against production Worker"
  affects: [website-manga-sources]

- time: 2026-12-22T04:42:21
  kind: evidence
  summary: "The live canary now runs site/public/js/manga-sources.js in Node against the production Worker (manga-read.mjs); 2026-12-22 run: MangaDex ch 4, 20 pages, jpeg ~1 MB; MangaPill Berserk ch 386, 24 pages, jpeg 260462 B; Asura title Overgeared 354 chapters; Asura ch 353, 24 pages, webp 233660 B"
  source: canary run 50974178399
  affects: [website-manga-sources]

- time: 2026-12-28T17:41:39
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "site/public/js/manga.js, manga-sources.js; preview/production verification 2026-12-28"
  affects: [website-manga-sources]

- time: 2026-12-28T17:41:39
  kind: evidence
  summary: "MangaFire fallback is now the embedded MangaFire reader with an Other sources panel; Overgeared Other sources listed MangaDex; MangaPill Berserk still loaded 120 chapters and 24 page images after the chapter-list refactor; bundled MangaFire signer re-vendored to build 3b7db448b2b1df77bf1492bb46242001 (site + phone asset)"
  source: "preview/production headless Edge check 2026-12-28; server/scripts/mangafire-signer.mjs repair"
  affects: [website-manga-sources, website-on-cloudflare-worker]

- time: 2026-12-29T00:27:08
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "site/public/js/manga.js, store.js; preview+production verification 2026-12-29"
  affects: [website-manga-sources]

- time: 2026-12-29T00:27:09
  kind: decision
  summary: "Own reader orders chapters by chapter number (readingOrder), Start reading opens the lowest number, Next/Previous skip duplicate chapter numbers; newest chapters and library new-chapter checks use mangaChapterList (parseExtMangaId/sourceById) instead of the MangaFire API for ext ids."
  source: "site/public/js/manga.js, library.js; 2026-12-29"
  affects: [website-manga-sources, website-on-cloudflare-worker]

- time: 2026-12-29T02:53:47
  kind: decision
  summary: "Website now runs on Vercel: worker.js runs as a Node Function; mfcdn refuses Vercel Function requests too (403), MangaDex/MangaPill/Asura pages come through the proxy; canary 2026-12-29"
  source: "site/README.md, website-on-vercel, canary 2026-12-29"
  affects: [website-manga-sources]
