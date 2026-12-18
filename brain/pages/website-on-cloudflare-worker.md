---
id: website-on-cloudflare-worker
title: The public website is the web client on a Cloudflare Worker
category: decision
status: active
tags: [website, cloudflare, sites, mangafire, anilist]
created: "2026-12-18T04:20:08"
updated: "2026-12-18T20:16:21"
---

<!-- compiled_truth -->
The public website (`site/public/`) is its own front end styled like the desktop SEKAI app (NuvioDesktop theme: icon rail, hero carousel, shelves, desktop title pages, stream picker, theme cards), published with Freebuff Sites. Static files come from `site/public` (`manifest.json` `assetsDirectory: "public"`, SPA fallback) and `site/worker.js` is a zero-dependency Cloudflare Worker on the same origin. Preview is `https://sekai-v0ij29-preview.freebuff.site`; production (`https://sekai-v0ij29.freebuff.site`) is not published until the user approves. The site id is in `site/site.json`; deploy notes are in `site/README.md`. The old web client (`server/public/index.html`), the desktop app and the phone app are unchanged.

## Look and front end

Built from the NuvioDesktop source at commit `bc4566a5c474f5f90c6dc40062723f37f823c59e`: JetBrains Sans font, the White palette (bg `#0D0D0D`, surface `#1A1A1A`, card `#222222`, accent `#F5F5F5`, on-accent `#111111`, text `#F5F7F8`, muted `#969CA3`, border `#252A2A`) plus the other 11 palettes from `ThemeColors.kt` as `[data-theme]` CSS variables. Hover-expanding 68→192px icon rail (with a bottom account/profile chip) becomes a bottom bar at ≤760px. Views in `site/public/js/`: Home (hero, Continue Watching, Continue Reading, Trending/Popular/Top Rated Anime, Movies, TV Series, Manga), Search (recent searches, Discover chips, grouped result shelves, Load more), Library (Continue Watching, Continue Reading, History, Recently watched, Saved grid), Settings (Account and profiles, themes, clear search history, clear watch history, clear library, About), and title pages `/anime/:id`, `/movies/:type/:slug`, `/manga/:hid` with History API routing. Signed out, library, progress and settings are localStorage only (`sekai:web:library:v1`, `sekai:web:settings:v1`, `sekai:web:searches:v1`); the theme is applied before first paint.

## Account, profiles and manga

Signed in (Settings → Account or the rail chip), the website uses the shared SEKAI account: profiles (up to 4), saved titles, watch progress, history and the phone's `mobile` settings blob for the manga shelf (`features.manga_library`), all per profile. The model, merge rules and limits are in [[website-account-profiles-sync]].

## What the Worker answers

Sites cannot run Node servers, containers or browsers, so the Worker keeps only the routes the site calls (unchanged from the old web client): `/api/anime/*` (LunarX episodes and player; no `Origin` header, because LunarX answers 400 to `Origin: https://lunarx.to`), `/api/fmovies/*` (TMDB catalog and the six cinehd doors; `/resolve` answers 503 `no_browser`, `/subtitles` empty tracks), `/api/manga/page`, `/api/mal/token` and `/api/mal/v2/*`. The removed 18+, playlist and video routes are stubs; every non-`/api` path goes to `env.ASSETS` (SPA fallback). Account calls go straight from the page to the Supabase project, never through the Worker.

## Calls that moved to the browser

- **Anime catalog**: AniList blocks Cloudflare Worker addresses ("You have been manually blocked"), so `site/public/js/api.js` calls `https://graphql.anilist.co` directly from the page (CORS-open; the visitor's own rate limit) for search, hero, details and seasons. Episode lists and the player stay on the Worker.
- **Mangafire catalog**: MangaFire's v2 API is signed and its answers encrypted; the site signs and decrypts it itself with the vendored `mangafire-polyfill.js` chunk (`site/public/js/manga-api.js`), so no backend carries the catalog.
- **SEKAI account**: `site/public/js/account.js` calls the Supabase auth and `sync_*` RPCs directly with the publishable key; row-level security scopes rows to the account.

## Constraint: reader pages cannot load on the website

MangaFire's image CDN (mfcdn) answers only requests with `Referer: https://mangafire.to/`, and additionally answers 403 to any request carrying `Cf-Worker`. Cloudflare adds `Cf-Worker` to every Worker subrequest, and it cannot be removed or changed from the Worker (measured 2026-12-18: Node fetch with the header → 403, without → 200; production Worker fetch → 403; redirect hops and `cf.image` do not help). Local Node/Java servers set the Referer and work, which is why the apps and the local web client read pages normally. On the website the reader modal shows a note and a plain `<a target="_blank">` button to the same chapter on mangafire.to (`https://mangafire.to/title/<hid>/chapter/<chapterId>`, verified in a real browser). Search, filters, title pages, chapter lists and covers still work on the website. See [[manga-cdn-page-referer]].

## Other limits

- **MyAnimeList** has no UI on the new front end: no MAL link/sync (the site origin is not a registered MAL redirect URI). The Worker's MAL routes remain for the old web client. Watched episode marks and recent searches stay local; the account's watched list is the apps' MAL list.
- **Films in-app resolver** (the server's Chrome/CDP walk) is not available on the website; films play in the embed doors, and the TV/movie stream picker shows doors that are up (`ok: true`) and disables the others.

## Verified on the preview (2026-12-18, desktop-look front end)

- Assets and SPA routes: `/`, `/style.css`, `/js/app.js`, `/fonts/jetbrains-sans-regular.ttf`, `/anime/21`, `/manga/yqwpx` all 200; `/api/health` 200.
- Headless Edge CDP (1600×1000 and 390×844), zero exceptions and zero console errors apart from expected 502s for mangafire reader images: Home hero 6 slides and shelves trending 24, popular 24, top 24, movies 20, tv 20, manga 20; hover rail expands 68→192; Search Discover 60 cards and query "one piece" → Anime 24, Movies & Series 20, Manga 24; Anime `anime/21` play → picker sv-2 → embed iframe loads, progress saved, Play becomes "Resume E1", Continue Watching card resumes at `/anime/21`; TV `breaking-bad-1396` picker shows Max enabled and five doors disabled with their errors, player iframe loads; movie `the-wild-robot-1184918` picker and player work; Manga `yqwpx` Overgeared 120 cards shown of 692 chapters, reader shows blocked note with working external link; Save → Library grid; Settings theme arctic_blue applies and persists; mobile 390px bottom bar and no horizontal overflow.
- Account/profiles/sync re-check with headless Edge on the preview (2026-12-18, 51/51): see [[website-account-profiles-sync]].
- Not verified: production publish (needs the user's OK), real phones/other browsers, Docker-free desktop refresh, and the MAL flows (not part of this front end).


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
