---
id: live-canary-github-action
title: A daily GitHub Action asks the live upstreams whether they still answer
category: decision
status: active
tags: [canary, ci, signer, mangafire, lunarx]
created: "2026-12-22T02:32:44"
updated: "2026-12-22T03:36:15"
---

<!-- compiled_truth -->
`.github/workflows/canary.yml` runs daily (`17 5 * * *`, UTC) and on `workflow_dispatch`: Node 22, `npm run canary` in `server/` (`server/scripts/canary.mjs`).

- Checks, each pass/fail with a detail and time: `endpoints` (the remote `config/endpoints.json` is served, parses, every URL is https, every film door's `movie` and `tv` templates are https and carry `{id}`), `mangafire` (see below), `lunarx` (`/api/animes/v2/episodes?id=21` returns rows), `embeds` (`/api/3rdprovider?anilist=21&episode=1` names embeds), `flixcloud` (the origin answers below 500), `vixsrc` (the origin answers below 500).
- Exit 1 when any check FAILS (so the workflow goes red); otherwise exit 0. A Markdown table is appended to `GITHUB_STEP_SUMMARY`. There is no `BLOCKED` state: a check passes or fails.
- `mangafire` tries the live API first (`checkSigner`: sign, fetch, decrypt, read the first title). That works from a residential IP (this PC) and is the path a local `npm run canary` takes (detail starts `live ·`).
- From a GitHub-hosted runner Cloudflare answers mangafire.to (home, API) and `s.mfcdn.nl` non-asset paths (the manifest) with its challenge HTML. Probed 2026-12-22 on ubuntu, windows and macos runners: all challenged; headless Chrome on the runner stays on "Performing security verification"; `mfcdn` asset chunks (`/build/mf24/assets/*.js`) DO answer 200 directly; public CORS proxies are dead or flaky (allorigins answered once, codetabs 521, corsproxy 401 needs a key, r.jina.ai blocked).
- On a challenge answer the check falls back to `checkSignerBuild` in `server/scripts/mangafire-signer.mjs`: it reads the web build manifest (`https://s.mfcdn.nl/build/mf24/manifest.json`) THROUGH the website Worker's manga proxy (`POST https://sekai-v0ij29.freebuff.site/api/manga/proxy`, `SEKAI_SITE_ORIGIN` overrides the origin). The Worker can read the mfcdn manifest and chunks (200), while the mangafire.to origin answers Worker requests with an openresty 404, so only the mfcdn asset URLs go that way.
- The vendored signer carries `// signer-chunk: polyfill-….js` next to `// site-build: …` (written by `buildVendored(..., build, chunk)`; the website updater has the same optional marker). `checkSignerBuild` compares it with the manifest's chunk: same chunk → rebuild the module from the manifest's chunks and compare the exact file text (mismatch = FAIL); different chunk → compare the two chunks' `Last-Modified` from the mfcdn headers; manifest chunk newer (or the vendored chunk no longer served, HTTP 404) = FAIL "MangaFire ships signer chunk … the vendored signer is from … — run --repair"; vendored chunk newer = PASS (the CDN caches the manifest up to 4 h, so right after a repair the manifest still names the previous build's chunk).
- The manifest is stale-cached right after a rotation: observed 2026-12-22 at 03:28 UTC, `age` 8629 s, naming the previous day's chunk while the home page already had build `607508c0…` and chunk `polyfill-mxy2bjt1CEwLrmJN.js`; a `?t=` query on the manifest URL answers 404, so the cache cannot be busted.
- First local run (2026-12-22) found the vendored MangaFire signer retired (`403 key_retired`): `node server/scripts/mangafire-signer.mjs --repair` rebuilt both copies (`site/public/js/mangafire-polyfill.js` and the phone asset) for site build `607508c07bc44ee06ba8bee282b69e3b` and the check then passed.
- The film door shape is `{id, label, movie, tv}`; the first canary draft checked the wrong fields and reported every door unusable, and was fixed before the first green local run.


## Timeline

- time: 2026-12-22T02:32:44
  kind: decision
  summary: "Created this page: A daily GitHub Action asks the live upstreams whether they still answer"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [live-canary-github-action]

- time: 2026-12-22T02:32:44
  kind: decision
  summary: A daily GitHub Action asks the live upstreams whether they still answer
  source: "2026-12-22 follow-up items, commit pending"
  affects: [live-canary-github-action]

- time: 2026-12-22T02:54:42
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: 2026-12-22 run 50957897301
  affects: [live-canary-github-action]

- time: 2026-12-22T02:54:50
  kind: evidence
  summary: "GitHub dispatch run 50957897301: mangafire answered 403 Cloudflare challenge HTML from the runner; added BLOCKED result (challenge HTML only, never JSON key errors); film door check fixed to {id,label,movie,tv}; local run 6/6 pass after config push"
  source: 2026-12-22 run 50957897301
  affects: [live-canary-github-action]

- time: 2026-12-22T03:36:15
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: 2026-12-22 canary mangafire gap fix
  affects: [live-canary-github-action]

- time: 2026-12-22T03:36:15
  kind: decision
  summary: "Mangafire gap closed: on Cloudflare challenge (GitHub runner) the check falls back to checkSignerBuild (signer-chunk vs mfcdn manifest via website Worker proxy, rebuild text equality, Last-Modified for the 4h manifest lag); no BLOCKED state"
  source: 2026-12-22 canary mangafire gap fix
  affects: [live-canary-github-action]
