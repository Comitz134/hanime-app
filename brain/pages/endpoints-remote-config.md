---
id: endpoints-remote-config
title: "Provider endpoints come from config/endpoints.json, fetched from raw GitHub and merged over bundled defaults"
category: decision
status: active
tags: [endpoints, config, anime, films, phone, website, server]
created: "2026-12-22T02:32:43"
updated: "2026-12-22T02:54:50"
---

<!-- compiled_truth -->
Provider addresses live in `config/endpoints.json` at the repo root and are served from `https://raw.githubusercontent.com/Comitz134/hanime-app/main/config/endpoints.json`. Updating a host is a push to `main`: no deploy and no app release.

## The file

- Keys: `lunarx.api` / `lunarx.referer`, `flixcloud.origin` / `flixcloud.referer`, `vixsrc.origin`, and `filmDoors` (7 doors: `id`, `label`, `movie` and `tv` URL templates that carry `{id}`), plus an `updated` stamp.
- Merge rules (same on every client): a remote field is used only when it is an `https://` URL; a door is used only when its `origin`/`referer` are https and its templates carry `{id}`; missing, malformed or empty parts keep the bundled defaults. A remote file that does not parse changes nothing.

## Clients

- **Node server** (`server/src/endpoints.mjs`): `DEFAULT_ENDPOINTS`, `mergeEndpoints`, `endpoints()`, `refreshEndpoints()`; `server.mjs` refreshes at listen and every 6 h; the last good merged config is cached in `server/data/endpoints.json`. `anime.mjs` (LunarX), `flixcloud.mjs`, `providers.mjs` and `fmovies.mjs` read through `endpoints()`.
- **Website Worker** (`site/worker.js`): its own `DEFAULT_ENDPOINTS`/`mergeEndpoints`/`endpoints()` with an edge-cached fetch; used by `handleAnimeEpisodes`, `playerSources` and `handleFmoviesPlayer`.
- **Phone** (`Endpoints.java`): prefs `sekai-endpoints`, 6 h TTL, 10 min retry after a failure; `Endpoints.warm` runs from `SekaiServer.setContext`; `Anime.java`, `FlixCloud.java`, `Subtitles.java`, `Fmovies.java`, `Vixsrc.java` read `Endpoints.lunarx()`, `flixOrigin()`, `vixsrcOrigin()`, `filmDoors()`.
- Tests: `server/test/endpoints.test.mjs`.

## Checks

- `node --test test/*.test.mjs` in `server/`: 240/240 pass; `node --check` on worker and site scripts passes. The live canary checks that the remote file is served and every URL in it is https.


## Timeline

- time: 2026-12-22T02:32:43
  kind: decision
  summary: "Created this page: Provider endpoints come from config/endpoints.json, fetched from raw GitHub and merged over bundled defaults"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [endpoints-remote-config]

- time: 2026-12-22T02:32:43
  kind: decision
  summary: "Provider endpoints come from config/endpoints.json, fetched from raw GitHub and merged over bundled defaults"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [endpoints-remote-config]

- time: 2026-12-22T02:54:50
  kind: evidence
  summary: "config/endpoints.json is on main (raw URL 200); canary endpoints check passes (updated=2026-12-22, 7 film doors)"
  source: 2026-12-22 release 2.0.21
  affects: [endpoints-remote-config]
