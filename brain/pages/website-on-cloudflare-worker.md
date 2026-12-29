---
id: website-on-cloudflare-worker
title: The public website is the web client on a Cloudflare Worker
category: decision
status: archived
tags: [website, cloudflare, sites, mangafire, anilist]
created: "2026-12-18T04:20:08"
updated: "2026-12-29T02:53:30"
---

<!-- compiled_truth -->
The public website (`site/public/`) has two faces: a nuvio.tv-style home page at `/` for the phone app, the desktop app and the website, and the web app at `/home` styled like the desktop SEKAI app (NuvioDesktop theme: icon rail, hero carousel, shelves, desktop title pages, stream picker, theme cards). It is published with Freebuff Sites. Static files come from `site/public` (`manifest.json` `assetsDirectory: "public"`, SPA fallback) and `site/worker.js` is a zero-dependency Cloudflare Worker on the same origin. Preview is `https://sekai-v0ij29-preview.freebuff.site`; production `https://sekai-v0ij29.freebuff.site` is published (2026-12-19). The site id is in `site/site.json`; deploy notes are in `site/README.md`. The old web client (`server/public/index.html`), the desktop app and the phone app are unchanged.

## Public home page (`/`)

The public home page follows https://nuvio.tv for the phone app, desktop app and website: fixed pill header (SEKAI logo, Home / Web app / Download / GitHub, GitHub icon, Log in or Open app, mobile menu), centred hero ("Anime, manga and more, on every screen.") with a desktop browser mockup and overlapping phone mockup, six-platform strip, "Pick your screen." tabs (Phone → Android APK on GitHub Releases; Desktop → latest `desktop-v*` release; Web → `/home` and `/settings`), "What it is like to use." feature rows (profile picker mock, shelf crop, browser window), catalogues and services, "Made in the open." with live GitHub release rows (latest four plus the newest desktop release), closing download band and a "What SEKAI is not." legal footer. `site/public/landing.css` keeps the nuvio.tv-style dark tokens under `.landing`; `body.is-landing` hides the app rail and removes the main margin. `site/public/js/landing.js` handles the tabs, mobile menu, release fetch and `#get` deep link. Screenshots are in `site/public/assets/screens/` (`web-home.jpg`, `web-mobile.jpg`, `web-shelf.jpg`, `web-reader.jpg`). Since 2026-12-29 the landing page has a Manga feature band (reader screenshot), refreshed Catalogue and Web tab copy (install and offline, iPhone Share → Add to Home Screen) and an **Install web app** button that appears when the browser fires `beforeinstallprompt`.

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

## MangaFire reader pages: the embedded reader

MangaFire's image CDN (mfcdn) answers only requests with `Referer: https://mangafire.to/`, and additionally answers 403 to any request carrying `Cf-Worker`. Cloudflare adds `Cf-Worker` to every Worker subrequest and it cannot be removed or changed from the Worker (measured 2026-12-18: Node fetch with the header → 403, without → 200; production Worker fetch → 403; redirect hops and `cf.image` do not help; raw TCP sockets cannot reach a site behind Cloudflare either). Local Node/Java servers set the Referer and work.

**The way around (2026-12-28):** a MangaFire chapter opens in MangaFire's own reader inside our reader window, as a sandboxed `<iframe>` to `https://mangafire.to/title/<hid>/chapter/<chapterId>` (`sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"`, no popups; mangafire.to sends no X-Frame-Options or frame-ancestors CSP). The framed page loads its pages with its own origin as Referer. `manga.js` probes `/api/manga/page` once per page load with the first page URL: an image answer keeps the direct page list (local Node server), a 502 (the Worker) uses the embedded reader for every MangaFire chapter. Our bar keeps the title, chapter label, close button and the mangafire.to link; a strip below it reads that pages load in MangaFire's reader and its **Other sources** button lazily lists the title on the enabled Keiyoushi web sources (`findMangaOnSources`). The MangaFire title page carries a note that chapters open in MangaFire's reader inside the window. Search, filters, title lists and covers still work on the website. See [[manga-cdn-page-referer]].

## Front-end behaviour added 2026-12-28

