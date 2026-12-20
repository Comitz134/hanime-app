---
id: manga-default-source
title: Manga default source can be a Keiyoushi source
category: concept
status: active
tags: [manga, website, phone, settings]
created: "2026-12-20T04:18:07"
updated: "2026-12-20T04:19:34"
---

<!-- compiled_truth -->
The manga home/browse catalogue is selectable per client. MangaFire stays the default until the reader picks another enabled Keiyoushi source.

## Website (`site/public/js/`)

- `manga-sources.js` stores the default in localStorage `sekai:web:manga-default:v1` (`''` or `'mangafire'` means MangaFire; any other value is a Keiyoushi web-port source id). `defaultSourceId()`, `setDefaultSource(id)` and `defaultSource()` (returns the enabled source entry, or null for MangaFire) are the API. `setSourceEnabled(id, false)` and `removeMangaRepo(url)` clear a default that was switched off or removed.
- Settings -> Manga sources renders a `Default manga source` select with MangaFire and every enabled web source (from `enabledSources()`).
- `home.js` loads the Manga shelf from `extPopular` when a web source is default and labels it `Manga · <name>`; otherwise it uses MangaFire's `mangaTrending`.
- `search.js`: Discover -> All Manga shelf, Discover -> Manga main grid (`extPopular`, paginated) and the main `Manga` shelf of keyword results (`extSearch`) use the default. Discover -> Manga shows a `Default source: ... · Change` note. Other enabled sources stay in source shelves, and MangaFire appears as an extra shelf when a web source is default. Keyword search still asks MangaFire plus all enabled web sources.
- When the stored default is stale or disabled, `defaultSource()` falls back to MangaFire.

## Phone (`shell-mobile/overrides/`)

- Server (`MangaSources.java`): the default id is stored in SharedPreferences `sekai-manga` under `default.v1`; `setDefault(id)` accepts only an enabled installed source (including built-in `mangafire`); `primary()` returns the saved enabled source, else the first enabled source. `keepDefaultValid()` clears a default when it is turned off, removed, or lost on refresh. `state()` includes `"default"` (the effective primary id). `Manga.trending` and blank-keyword browse/filters use `primary()`; keyword search still asks every enabled source but reorders results so the default source's group is first.
- HTTP: `GET /manga/sources/default.json?id=<sourceId>` sets the default (400 with a message when the source is off or missing).
- UI (`MangaSourcesSettings.kt`): Settings -> Manga sources has a `Default source` row showing the current default; tapping opens `DefaultSourceDialog` listing enabled sources with a check mark. `MangaSourcesApi.setDefault(id)` calls the route; `MangaSourcesState.default` carries the effective id. `MangaScreen` calls `MangaSourcesApi.ensureLoaded()` and keys the feed's load effect on `state.default` so switching the default refreshes Home/browse.

## Boundary

The default chooses Home/browse and the primary Manga shelf; keyword search remains across all enabled sources. The setting is local to each client (website localStorage; phone app prefs) and is not account-synced.


## Timeline

- time: 2026-12-20T04:18:07
  kind: decision
  summary: "Created this page: Manga default source can be a Keiyoushi source"
  source: default-source feature 2026-12-20
  affects: [manga-default-source]

- time: 2026-12-20T04:19:34
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "site/public/js/manga-sources.js, home.js, search.js, settings.js; shell-mobile MangaSources.java, MangaSourcesApi.kt, MangaSourcesSettings.kt, MangaScreen.kt; verified 2026-12-20"
  affects: [manga-default-source]
