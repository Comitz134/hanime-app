---
id: website-on-cloudflare-worker
title: The public website is the web client on a Cloudflare Worker
category: decision
status: active
tags: [website, cloudflare, sites, mangafire, anilist]
created: "2026-12-18T04:20:08"
updated: "2026-12-22T01:20:12"
---

<!-- compiled_truth -->
The public website (`site/public/`) has two faces: a nuvio.tv-style home page at `/` for the phone app, the desktop app and the website, and the web app at `/home` styled like the desktop SEKAI app (NuvioDesktop theme: icon rail, hero carousel, shelves, desktop title pages, stream picker, theme cards). It is published with Freebuff Sites. Static files come from `site/public` (`manifest.json` `assetsDirectory: "public"`, SPA fallback) and `site/worker.js` is a zero-dependency Cloudflare Worker on the same origin. Preview is `https://sekai-v0ij29-preview.freebuff.site`; production `https://sekai-v0ij29.freebuff.site` is published (2026-12-19). The site id is in `site/site.json`; deploy notes are in `site/README.md`. The old web client (`server/public/index.html`), the desktop app and the phone app are unchanged.

## Public home page (`/`)

The public home page follows https://nuvio.tv for the phone app, desktop app and website: fixed pill header (SEKAI logo, Home / Web app / Download / GitHub, GitHub icon, Log in or Open app, mobile menu), centred hero ("Anime, manga and more, on every screen.") with a desktop browser mockup and overlapping phone mockup, six-platform strip, "Pick your screen." tabs (Phone → Android APK on GitHub Releases; Desktop → latest `desktop-v*` release; Web → `/home` and `/settings`), "What it is like to use." feature rows (profile picker mock, shelf crop, browser window), catalogues and services, "Made in the open." with live GitHub release rows (latest four plus the newest desktop release), closing download band and a "What SEKAI is not." legal footer. `site/public/landing.css` keeps the nuvio.tv-style dark tokens under `.landing`; `body.is-landing` hides the app rail and removes the main margin. `site/public/js/landing.js` handles the tabs, mobile menu, release fetch and `#get` deep link. Screenshots are in `site/public/assets/screens/` (`web-home.jpg`, `web-mobile.jpg`, `web-shelf.jpg`).

The desktop-look web app moved from `/` to `/home`; the sidebar logo and Home link point there, while `/` is the landing page. Search, Library, Settings and title routes are unchanged. The landing page is always dark, independent of the app theme.

## Look and front end

The web app at `/home` is built from the NuvioDesktop source at commit `bc4566a5c474f5f90c6dc40062723f37f823c59e`: JetBrains Sans font, the White palette (bg `#0D0D0D`, surface `#1A1A1A`, card `#222222`, accent `#F5F5F5`, on-accent `#111111`, text `#F5F7F8`, muted `#969CA3`, border `#252A2A`) plus the other 11 palettes from `ThemeColors.kt` as `[data-theme]` CSS variables. Hover-expanding 68→192px icon rail (with a bottom account/profile chip) becomes a bottom bar at ≤760px. Views in `site/public/js/`: Home (hero, Continue Watching, Continue Reading, Trending/Popular/Top Rated Anime, Movies, TV Series, Manga), Search (recent searches, Discover chips, grouped result shelves per manga source, Load more), Library (Continue Watching, Continue Reading, History, Recently watched, Saved grid), Settings (Account and profiles, themes, Manga sources, clear search history, clear watch history, clear library, About), and title pages `/anime/:id`, `/movies/:type/:slug`, `/manga/:hid` with History API routing. Signed out, library, progress and settings are localStorage only (`sekai:web:library:v1`, `sekai:web:settings:v1`, `sekai:web:searches:v1`); the theme is applied before first paint.

## Account, profiles and manga

