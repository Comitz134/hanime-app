---
slug: architecture
title: System architecture
role: system architecture
updated: "2026-12-29T17:46:26"
---

# System architecture

## Overview

Two layers: a local proxy that owns everything upstream, and clients that never
speak to it. The apps are forks of finished Nuvio apps carried as `overrides/`
slices (see [[fork-carried-as-overrides]]): `shell/` (NuvioDesktop) and
`shell-mobile/` (NuvioMobile, with `SekaiServer` serving the catalogue on
loopback in-process). The desktop window has a Manga tab that reads MangaFire
through `server/src/manga.mjs` on loopback ([[desktop-manga-tab]]). The public website (`site/`) runs on Vercel (static
`site/public/` plus the Node Function `api/[...path].js` over `worker.js`) and is
the only web client. The old `android/` WebView app, the Flutter
`mobile/` app, the `server/public/` web bundle and the desktop `server/client/`
bundle were retired and removed on 2026-12-20
([[old-clients-retired-ci-on-github]]). Signed in, the website uses the shared
SEKAI account (Supabase) for profiles, library, watching, history and the manga
shelf ([[website-account-profiles-sync]]). See
[[website-on-vercel]] for what the website can and cannot do.

## Module graph

```mermaid
graph TD
  subgraph Clients
    Shell[shell/ NuvioDesktop fork]
    Mobile[shell-mobile/ NuvioMobile fork]
    Website[site/ website in a browser]
    Addon[Stremio addon consumer]
  end
  subgraph Server[server/ zero-dep Node API]
    Api[server.mjs routes]
    Anime[hanime.mjs catalogue + playback]
    Films[fmovies.mjs TMDB + seven doors]
    Manga[server manga routes + mangafire]
    Mal[mal.mjs MyAnimeList]
    Al[anilist proxy]
    Browser[browser.mjs CDP resolver]
    Hls[hls.mjs relay + playlist rewrite]
    Store[session.mjs / token.mjs / cache]
    AddonM[addon.mjs Stremio]
  end
  subgraph Site[site/ public website on Vercel]
    Assets[site/public desktop-look front end]
    Worker[api/[...path].js → worker.js Vercel Function]
  end
  Upstream[(upstream site, cinehd doors, mangafire, TMDB, MAL, AniList)]
  Shell --> Api
  Mobile --> Api
  Addon --> AddonM
  Api --> Anime & Films & Manga & Mal & Al
  Anime & Films --> Browser
  Browser --> Upstream
  Anime & Films & Manga --> Upstream
  Mal & Al --> Upstream
  Anime & Films --> Hls
  Hls --> Upstream
  Browser2[visitor browser] --> Assets
  Assets -->|AniList, mangafire v2 API| Upstream
  Assets -->|Keiyoushi web sources| Worker
  Assets -->|/api/anime, /api/fmovies, /api/mal, /api/manga/*| Worker
  Worker -->|LunarX, TMDB, cinehd doors, MAL, manga source proxy| Upstream
```

## Constraints

- **One proxy, no per-client credentials.** Upstream auth lives in `session.mjs`
  and `token.mjs`; a client never holds it.
- **Playback must be a URL a native player can hold.** Hence the loopback relay:
  upstream playlists are referer-bound and short-lived.
- **Film playback is lazy.** Door pages hold only a player page; stream lists
  return `/play/films/…?door=<label>` links and resolution runs when the player
  opens one. There are seven cinehd doors with Orion first
  ([[film-doors-seven-lazy-playback]]).
- **No npm dependencies in `server/`.** A dependency-free server is also a
  dependency-free upgrade for a machine that just wants to watch something.
  `server/` is API-only; it no longer bundles a web client.
- **The fork boundary is `overrides/`.** Upstream is fetched into `.upstream/`
  by `sync.sh` and the overrides are laid on top of it, so upstream updates
  stay applicable.
- **The phone app keeps the old shell's package id and signing key.** That is
  what makes an installed 1.0.x app update into the new one, and it is why the
  release key (`keystore/release.jks`, gitignored) is an operational asset, not
  a detail.
- **The website has no Node server.** `site/worker.js` holds the routes the
  website calls and runs as one Vercel Node Function (`site/api/[...path].js`);
  AniList and the MangaFire v2 catalog are called by the browser itself,
  Keiyoushi web manga sources run in the browser and reach manga sites through
  the Function's `/api/manga/*` routes (see [[website-manga-sources]]), and
  mfcdn reader images cannot be proxied from a Cloudflare Worker or Vercel
  Function (see [[website-on-vercel]]). The Function does not probe film doors.
- **Manga on the desktop stays behind the server.** The Manga tab speaks only
  to `server/src/manga.mjs` (`/api/manga/*`): the vendored signer signs the
  MangaFire calls, repairs itself in-process when the key rotates, page images
  go through `/api/manga/page`, and the shelf, positions and read marks live in
  `server/data/manga.json` ([[desktop-manga-tab]]).
- **CI is on GitHub Actions.** `.github/workflows/ci.yml` runs server tests,
  the worker/adapter syntax check, phone JVM tests and a debug APK build
  ([[old-clients-retired-ci-on-github]]).
