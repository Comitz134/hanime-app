---
id: desktop-manga-tab
title: "The desktop window has a Manga tab over its own server's manga routes"
category: decision
status: active
tags: [manga, desktop, shell, server, mangafire]
created: "2026-12-29T17:45:13"
updated: "2026-12-31T04:15:04"
---

<!-- compiled_truth -->
The desktop window (`shell/`) has a Manga tab. The server answers `/api/manga/*` in Node (`server/src/manga.mjs`, wired in `server/src/server.mjs` before the existing `/api/manga/page` image proxy); the Compose tab (`shell/overrides/composeApp/src/commonMain/kotlin/com/nuvio/app/features/manga/`) is the client. The tab never calls mangafire.to: signing, the CDN referer and the shelf all stay in Node.

Server (`server/src/manga.mjs`): mirrors the phone's `/manga/*.json` contract under `/api/manga/` — `trending`, `search`, `title`, `chapters`, `pages`, `filters`, `library`, `pos`, `read`, `size` (trailing `.json` accepted; `/api/manga/page` is not handled here; unknown `/api/manga/*` answers 404 JSON). `POST /api/manga/library` (`addToLibrary`) accepts an optional `chapters` count, and `GET /api/manga/library?chapters=<n>` stores it too, so a title added from the desktop keeps its chapter total for the shelf row. MangaFire v2 is called with the vendored signer (`server/vendor/mangafire-polyfill.js`, now a third target of `server/scripts/mangafire-signer.mjs`): `signer.a(config, getUri)` and `signer.r` for `x-enc`/octet-stream answers; endpoints `/titles/top`, `/titles`, `/titles/<hid>`, `/titles/<hid>/chapters` (walks `meta.has_more` up to 5 pages; `language=en` then fallback), `/chapters/<id>` (`data.pages.items[]`), `/filter-options`. `mfGet` repairs once on a repairable failure (401/403/404 or `key_retired`/`out of date`): `repairSigner()` fetches the live chunks, rebuilds, validates, writes `server/data/mangafire-signer.js` (env `HANIME_MANGA_SIGNER`) and reloads, then retries. Page URLs are rewritten to this server's `/api/manga/page?u=…` proxy at request time, so page images get the site referer. The local store is `server/data/manga.json` (env `HANIME_MANGA_DATA`) with the phone's shape: `library`, `pos`, `read`, `size`; positions carry `{id,title,poster,chapter,number,page,pages,at}`; read marks are a set of chapter numbers; chapter count is the highest whole chapter number. `composeApp/build.gradle.kts` `syncHanimeServer` bundles `scripts/mangafire-signer.mjs` and `vendor/**`, so the installed app can sign and self-repair.

Desktop UI: `AppScreenTab.kt` gains `Manga` between `Library` and `Settings` (`toNativeNavigationTab()` maps it to `NativeNavigationTab.Home`); `MainTabsDestination.kt` adds the fifth floating-bar item (`FloatingNavigationItem` with `MangaIcon`, label "Manga"); `AppShellComponents.kt` adds the hover-sidebar `DesktopSidebarItem` and the `AppTabHost` branch calling `MangaScreen(modifier, topChromePadding = state.topChromePadding)`; `MainAppContent.kt` adds `AppScreenTab.Manga -> Unit` in `handleRootTabClick`. `features/manga/MangaApi.kt` uses `httpRequestRaw` to `http://127.0.0.1:8787` with kotlinx.serialization models and copies the phone's pure helpers (`chapterNumberValue`, `mangaChapterTotal`, `uniqueChapters`, `readChapterWholeCount`); `addToLibrary(card, chapters)` sends `&chapters=` when it knows the total. `features/manga/MangaScreen.kt` holds the tab's own stack: Browse (adaptive grid of trending titles, search box with Enter/Search/Clear, "Continue reading" shelf row, Load more) refreshes the shelf each time it shows (`LaunchedEffect(route is MangaRoute.Browse)`), so a title added or removed on the Title screen is right on return; Title (poster, metadata, description, Add/Remove shelf, Start/Continue reading, chapter list with read ticks) passes the chapter total when adding; Reader (vertical page strip up to 1000 dp wide, Previous/Next chapter — the chapter list is newest first, so Next is index − 1). Reader details: each page holds a tall placeholder (`aspectRatio(0.7f)`) until `NuvioAsyncImage` reports success or error, so the "‹ Previous chapter / Next chapter ›" footer stays at the end of the chapter and never floats under a loaded page; each chapter gets its own `LazyListState` (`remember(route.id, route.index)`), so a new chapter opens at its first page (or its saved page), never at the previous chapter's index; the top-bar Prev/Next also save the current page before switching; opening marks the chapter read and saves position, page turns save debounced 500 ms, and leaving saves. `MangaIcon.kt` is the open-book vector. After the reader closes, the shelf and positions are re-read; `readRevision`/`libraryRevision` refresh marks and shelf state.

