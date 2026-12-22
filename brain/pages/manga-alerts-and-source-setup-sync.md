---
id: manga-alerts-and-source-setup-sync
title: "New-chapter shelf alerts, new-chapter markers on the website, and the manga source setup carried in the account"
category: decision
status: active
tags: [manga, alerts, sync, account, phone, website]
created: "2026-12-22T02:32:45"
updated: "2026-12-22T02:32:45"
---

<!-- compiled_truth -->
- **Phone shelf alerts** (`ShelfAlerts.java`): prefs `sekai-alerts` (`enabled`, default on). `maybeCheck(context, force)` is a single-flight daemon check: for each title in `Manga.library()` it compares the newest chapter from `Manga.chapters(hid)` with the snapshot in prefs `seen` (a missing snapshot is recorded, not alerted), skips titles already read to the newest chapter, and posts a notification on channel `shelf_alerts` (POST_NOTIFICATIONS asked on API 33+) that opens the launch intent. Runs 25 s after boot (`/manga/alerts.json?check=1`) and from a WorkManager periodic worker (6 h, network connected, unique name `sekai-shelf-alerts`, `ShelfAlertsWorker.kt`, scheduled in `NuvioApplication.onCreate`). Route `/manga/alerts.json` (`on=1|0` toggles, `check=1|force`). Toggle: Settings → Manga sources → "New chapter alerts" (`MangaAlerts.kt`).
- **Website markers**: `library.js` keeps a 30-min cache (`NEW_TTL_MS`) and `refreshNew(saved)` compares `entry.chapters` with the newest chapter of `api.mangaChapters(id)` (manga) or `progress.total || entry.total` with `api.animeEpisodes(id)` (anime), showing "N new chapter(s)" / "N new episode(s)" in the card meta (no push). `anime.js` `savedEntry()` now stores `total = max(details.eps, maxEp)`.
- **Source setup in the account** (blob v5 feature `manga_sources`, a JSON string `{"default": "<id>", "enabled": ["<id>", ...], "at": <ms>}`): ids are `mangafire` or `kei:<package>:<lang>` (phone `MangaSources.canonicalId` strips `eu.kanade.tachiyomi.extension.` from the Mihon package and lower-cases the lang; the website already uses `kei:<pkg>:<lang>`). Each side stamps `at` when a switch or the default changes and the newer setup wins; nothing is exported before it has been read.
  - Phone: `MangaSources.setup()` / `applySetup(enabledJson, default, at)` behind `/manga/sources/setup.json` (GET reads; GET with `enabled`/`default` applies; for Mihon repos the index is loaded so remote-enabled sources can be installed); `MangaSourcesSync.kt` (`setupPayload`, `applyRemote`, `version`; pure `parseSourceSetup`/`sourcesRemoteWins` tested by `MangaSourcesSyncTest`); wired in `ProfileSettingsSync` (`manga_sources` feature, export, apply, signature flow) and `MangaSourcesApi.write`/`toggleExtension` call `onChanged`.
  - Website: `manga-sources.js` `sourceSetup()` / `applySourceSetup()` (localStorage `sekai:web:manga-sources-at:v1`, onboarding marked seen on apply); `account-sync.js` pulls (applies when remote `at` is newer), pushes `manga_sources` in `pushMangaBlob` only when local `at` is newer, and pushes on `sekai:manga-sources`.


## Timeline

- time: 2026-12-22T02:32:45
  kind: decision
  summary: "Created this page: New-chapter shelf alerts, new-chapter markers on the website, and the manga source setup carried in the account"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [manga-alerts-and-source-setup-sync]

- time: 2026-12-22T02:32:45
  kind: decision
  summary: "New-chapter shelf alerts, new-chapter markers on the website, and the manga source setup carried in the account"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [manga-alerts-and-source-setup-sync]
