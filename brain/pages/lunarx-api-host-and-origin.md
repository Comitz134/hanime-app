---
id: lunarx-api-host-and-origin
title: "LunarX's anime API moved to api.lunarx.cz and refuses the old lunarx.to Origin"
category: concept
status: active
tags: [anime, lunarx, server, phone, website]
created: "2026-12-20T03:39:55"
updated: "2026-12-20T03:40:26"
---

<!-- compiled_truth -->
LunarX moved its anime site to **lunarx.lol** and its API to **api.lunarx.cz**. The old `lunarx.to` site answers 301 to `lunarx.cz`; the old `api.lunarx.to` API answers 308 to `api.lunarx.cz` and keeps the caller's old `Origin` header across the redirect.

- **Origin rule (measured 2026-12-20):** `GET https://api.lunarx.cz/api/animes/v2/episodes?id=114340` and `/api/3rdprovider?anilist=114340&episode=6` answer **200 with no Origin** (and with `Origin: https://lunarx.lol`), but **400 `Origin is not allowed to make this request`** with `Origin: https://lunarx.to`.
- **Every client sends no Origin** and uses `Referer: https://lunarx.lol/` with `Accept: application/json` and a desktop Chrome User-Agent: Node `server/src/anime.mjs`, the website Worker `site/worker.js`, and the phone `Anime.java`. The Node server and phone used to send `Origin: https://lunarx.to`; that broke after the move (desktop episodes/player 502; phone 400/308). No Origin is safe across redirects.
- **Playback still resolves:** the flixcloud embed `https://flixcloud.cc/e/<id>?v=2` still carries `obfuscation_seed`, `w_payload`, the derived key fields and `subtitles`; `resolveStream` works. New variant playlists carry `#EXT-X-KEY:METHOD=AES-128,URI="key.bin"` and segments are raw AES-128-CBC MPEG-TS (no PNG/WebP header or XOR wrapper); the relay passes the key and raw segment through and the player decrypts. `unsealSegment` returning null now means "plain AES segment", not a failure.


## Timeline

- time: 2026-12-20T03:39:55
  kind: decision
  summary: "Created this page: LunarX's anime API moved to api.lunarx.cz and refuses the old lunarx.to Origin"
  source: 2026-12-20 LunarX update fix
  affects: [lunarx-api-host-and-origin]

- time: 2026-12-20T03:40:26
  kind: decision
  summary: "LunarX's anime API is api.lunarx.cz and refuses the old lunarx.to Origin; clients send no Origin"
  source: 2026-12-20 LunarX update fix
  affects: [lunarx-api-host-and-origin]

- time: 2026-12-20T03:40:26
  kind: evidence
  summary: "Measured LunarX's move to lunarx.lol / api.lunarx.cz and the old-Origin 400; fixed server, Worker and phone Anime clients; verified live episodes, player, subtitles and relay."
  source: 2026-12-20 LunarX update fix
  affects: [lunarx-api-host-and-origin, website-on-cloudflare-worker]
