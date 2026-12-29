---
slug: stack
title: Tech stack
role: tech-stack choices
updated: "2026-12-29T17:46:26"
---

# Tech stack

## Technology choices

| domain | candidates | decision | rationale |
|---|---|---|---|
| API server | Express / Fastify / zero-dep Node | zero-dependency Node, built-in `http` | one process to start, nothing to install, and the whole value is proxying plus caching, not framework features |
| Catalogue | scrape HTML per request / fetch the open JSON endpoint | fetch the site's own `search_hvs` document once, cache 10 minutes, filter and page locally | the endpoint returns the entire library (~3.4 MB, 3,429 titles) and ignores paging parameters; local filtering is faster than the site |
| Playlist extraction | parse the player page / drive a browser | borrow the machine's Chrome or Edge over CDP through Node's built-in WebSocket | the stream URL is signed by the player's JavaScript and exists only after it runs; CDP avoids a headless dependency |
| Media delivery | hand the client the upstream URL / relay it | loopback HLS relay with the door's referer attached | upstream URLs are referer-bound and expire; the relay is the only stable URL a native player can hold |
| Desktop app | keep `desktop/` / fork a finished client | fork NuvioDesktop as `shell/` (Kotlin + Compose, native mpv), with this fork's own Manga tab ([[desktop-manga-tab]]) | the purpose-built window was a viewer; the fork is a finished streaming app |
| Phone app | fork NuvioMobile as `shell-mobile/` | Kotlin + Compose, published as `app.hanime.shell` signed with the old shell's key; old `android/` and `mobile/` apps were removed | keeps the package id, so an installed 1.0.x shell updates in place instead of being reinstalled |
| Web client | old `server/public/` bundle / website only | `site/` on Vercel (static `public/` + Node Function over `worker.js`) is the only web client; old bundle removed | one web front end to keep working; server/ stays API-only |
| Films catalogue | f-movies.org scrape / TMDB | TMDB for catalog, details and episodes; cinehd's seven doors (Orion, Max, Vidpro, V2, Premium, 4K, Vidfast) on Node, desktop, website and phone (`shell-mobile/.../Fmovies.java`); stream lists are lazy `/play/films/…` links | TMDB is a documented API; the doors are the only place the playlists exist (see [[film-doors-seven-lazy-playback]]) |
| Manga progress | boundary from one saved position / stored set of chapter numbers | the stored set, with the boundary only as the fallback for a title with no record | a boundary claims every chapter below the last one, including the ones a jumping reader never opened (see [[manga-read-record]]) |
| Manga | mangafire.to + Keiyoushi web sources | the phone scrapes mangafire.to through its own Java routes; the desktop window's Manga tab reads `server/src/manga.mjs` (`/api/manga/*`: MangaFire v2, the vendored signer with in-process repair, a local shelf in `server/data/manga.json`; see [[desktop-manga-tab]]); the website uses MangaFire's browser API plus enabled Keiyoushi web sources (Tsuyoushi bundles in the browser, site API proxy; see [[website-manga-sources]]); the signer chunk is vendored and checked/repaired by `server/scripts/mangafire-signer.mjs` | the site is the catalogue; the reader keeps its position and its read record locally |
| Anime tracking | MyAnimeList / AniList | both, each behind its own page | readers arrive with one or the other already populated |
| Distribution | installer / self-update | GitHub releases: phone on `v<version>`, desktop as prereleases tagged `desktop-v<version>` | the two clients version independently and share one repository |
| CI | local checks only / GitHub Actions | GitHub Actions workflow runs server tests + worker/adapter syntax check and phone JVM tests + debug APK build on push/PR/manual | automatic tests and builds on GitHub (see [[old-clients-retired-ci-on-github]]) |
| Font/UI glass, icons | - | upstream Nuvio conventions, kept in `overrides/` | diverging from upstream would make `sync.sh` a merge every time |

## Open items

- No open stack item: the phone film backend (`shell-mobile/.../Fmovies.java`) and Node both read TMDB and offer the same seven cinehd doors with Orion first. The old `android/`, `mobile/` and old web bundle are retired and removed.