Shell: `shell/install-desktop.sh --stop` also ends the app's materialised Node server (`%LOCALAPPDATA%\SEKAI\server\src\server.mjs`) after `taskkill`, because a force-killed window leaves that server alive and the next launch reuses any server already answering 8787 (stale server code). Its running-window check captures `tasklist` output before grepping, because under `pipefail` `tasklist | grep -q` failed on SIGPIPE and treated a running window as closed.

Verified: `node --test test/manga.test.mjs test/mangafire-signer.test.mjs` 21 pass (includes a test that a title added with `chapters: 45` keeps the count); `npm run selftest` 254 pass. Live smoke on a temp port with temp data: trending (3 cards), search, title `hid=ro8ro`, chapters (309 rows, newest first), pages (111), page image through `/api/manga/page` 200 image/jpeg 163 KB, library add/list/remove, pos, read, size, filters, unknown route 404. Live check in the installed 1.0.12 window (jar `composeApp-desktop-d46059152231a63ae86a7ab02ba1bfe.jar`): Manga tab browse (trending grid, 30 titles), search "solo leveling", open Solo Leveling (`hid=52x0`), Add/Remove shelf reflected on Browse after Back, Add from Title keeps the chapter total (Blue Lock `chapters: 373` in the library JSON), read Ch. 0 and Ch. 0.1 (read ticks in the chapter list, "Continue reading · Ch. 0.1"), reader footer below the last page, scroll to bottom resumed, and chapter switch from Ch. 1 at page 15 to Ch. 2 opened at its cover and saved `chapter: "odde19v", number: "2", page: 0, pages: 129` (top-bar Next). `./shell/install-desktop.sh --stop --no-build` was run against the open window twice: it detected the window, stopped it and its Node server (0 listeners on 8787), and the installed copy matched the build.


## Timeline

- time: 2026-12-29T17:45:13
  kind: decision
  summary: "Created this page: The desktop window has a Manga tab over its own server's manga routes"
  source: "shell/overrides Manga tab, server/src/manga.mjs"
  affects: [desktop-manga-tab]

- time: 2026-12-29T17:45:55
  kind: decision
  summary: "Desktop Manga tab over server /api/manga/* routes"
  source: "shell/overrides/composeApp, server/src/manga.mjs, install run 2026-12-29"
  affects: [desktop-manga-tab]

- time: 2026-12-29T17:45:55
  kind: decision
  summary: "Added the desktop Manga tab: server /api/manga/* routes (MangaFire v2 + vendored signer, in-process repair, local shelf) and the Compose tab (browse, title, reader)"
  source: "server/src/manga.mjs, shell/overrides/composeApp Manga tab"
  affects: [desktop-manga-tab, mangafire-signer-auto-repair]

- time: 2026-12-29T19:56:14
  kind: decision
  summary: "Live-check fixes: shelf refresh on Browse, chapters carried on add, reader page placeholders and permanent footer, per-chapter list state, --stop kills the app server"
  source: "shell/overrides MangaScreen.kt+MangaApi.kt, server/src/manga.mjs, shell/install-desktop.sh, live check 2026-12-29"
  affects: [desktop-manga-tab]

- time: 2026-12-29T19:56:14
  kind: evidence
  summary: "Live check of the installed Manga tab found and fixed: stale shelf on return to Browse, missing chapter total on add, footer floating over unloaded pages, chapter switch keeping old scroll index, --stop leaving the app's Node server on 8787; reverified in the installed 1.0.12 build"
  source: "live check 2026-12-29, jar d4605915, tests 21+254 pass"
  affects: [desktop-manga-tab]

- time: 2026-12-31T04:15:04
  kind: note
  summary: "Desktop Manga 403 (2026-12-31): in-app signer repair failed because the new chunk changed the anti-tamper probe shape; buildVendored now accepts both shapes, the vendored signer was rebuilt, and the reinstalled app serves /api/manga/trending again"
  source: "live check 2026-12-31, tests 22 pass, installed app 1.0.13"
  affects: [desktop-manga-tab, mangafire-signer-auto-repair]
