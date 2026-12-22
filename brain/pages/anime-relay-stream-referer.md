---
id: anime-relay-stream-referer
title: "The HLS relay tries each stream's own Referer/Origin first; flixcloud media hosts answer 404 to anything else"
category: concept
status: active
tags: [anime, relay, hls, referer, flixcloud, phone]
created: "2026-12-21T23:57:53"
updated: "2026-12-22T02:32:46"
---

<!-- compiled_truth -->
The phone's HLS relay (`shell-mobile/overrides/androidApp/src/main/java/app/hanime/shell/HlsRelay.java`) fetches each playlist, key and segment for the player and serves them again on the loopback server. Upstream hosts check `Referer`/`Origin`, and the answer for the wrong pair is often 404 - not 401 or 403.

- `HlsRelay.profiles(link)` returns the Referer/Origin pairs to try, in order. LunarX-only hosts and foreign hosts keep the old order: the stream's own referer, then the host's own origin, then the other, then none.
- A link with a key (`link.key != null`) is flixcloud's. Its media hosts are not under flixcloud.cc (for example `fernbucket.cc`) and answer 404 when the Referer is not the playlist's. Before the fix the relay tried the host's own origin first, got 404 on every variant and segment, turned that into 502, and the player stayed on "buffering" forever. Now the link's own `{referer, origin}` profile goes first, then the host's own origin, then none.
- Verified on the phone 2.0.20 (52070e9f) with the anime stream from `/addon/stream/series/ha:an:207191:1:1.json`: master 200, variant 200, key 16 bytes 200, four video segments 200 `video/mp2t` (268-506 KB), audio playlist, key and segment 200.


## Timeline

- time: 2026-12-21T23:57:53
  kind: decision
  summary: "Created this page: The HLS relay tries each stream's own Referer/Origin first; flixcloud media hosts answer 404 to anything else"
  source: "phone 2.0.20 session, HlsRelay.java"
  affects: [anime-relay-stream-referer]

- time: 2026-12-21T23:57:53
  kind: decision
  summary: Record the flixcloud referer profile order that fixes the anime relay 502/buffering
  source: "phone 2.0.20 session, HlsRelay.java"
  affects: [anime-relay-stream-referer]

- time: 2026-12-21T23:57:54
  kind: evidence
  summary: "Phone check of the relay fix on 52070e9f (2.0.20): master, variant, key (16 B) and four video segments 200 video/mp2t 268-506 KB; audio playlist, key and segment 200."
  source: "sekai-220-anime-check.mjs, adb 52070e9f"
  affects: [anime-relay-stream-referer, lunarx-api-host-and-origin]

- time: 2026-12-22T00:49:17
  kind: note
  summary: "Released phone 2.0.20 (versionCode 220) and GitHub release v2.0.20 (app.hanime.shell-220.apk, sha256 6f7eef32..., 128200983 bytes); website polyfill rebuilt for build a41e8de0."
  source: "publish-apk.mjs, publish-github.mjs 2026-12-22"
  affects: [anime-relay-stream-referer]

- time: 2026-12-22T02:32:46
  kind: decision
  summary: "Anime streams are play-checked before listing and the last good provider is remembered in prefs sekai-play; offline episodes play as an Offline stream from a local file"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [anime-relay-stream-referer]