Signed in (Settings → Account or the rail chip), the website uses the shared SEKAI account: profiles (up to 4), saved titles, watch progress, history and the phone's `mobile` settings blob for the manga shelf (`features.manga_library`), all per profile. The model, merge rules and limits are in [[website-account-profiles-sync]].

## What the Worker answers

Sites cannot run Node servers, containers or browsers, so the Worker keeps only the routes the site calls (unchanged from the old web client): `/api/anime/*` (LunarX episodes and player; no `Origin` header, because LunarX answers 400 to `Origin: https://lunarx.to`), `/api/fmovies/*` (TMDB catalog and the six cinehd doors; `/resolve` answers 503 `no_browser`, `/subtitles` empty tracks), `/api/manga/page`, `/api/manga/proxy`, `/api/manga/file`, `/api/manga/img`, `/api/mal/token` and `/api/mal/v2/*`. The removed 18+, playlist and video routes are stubs; every non-`/api` path goes to `env.ASSETS` (SPA fallback). Account calls go straight from the page to the Supabase project, never through the Worker.

## Calls that moved to the browser

- **Anime catalog**: AniList blocks Cloudflare Worker addresses ("You have been manually blocked"), so `site/public/js/api.js` calls `https://graphql.anilist.co` directly from the page (CORS-open; the visitor's own rate limit) for search, hero, details and seasons. Episode lists and the player stay on the Worker.
- **Mangafire catalog**: MangaFire's v2 API is signed and its answers encrypted; the site signs and decrypts it itself with the vendored `mangafire-polyfill.js` chunk (`site/public/js/manga-api.js`), so no backend carries the catalog. The signer keeps itself current in the browser from the CDN build manifest (`site/public/js/mangafire-signer-update.js`; see [[mangafire-api-v2-encrypted]]), so a MangaFire key rotation no longer needs a site deploy.
- **Keiyoushi web sources**: the browser runs Tsuyoushi bundles of Keiyoushi extensions (`site/public/js/manga-sources.js` + vendored cheerio); their HTTP calls cross the Worker through `/api/manga/proxy`, repository files through `/api/manga/file` and covers through `/api/manga/img`. See [[website-manga-sources]].
- **SEKAI account**: `site/public/js/account.js` calls the Supabase auth and `sync_*` RPCs directly with the publishable key; row-level security scopes rows to the account.

## Constraint: MangaFire reader pages cannot load on the website

MangaFire's image CDN (mfcdn) answers only requests with `Referer: https://mangafire.to/`, and additionally answers 403 to any request carrying `Cf-Worker`. Cloudflare adds `Cf-Worker` to every Worker subrequest, and it cannot be removed or changed from the Worker (measured 2026-12-18: Node fetch with the header → 403, without → 200; production Worker fetch → 403; redirect hops and `cf.image` do not help). Local Node/Java servers set the Referer and work, which is why the apps and the local web client read pages normally. On the website the reader modal shows a note and a plain `<a target="_blank">` button to the same chapter on mangafire.to (`https://mangafire.to/title/<hid>/chapter/<chapterId>`, verified in a real browser). Search, filters, title pages, chapter lists and covers still work on the website. See [[manga-cdn-page-referer]]. Manga pages do load on the website from enabled Keiyoushi web sources, and the blocked MangaFire reader lists matches for the title on those sources; see [[website-manga-sources]].

## Other limits

- **MyAnimeList** has no UI on the new front end: no MAL link/sync (the site origin is not a registered MAL redirect URI). The Worker's MAL routes remain for the old web client. Watched episode marks and recent searches stay local; the account's watched list is the apps' MAL list.
- **Films in-app resolver** (the server's Chrome/CDP walk) is not available on the website; films play in the embed doors, and the TV/movie stream picker shows doors that are up (`ok: true`) and disables the others.

## Verified in production (2026-12-19, landing + /home)

- Production `https://sekai-v0ij29.freebuff.site` deployed and published (`sites inspect`: `published: true`, `deployed_at: 2026-12-19T20:00:23.639Z`, deploy operation succeeded).
- Headless Edge CDP against production, 33/33: landing renders at `/` with title, hidden sidebar, `body.is-landing`, hero images loaded, six platform strip items, sections present, Phone/Desktop/Web tab switching, APK → `/releases/latest`, Web → `/home` and `/settings`, GitHub releases populated with `desktop-v1.0.11` and the desktop button updated, Open the web app → `/home` with sidebar and active Home nav, direct `/#get` scroll, mobile 390×844: desktop nav hidden, menu button visible, no horizontal overflow, menu opens and Escape closes, tabs switch, zero page exceptions and zero console errors.
- HTTP 200 for `/`, `/home`, `/landing.css`, `/js/landing.js`, the three screenshot assets and `/api/health`.

## Verified on the preview (2026-12-18, desktop-look web app)

- Assets and SPA routes: `/`, `/style.css`, `/js/app.js`, `/fonts/jetbrains-sans-regular.ttf`, `/anime/21`, `/manga/yqwpx` all 200; `/api/health` 200.
- Headless Edge CDP (1600×1000 and 390×844), zero exceptions and zero console errors apart from expected 502s for mangafire reader images: Home hero 6 slides and shelves trending 24, popular 24, top 24, movies 20, tv 20, manga 20; hover rail expands 68→192; Search Discover 60 cards and query "one piece" → Anime 24, Movies & Series 20, Manga 24; Anime `anime/21` play → picker sv-2 → embed iframe loads, progress saved, Play becomes "Resume E1", Continue Watching card resumes at `/anime/21`; TV `breaking-bad-1396` picker shows Max enabled and five doors disabled with their errors, player iframe loads; movie `the-wild-robot-1184918` picker and player work; Manga `yqwpx` Overgeared 120 cards shown of 692 chapters, reader shows blocked note with working external link; Save → Library grid; Settings theme arctic_blue applies and persists; mobile 390px bottom bar and no horizontal overflow.
- Account/profiles/sync re-check with headless Edge on the preview (2026-12-18, 51/51): see [[website-account-profiles-sync]].
- Not re-tested in the 2026-12-19 landing pass: account/sync flows (tested on preview 51/51 before the landing move and unchanged), real phones/other browsers, Docker-free desktop refresh and the MAL flows (not part of this front end).

## Verified on the preview (2026-12-20, manga sources)

- Preview deploy `manga-sources-preview-20261220b` served `/api/manga/file` (index 722 extensions, 644 manga), `/api/manga/proxy` and `/api/manga/img`. Node against the live Worker read MangaPill Berserk (405 chapters, 24 pages, first page 260 KB image/jpeg) and MangaDex (4 chapters, 20 pages, first page 1,004,073 bytes image/jpeg).
- Headless Edge CDP, zero page errors: Settings -> Manga sources showed Keiyoushi (web port) 644 extensions, picker filter and toggle; Search "berserk" drew per-source shelves; MangaPill Berserk reader opened 24 pages and loaded 7 blob images (first 1200x1694); MangaFire title /manga/m2vv blocked reader listed 4 fallback links including MangaPill · Berserk. MangaDex cover images fail direct and proxied (edge challenge); page images load.


## Timeline

- time: 2026-12-18T04:20:08
  kind: decision
  summary: "Created this page: The public website is the web client on a Cloudflare Worker"
  source: "site/worker.js, site/manifest.json, preview deploy 2026-12-18"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-18T04:20:08
  kind: decision
  summary: "Capture the website's design, what moved to the browser (AniList, MangaFire v2), and the mfcdn Cf-Worker limitation with the reader fallback"
  source: "site/README.md, site/worker.js, preview verification 2026-12-18"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-18T04:20:08
  kind: evidence
  summary: "Preview deploy verified with web-client test 54/54, headless Edge CDP (reader fallback button navigates to the mangafire chapter, zero console errors) and curl route checks; preview published, production awaits user OK"
  source: "sites deploy requestId f4b8c1e6-a05d-4d27-bc69-be2f40516273, browser-final4.mjs, 2026-12-18"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-18T04:55:42
  kind: decision
  summary: "Website rebuilt as its own front end in site/public styled after the desktop app (NuvioDesktop theme, rail, hero, shelves, title pages, stream picker, 12 themes); worker.js unchanged; accounts/MAL not in this front end"
  source: "site/public/*, site/README.md, preview verification 2026-12-18"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-18T20:16:21
  kind: decision
  summary: "Website adds SEKAI account, profiles and manga shelf sync; reader pages still blocked on Worker"
  source: "site/public/js/*, site/README.md; preview verification 2026-12-18"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-18T20:16:21
  kind: decision
  summary: "Website now signs in to the SEKAI account: profiles, library, watch progress, history and the phone's manga_library blob; Continue Reading and History shelves added"
  source: "site/public/js/account*.js, store.js, settings.js, library.js, home.js, manga.js; site/README.md"
  affects: [website-on-cloudflare-worker, website-account-profiles-sync]

- time: 2026-12-19T20:02:14
  kind: decision
  summary: "Public home page is now a nuvio.tv-style page for phone, desktop and web at /, the web app moved to /home, and production is published and verified"
  source: "site/public/landing.css, site/public/js/landing.js, site/public/js/app.js, production deploy 2026-12-19"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-20T02:18:34
  kind: decision
  summary: "Worker no longer probes film doors: returns all seven (Orion added) as ok:true because Cloudflare egress is refused; production deployed 2026-12-20"
  source: 2026-12-20 Orion deploy
  affects: [website-on-cloudflare-worker]

- time: 2026-12-20T02:18:34
  kind: decision
  summary: "Old web client retired: server/public and server/client removed; site/ is the only web client"
  source: 2026-12-20 retirement
  affects: [website-on-cloudflare-worker]

- time: 2026-12-20T03:11:36
  kind: decision
  summary: "Website adds Keiyoushi web manga sources, Worker manga proxy/file/img routes, reader pages from web sources and MangaFire cross-source fallback"
  source: "site/public/js/manga-sources.js, site/worker.js, site/README.md; preview verification 2026-12-20"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-20T03:11:36
  kind: decision
  summary: "Website manga pages now load through enabled Keiyoushi web sources (Tsuyoushi bundles run in the browser; Worker /api/manga/proxy, /file, /img; covers and pages; per-source search shelves); MangaFire reader keeps its mangafire.to button and adds other-source links"
  source: "site/public/js/manga-sources.js, manga.js, search.js, settings.js, ui.js, site/worker.js; preview verification 2026-12-20"
  affects: [website-on-cloudflare-worker, website-manga-sources, manga-extension-repositories]

- time: 2026-12-20T03:40:26
  kind: evidence
  summary: "LunarX API moved to api.lunarx.cz and refuses the old lunarx.to Origin; Worker header stays Origin-free and Referer now lunarx.lol (see [[lunarx-api-host-and-origin]])."
  source: 2026-12-20 LunarX update fix
  affects: [website-on-cloudflare-worker]

- time: 2026-12-22T01:20:11
  kind: decision
  summary: "Note that the website's MangaFire signer updates itself in the browser from the CDN manifest"
  source: "site/public/js/mangafire-signer-update.js, 2026-12-22"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-22T01:20:12
  kind: note
  summary: "The website's MangaFire signer now updates itself in the browser from the CDN build manifest; production and preview deployed and verified in Edge headless (fresh rebuild, retired-key 403 -> rebuild -> 200, next load no rebuild)."
  source: "sites deploy mf-selfupdate-preview-20261222a / mf-selfupdate-prod-20261222a, Edge headless 2026-12-22"
  affects: [website-on-cloudflare-worker]
