---
slug: architecture
title: System architecture
role: system architecture
updated: "2026-12-18T20:16:26"
---

# System architecture

---
slug: architecture
title: System architecture
role: system architecture
updated: "2026-12-18T04:55:43"
---

# System architecture

## Overview

Two layers: a local proxy that owns everything upstream, and clients that only
never speak to it. The clients are forks of finished Nuvio apps carried as
`overrides/` slices (see [[fork-carried-as-overrides]]), so the layer boundary is
the only thing that keeps them maintainable.

The public website (`site/`) has its own desktop-look front end in
`site/public/` (styled after the desktop app) on a Cloudflare Worker instead of
the local proxy; the old web client stays at `server/public/`. See
Signed in, it uses the shared SEKAI account (Supabase) for profiles, library, watching, history and the manga shelf ([[website-account-profiles-sync]]). See [[website-on-cloudflare-worker]] for what the website can and cannot do.

## Module graph

```mermaid
graph TD
  subgraph Clients
    Shell[shell/ NuvioDesktop fork]
    Mobile[shell-mobile/ NuvioMobile fork]
    Web[server/public old web client PWA]
    Addon[Stremio addon consumer]
    Old[android/ retired 1.0.42]
  end
  subgraph Server[server/ zero-dep Node]
    Api[server.mjs routes]
    Anime[hanime.mjs catalogue + playback]
    Films[fmovies.mjs TMDB + six doors]
    Manga[server manga routes + mangafire]
    Mal[mal.mjs MyAnimeList]
    Al[anilist proxy]
    Browser[browser.mjs CDP resolver]
    Hls[hls.mjs relay + playlist rewrite]
    Store[session.mjs / token.mjs / cache]
    AddonM[addon.mjs Stremio]
  end
  subgraph Site[site/ public website]
    Assets[site/public desktop-look front end via env.ASSETS]
    Worker[worker.js Cloudflare Worker]
  end
  Upstream[(upstream site, cinehd doors, mangafire, TMDB, MAL, AniList)]
  Shell --> Api
  Mobile --> Api
  Web --> Api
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
  Assets -->|/api/anime, /api/fmovies, /api/mal, /api/manga/page| Worker
  Worker -->|LunarX, TMDB, cinehd doors, MAL| Upstream
```

## Constraints

- **One proxy, no per-client credentials.** Upstream auth lives in `session.mjs`
  and `token.mjs`; a client never holds it.
- **Playback must be a URL a native player can hold.** Hence the loopback relay:
  upstream playlists are referer-bound and short-lived.
- **No npm dependencies in `server/`.** A dependency-free server is also a
  dependency-free upgrade for a machine that just wants to watch something.
- **The fork boundary is `overrides/`.** Upstream is fetched into
  `.upstream/` by `sync.sh` and the overrides are laid on top, so upstream
  updates stay applicable.
- **The phone app keeps the old shell's package id and signing key.** That is
  what makes an installed 1.0.x app update into the new one, and it is why the
  release key is an operational asset, not a detail.
- **The website has no Node.** `site/worker.js` answers only the routes the
  website calls; AniList and the MangaFire v2 catalog are called by the browser
  itself, and mfcdn reader images cannot be proxied from a Worker (see
  [[website-on-cloudflare-worker]]).