- **Shelf drag**: shelf rows (Home, Search, Library) and episode rows (`.ep-row`) drag sideways with the mouse (`pointerdown/move/up` in `initShelfRows`, `app.js`). Past 6 px it captures the pointer, sets `scrollLeft` and swallows the click so the dragged card does not open; touch keeps native scrolling. `.shelf-row` gets `scroll-padding: 0 var(--pad)` so rows start at scrollLeft 0.
- **Shelf arrows**: on desktop (hover + ≥761px) each side with more cards shows a `.shelf-arrow` (`can-prev` / `can-next`, set on scroll and by a MutationObserver on `#view`); clicking scrolls ~80% of the row width with a small `setInterval` ease (rAF is paused in headless Edge, and smooth `scrollBy` was ignored right after a mouse drag).
- **Chapter finder**: manga/ext title pages show `#ch-find` when there are more than 12 chapters: filters by number or name (exact number, then prefix, then other matches), shows matches out of the 120 cap up to 300, re-renders `#chapters-slot` and keeps input focus.
- **Start reading**: a title page with chapters but no last-read chapter shows a primary **Start reading · Ch. <oldest>` button (since 2026-12-29 `readingOrder()[0]`, the lowest chapter number) opening our reader; **Continue** replaces it once a chapter was opened. The external source link becomes the ghost button whenever a reading button is shown.

Verified 2026-12-28 in headless Edge CDP on preview, production and a local Node stand-in, 27/27 checks each: library shelves overflow and drag (scrollLeft 0→290, no navigation, no stuck class), next arrow scrolls 290→1160, Overgeared MangaFire title 693 chapters with the embed note, finder 120→1 for "353" with exact chapter first, Start reading opens the embedded chapter and the title then shows Continue, embedded MangaFire reader loaded 6/6 page images in the frame, Other sources listed MangaDex · Overgeared, reader closes, zero console errors. A MangaPill Berserk check on preview: 120 chapters, finder shown, Start reading opened 24 page images in our own reader (no embed), zero console errors.

Manga pages do load on the website from enabled Keiyoushi web sources; the embedded MangaFire reader's Other sources panel lists matches for the title on those sources. See [[website-manga-sources]].

## Reader, offline app and library (2026-12-29)

- **Reading order**: `readingOrder()` sorts chapters by chapter number (blank numbers last, ties keep chapter-list order). **Start reading** opens `order[0]`. `chapterNeighbors(ch)` gives previous/next as the closest chapter with a lower/higher number, so a chapter number listed twice (two scanlations) is skipped by Next/Previous; blank-numbered chapters step by list order.
- **Own reader** (`startOwnReader` in `manga.js`): the bar has **previous chapter** and **next chapter** buttons; `goChapter` closes the modal and opens the target. The layout row switches **Strip** (default, `.reader-pages` with one `.rd-page` wrapper per page and aspect-ratio placeholders until loaded), **Single** and **Double** (`.reader-paged`, `.rd-spread`, `.rd-turn.left/.right` buttons); a direction button (`readerDir`: `rtl` default or `ltr`) and **Wide** (Strip) sit beside it. Arrow keys flip pages in Single/Double (Left arrow = forward in right-to-left); Strip scrolls with arrow keys, Space and Page Up/Down. An end card offers **Next chapter** and **Back to chapters**; a page that fails shows Retry. Layout prefs are saved in settings (`readerMode`, `readerDir`, `readerWide`).
- **Last page**: page position is saved locally per chapter in `sekai:web:reader:v1` (`store.getReaderPos/setReaderPos`). Reopening jumps back to that page using the aspect-ratio placeholders and an anchor that keeps the target page at the top while earlier pages load (stops on user input or after 8 s), with a "Resumed at page N" toast.
- **Read marks**: `sekai:web:manga-read:v1` maps title id → read chapter ids (`store.readChapters/markChapterRead/markChaptersRead/clearReadMarks`), local only. Chapter rows get `is-read`, a check icon and "Read"; the last-read chapter shows "Last read". `earlierUnreadChapters()` lists chapters before the last-read chapter by chapter number (a read chapter covers duplicate listings of the same number), so the title shows **Mark N earlier chapters read** (`[data-mark-earlier]`); Settings has **Clear manga read marks**.
- **Embedded MangaFire reader**: the bar now has working previous/next chapter buttons (`goChapter`); the tools row stays hidden there.
- **Library New shelves**: `refreshNew` stores `{kind, text, latest}`; Library adds **New chapters** (manga, chapter lists fetched from the extension source with `mangaChapterList(entry)`) and **New episodes** (anime) shelves from saved titles, and saved cards show the new-chapter note.
- **PWA / offline**: `manifest.webmanifest` (start_url `/home`, standalone), icons `icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `sw.js` (cache `sekai-shell-v1`, network-first with cache fallback, precaches the page files, runtime-caches navigations such as `/home`, never caches `/api`). Registered in `app.js` `boot()`. `landing.js` captures `beforeinstallprompt` at module scope and shows **Install web app** (`[data-install-app]`) in the Web tab once the browser offers it.

