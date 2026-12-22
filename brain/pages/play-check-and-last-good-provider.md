---
id: play-check-and-last-good-provider
title: "A stream is play-checked before it leads the list, and the provider that played last leads next time"
category: decision
status: active
tags: [anime, films, relay, probe, provider, phone, website, server]
created: "2026-12-22T02:32:43"
updated: "2026-12-22T02:32:43"
---

<!-- compiled_truth -->
A source that resolves but does not play no longer leads the stream list.

- **Node server** (`server/src/playcheck.mjs`): `probePlayback(mediaUrl, {referer, key})` follows the master playlist to its first variant and reads the first bytes of the first segment (Range `bytes=0-1023`). `lastGood(channel)` / `rememberGood(channel, label)` keep the last good provider per channel in `server/data/last-good.json`. `/play/anime` orders wanted → lastGood('anime') → the rest, probes each candidate inside a budget (6 s) and remembers the winner; when no candidate passes it falls back to the first that resolved. `fmovies.mjs` prefers `lastGood('films')` and probes the resolved doors (at most 2 failed probes, fallback = first resolved). Tests: `server/test/playcheck.test.mjs`.
- **Phone** (`HlsRelay.plays` + `SekaiServer.animeStreams`): candidates come from `animeCandidates(key, ep, external)` (LunarX embeds resolved, last-good label first); `animeStreams` probes them (`PROBE_BUDGET_MS = 6_000`), moves the winner first and remembers it in prefs `sekai-play`; `rememberProbe`/`probeAnswer` also keep what the probe answered for Copy diagnostics. `animeCandidates` is shared with the offline downloader.
- **Website**: an iframe embed cannot be probed from the page, so `handleAnimePlayer(id, ep, prefer)` only reorders by the `prefer` query; `site/public/js/anime.js` remembers the last provider in localStorage `sekai:web:anime-provider:v1` (`lastProvider`/`rememberProvider`).
- Also: LunarX anime streams on the phone now list an "Offline" stream first when the episode is saved (see [[phone-anime-offline-downloads]]).


## Timeline

- time: 2026-12-22T02:32:43
  kind: decision
  summary: "Created this page: A stream is play-checked before it leads the list, and the provider that played last leads next time"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [play-check-and-last-good-provider]

- time: 2026-12-22T02:32:43
  kind: decision
  summary: "A stream is play-checked before it leads the list, and the provider that played last leads next time"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [play-check-and-last-good-provider]
