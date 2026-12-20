---
id: manga-default-source
title: Manga default source can be a Keiyoushi source
category: concept
status: active
tags: [manga, website, phone, settings]
created: "2026-12-20T04:18:07"
updated: "2026-12-20T04:53:06"
---

<!-- compiled_truth -->
The manga home/browse catalogue is selectable per client. MangaFire stays the default until the reader picks another enabled Keiyoushi source. After the update, each browser or phone install sees a one-time setup popup to choose sources and a default.

## Website (`site/public/js/`)

- `manga-sources.js` stores the default in localStorage `sekai:web:manga-default:v1` (`''` or `'mangafire'` means MangaFire; any other value is a Keiyoushi web-port source id). `defaultSourceId()`, `setDefaultSource(id)` and `defaultSource()` (returns the enabled source entry, or null for MangaFire) are the API. `setSourceEnabled(id, false)` and `removeMangaRepo(url)` clear a default that was switched off or removed.
- Settings -> Manga sources renders a `Default manga source` select with MangaFire and every enabled web source (from `enabledSources()`).
- `home.js` loads the Manga shelf from `extPopular` when a web source is default and labels it `Manga · <name>`; otherwise it uses MangaFire's `mangaTrending`.
- `search.js`: Discover -> All Manga shelf, Discover -> Manga main grid (`extPopular`, paginated) and the main `Manga` shelf of keyword results (`extSearch`) use the default. Discover -> Manga shows a `Default source: ... · Change` note. Other enabled sources stay in source shelves, and MangaFire appears as an extra shelf when a web source is default. Keyword search still asks MangaFire plus all enabled web sources.
- When the stored default is stale or disabled, `defaultSource()` falls back to MangaFire.
- First-run popup: localStorage `sekai:web:manga-onboarding:v1` is the one-time flag. `mangaOnboardingSeen()` / `markMangaOnboardingSeen()` live in `manga-sources.js` (storage failure counts as seen, so the popup does not repeat every load). `app.js` calls `maybeShowMangaOnboarding()` from `manga-onboarding.js` at boot on every route, including the landing page, and the popup is marked seen as soon as it opens. Step 1 has a search bar filtering the seeded Keiyoushi web-port extensions (name/lang/pkg/version; enabled first; 150 shown with a narrow hint) and row clicks call `setSourceEnabled` immediately. Step 2 lists enabled Keiyoushi sources plus MangaFire, preselected to the saved default, and Finish calls `setDefaultSource`. Not now, Close, Escape or a backdrop click closes it; toggles made in step 1 stay, and the default changes only on Finish.

## Phone (`shell-mobile/overrides/`)

- Server (`MangaSources.java`): the default id is stored in SharedPreferences `sekai-manga` under `default.v1`; `setDefault(id)` accepts only an enabled installed source (including built-in `mangafire`); `primary()` returns the saved enabled source, else the first enabled source. `keepDefaultValid()` clears a default when it is turned off, removed, or lost on refresh. `state()` includes `"default"` (the effective primary id). `Manga.trending` and blank-keyword browse/filters use `primary()`; keyword search still asks every enabled source but reorders results so the default source's group is first.
- Server onboarding flag: SharedPreferences `sekai-manga` key `onboarding.v1` boolean is read into `onboardingDone` in `ensure()` and written by `persistOnboarding()`. `state()` includes `"onboarded"`. `completeOnboarding()` sets it true, persists and returns `state()`. HTTP `GET /manga/sources/onboarding.json` completes it.
- HTTP: `GET /manga/sources/default.json?id=<sourceId>` sets the default (400 with a message when the source is off or missing).
- UI (`MangaSourcesSettings.kt`): Settings -> Manga sources has a `Default source` row showing the current default; tapping opens `DefaultSourceDialog` listing enabled sources with a check mark. `MangaSourcesApi.setDefault(id)` calls the route; `MangaSourcesState.default` carries the effective id. `MangaScreen` calls `MangaSourcesApi.ensureLoaded()` and keys the feed's load effect on `state.default` so switching the default refreshes Home/browse.
- UI onboarding (`MangaOnboarding.kt`): `MainAppContent` calls `MangaOnboardingHost(visible = !launchOverlayVisible)`. The host calls `MangaSourcesApi.ensureLoaded()` (with retries) and shows `MangaOnboardingDialog` once `visible`, `state.repos` is non-empty and `state.onboarded` is false. The dialog opens the Keiyoushi repo through `MangaSourcesApi.open` (`KEIYOUSHI_REPO_URL` constant in `MangaSourcesApi.kt` is the fallback URL), flattens extensions into searchable sources (name, extension, language, package), initializes switches from repo detail, and toggles through `MangaSourcesApi.toggle(id, on)`. Step 2 lists enabled `state.sources` with the current default preselected; Finish calls `MangaSourcesApi.setDefault` then `MangaSourcesApi.completeOnboarding`; Not now or dismissing calls only `completeOnboarding`. `MangaSourcesApi.completeOnboarding()` calls the route and `MangaSourcesState.onboarded` (default true for old servers) drives visibility.
- Version for this change: phone 2.0.17 / 217 (`iosApp/Configuration/Version.xcconfig`).

## Boundary

The default chooses Home/browse and the primary Manga shelf; keyword search remains across all enabled sources. The setting and onboarding flag are local to each client (website localStorage; phone app prefs) and are not account-synced. The phone popup lists Keiyoushi sources via the repository detail endpoint, so the Keiyoushi repository must be installed (it is seeded and falls back to `KEIYOUSHI_REPO_URL` if missing). The website popup uses the seeded Keiyoushi web port (Tsuyoushi), not Android extensions.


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

- time: 2026-12-20T04:53:06
  kind: decision
  summary: "Manga default source is selectable, with a one-time first-run setup popup on website and phone"
  source: "onboarding update 2026-12-20: manga-onboarding.js, app.js, manga-sources.js, style.css; MangaSources.java, SekaiServer.java, MangaSourcesApi.kt, MangaOnboarding.kt, MainAppContent.kt, Version.xcconfig; preview check 2026-12-20"
  affects: [manga-default-source]

- time: 2026-12-20T04:53:06
  kind: decision
  summary: "Added a one-time first-run popup on website and phone: search Keiyoushi sources, turn them on, then pick a default"
  source: "user request + preview verification 2026-12-20"
  affects: [manga-default-source]