Verified 2026-12-29 in headless Edge CDP on a local stand-in, preview and production, 50/50 checks each: landing band, copy and install button (prompt fired, hidden=false), manifest and icon links, service worker active with the shell cache filled, Berserk Start reading (Ch. 1, 37 pages), strip tools and page counter, scroll saves the page, Continue, reopen jumps back with the resume toast, Single/Double/direction toggles, arrow keys, End key end card, end card Next chapter, Wide toggle, layout prefs persist, Escape closes, two chapters marked read locally, **Mark 61 earlier chapters read** (3→64 stored, toast, button gone, Ch. 49 read and Ch. 51 not, persists after reload), Library **New chapters** shelf with Berserk ("8 new chapters") and saved card note, Settings clear read marks, MangaFire title note and embedded reader with Next changing the frame (Ch. 0 → Ch. 1), offline `/home` renders from the cached shell, online again, zero console or page errors (expected `/api/manga/page` 502 ignored). On preview and production `/`, `/home`, `/manifest.webmanifest`, `/sw.js`, the three icons, `web-reader.jpg` and `web-home.jpg` answer 200. Deploys: preview 2026-12-29T00:24:16Z, production 2026-12-29T00:25:00Z, both `published: true`.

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

- time: 2026-12-28T17:41:39
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "site/public/js/manga.js, app.js, ui.js, style.css; preview/production verification 2026-12-28"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-28T17:41:39
  kind: decision
  summary: "MangaFire chapters now open in an embedded MangaFire reader (sandboxed mangafire.to iframe) inside our reader window on the Worker; shelf and episode rows drag sideways with the mouse plus hover arrows on desktop; manga title pages get a chapter finder and a Start reading button. Preview and production deployed and verified 27/27 in headless Edge."
  source: "site/public/js/manga.js, app.js, ui.js, style.css, site/README.md; sites deploy 2026-12-28"
  affects: [website-on-cloudflare-worker, website-manga-sources]

- time: 2026-12-29T00:27:08
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "site/public/js/manga.js, store.js, library.js, settings.js, app.js, landing.js, sw.js, manifest.webmanifest; preview+production verification 2026-12-29"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-29T00:27:08
  kind: decision
  summary: "Website reader gets previous/next chapter, Strip/Single/Double layouts, direction, wide mode, arrow keys, end card and local last-page resume; title pages get reading-order chapters, read marks and Mark earlier chapters read; Library gets New chapters/New episodes shelves; Settings gets Clear manga read marks."
  source: "site/public/js/manga.js, store.js, library.js, settings.js; site/public/style.css"
  affects: [website-on-cloudflare-worker, website-manga-sources]

- time: 2026-12-29T00:27:08
  kind: decision
  summary: "Website is an installable offline PWA: manifest.webmanifest, icons, sw.js (sekai-shell-v1, network-first fallback); landing page refreshed with Manga band, web-reader.jpg screenshot, new home/mobile/shelf shots and Install web app button."
  source: "site/public/sw.js, manifest.webmanifest, icons/, js/landing.js, js/app.js, assets/screens/"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-29T00:27:09
  kind: evidence
  summary: "Preview and production deployed 2026-12-29 (published:true) and passed 50/50 headless Edge checks each: reader layouts/keys/resume, Mark 61 earlier chapters read (3->64 stored), New chapters shelf, clear read marks, MangaFire embed Next (Ch.0->Ch.1), SW shell cache and offline /home; manifest, sw.js, icons and screenshots answer 200."
  source: "sites deploy preview b3f6d1a8-4c2e-4f7b-9a51-2e8c7d0f6a93 / production 7d2a9e4b-6f13-4c8a-b5d0-3a91e6c2f847; headless Edge 2026-12-29"
  affects: [website-on-cloudflare-worker]

- time: 2026-12-29T02:53:30
  kind: reversal
  summary: "Website host moved from Cloudflare Workers on Freebuff Sites to Vercel on 2026-12-29; see website-on-vercel."
  source: brain archive-page
  affects: [website-on-cloudflare-worker]
