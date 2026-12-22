---
id: phone-anime-offline-downloads
title: The phone saves an anime episode as one local video file and plays it as an Offline stream
category: decision
status: active
tags: [anime, offline, downloads, phone]
created: "2026-12-22T02:32:44"
updated: "2026-12-22T02:32:44"
---

<!-- compiled_truth -->
An anime episode is an HLS chain behind the relay, so it cannot be saved with a plain download. The phone saves it whole and plays it from its own disk.

- **`AnimeOffline.java`** (shell): one worker thread and a queue, like `MangaOffline`. A job calls `SekaiServer.animeCandidates(anime, ep, null)` and tries each candidate in order: follows the playlist chain (`HlsRelay.body`, `playlistBody`, `firstVariant`, `follow`, up to 4 master hops), refuses `#EXT-X-MAP` (fMP4) and non-AES-128 encryption, fetches every segment with the link's profile, unseals flixcloud segments (`HlsRelay.segmentBody`) and decrypts `AES-128` (IV from `IV=` or the segment sequence number), and fuses the plaintext into `filesDir/anime-offline/<anime>-ep<n>.ts` (written `.part` then renamed). Index: `anime-offline/index.json`. Caps: 5000 segments, 4 GB. A failed job keeps its row with the reason; queueing it again retries.
- **Routes** (`SekaiServer`): `/anime/offline.json` (items, active, bytes), `/anime/offline/download.json?id=&ep=&title=&episode=`, `/anime/offline/remove.json?id=`. `animeStreams` prepends `AnimeOffline.stream(key, ep)`: `{name: "Offline", title: <episode>, url: "file://<abs path>"}` — Nuvio's player opens `file://` through Media3's `DefaultDataSource`, so no loopback byte serving is needed.
- **UI** (`AnimeDownloads.kt`, `AnimeDownloadPicker.kt`, `DownloadsScreen.kt`): the Downloads screen has an "Anime" section (state, percent, size, remove, retry on failed) and a + button that opens a picker: the addon's own `/addon/catalog/series/anime-trending.json` (or `.../search=<q>.json`) lists titles and `/addon/meta/series/ha:an:<id>.json` lists episodes; picking one calls the download route. `AnimeDownloads.watch()` polls until `active <= 0`.


## Timeline

- time: 2026-12-22T02:32:44
  kind: decision
  summary: "Created this page: The phone saves an anime episode as one local video file and plays it as an Offline stream"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [phone-anime-offline-downloads]

- time: 2026-12-22T02:32:44
  kind: decision
  summary: The phone saves an anime episode as one local video file and plays it as an Offline stream
  source: "2026-12-22 follow-up items, commit pending"
  affects: [phone-anime-offline-downloads]
