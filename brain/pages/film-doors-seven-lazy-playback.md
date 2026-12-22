---
id: film-doors-seven-lazy-playback
title: "Films use cinehd's seven doors, with Orion first and lazy playback links"
category: decision
status: active
tags: [films, cinehd, phone, website]
created: "2026-12-20T02:18:34"
updated: "2026-12-22T02:32:46"
---

<!-- compiled_truth -->
Films and series use cinehd's seven doors in cinehd's order: **Orion, Max, Vidpro (vixsrc), V2, Premium, 4K, Vidfast**. Orion's embeds are `https://player.cinehd.tw/embed/movie/<tmdb>?autoplay=1` and `https://player.cinehd.tw/embed/tv/<tmdb>/<season>/<episode>?autoplay=1`.

- **Website Worker:** `site/worker.js` returns all seven doors as `ok: true, note: null` and does not probe them. Probes from Cloudflare egress get 403/523/530 while visitor browsers and PC get 200/HTML, so probing would wrongly disable every door. The player iframe loads the door directly.
- **Node and phone probes:** Node (`server/src/fmovies.mjs`) and the phone (`Fmovies.java`) still knock per door for the website/player list. For in-app playback Vidpro is first (`IN_APP_FIRST`), then the remaining six in order.
- **Stream lists never resolve eagerly:** Node `addon.mjs` lists `/play/films/<type>/<slug>?door=<label>` links (one no-door entry plus one per live door, named `Hanime · in-app · <door>`). The phone's `SekaiServer.filmStreams` lists one loopback link per door in `inAppOrder(preferredDoor)` order, with `name` and `title` set to the door label (`Orion`, `Max`, …) and `description` `Films · In-app` (Nuvio's StreamItem displays `name` as its label, so the old `name: "Films"` hid every door). `/play/films/(movie|tv)/<slug>?season=&episode=&door=` resolves lazily when the player opens the link and answers 302 to the relay (404 when no door plays); `door` only reorders the walk, so a dead named door falls through. The phone's `Resp` supports 302 `Found` with a `location` header.
- **vixsrc params:** vixsrc's embed now leaves `masterPlaylist.url` bare and puts `token`, `expires`, `asn` in `masterPlaylist.params`. `Vixsrc.playlistIn` (phone) and Node's vixsrc door must append those query parameters; the bare playlist URL answers 403.


## Timeline

- time: 2026-12-20T02:18:34
  kind: decision
  summary: "Created this page: Films use cinehd's seven doors, with Orion first and lazy playback links"
  source: 2026-12-20 films/Orion/lazy phone work
  affects: [film-doors-seven-lazy-playback]

- time: 2026-12-20T02:18:34
  kind: decision
  summary: "Seven cinehd doors with Orion first; stream lists stay lazy; Worker does not probe; vixsrc needs params"
  source: 2026-12-20 films/Orion/lazy phone work
  affects: [film-doors-seven-lazy-playback]

- time: 2026-12-22T02:32:46
  kind: decision
  summary: "Film doors and hosts now come from config/endpoints.json (endpoints-remote-config); resolved doors are play-checked and the last good provider leads (play-check-and-last-good-provider)"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [film-doors-seven-lazy-playback]
