---
id: live-canary-github-action
title: A daily GitHub Action asks the live upstreams whether they still answer
category: decision
status: active
tags: [canary, ci, signer, mangafire, lunarx]
created: "2026-12-22T02:32:44"
updated: "2026-12-22T03:47:23"
---

<!-- compiled_truth -->
`.github/workflows/canary.yml` runs daily (`17 5 * * *`, UTC) and on `workflow_dispatch`: Node 22, `npm run canary` in `server/` (`server/scripts/canary.mjs`). When `xvfb-run` exists the step runs under `xvfb-run -a --server-args="-screen 0 1280x900x24"`, so the installed Chrome can run headed.

- Checks, each pass/fail with a detail and time: `endpoints` (the remote `config/endpoints.json` is served, parses, every URL is https, every film door's `movie` and `tv` templates are https and carry `{id}`), `mangafire` (see below), `lunarx` (`/api/animes/v2/episodes?id=21` returns rows), `embeds` (`/api/3rdprovider?anilist=21&episode=1` names embeds), `flixcloud` (the origin answers below 500), `vixsrc` (the origin answers below 500).
- Exit 1 when any check FAILS (so the workflow goes red); otherwise exit 0. A Markdown table is appended to `GITHUB_STEP_SUMMARY`. There is no `BLOCKED` state: a check passes or fails.
- `mangafire` step 1: the live API from Node (`checkSigner`: sign, fetch, decrypt, read the first title). Works from a residential IP (this PC); detail `live · build=… · first=…`.
- Step 2, on a Cloudflare challenge HTML answer: `checkSignerInBrowser` in `server/scripts/mangafire-signer.mjs`. It spawns a real Chrome/Edge (`SEKAI_CANARY_BROWSER` overrides; `findBrowser()` finds `/usr/bin/google-chrome` on the runner, Edge on this PC) with `--remote-debugging-port=0 --user-data-dir=<temp> --disable-blink-features=AutomationControlled`, hides `navigator.webdriver`, talks DevTools Protocol over Node's own `WebSocket` (Node 22+, no npm packages), loads `https://mangafire.to/` headed (xvfb in CI) until the title is no longer a Cloudflare challenge, then makes the one signed API call from inside that page (`fetch` with `credentials: 'include'`, so the `cf_clearance` cookie is sent). The signer and decryption run in Node. Pass detail: `live in browser · build=… · first=…` (11–14 s on the runner). Verified locally with headless Edge (3.1 s).
- Probe 2026-12-22 on the runner: headless Chrome stays on the challenge ("Performing security verification"); headed Chrome under xvfb passes — title "MangaFire - Read Manga Online Free", cookie `cf_clearance`, in-page API reached (`403 {"message":"Missing token."}` without a signature).
- The runner IP decides. Three dispatched runs on 05a7da0: 2 passed via the browser; 1 got Cloudflare's firewall block page ("Attention Required! | Cloudflare"), which no browser can pass. That run reports `live API challenged; browser check: Cloudflare firewall blocked this runner IP … — re-run the job; the signer was not checked; manifest check: …`. A re-run gets a new runner and IP.
- Step 3, last resort when no browser can start or stays blocked: `checkSignerBuild` reads the web build manifest (`https://s.mfcdn.nl/build/mf24/manifest.json`) THROUGH the website Worker's manga proxy (`POST https://sekai-v0ij29.freebuff.site/api/manga/proxy`, `SEKAI_SITE_ORIGIN` overrides the origin), compares the vendored file's `// signer-chunk:` marker with the manifest chunk; same chunk → rebuild the module from the manifest's chunks and compare the exact text (mismatch = FAIL); different chunk → compare the chunks' `Last-Modified` (manifest chunk newer or vendored chunk 404 = FAIL "run --repair"; vendored chunk newer = PASS, because the CDN caches the manifest up to 4 h). Unreliable from a cold runner: run 50964681182 got HTTP 403 for the manifest through the Worker. Only mfcdn URLs go through the Worker; the mangafire.to origin answers Worker requests with an openresty 404.
- The vendored signer carries `// signer-chunk: polyfill-….js` next to `// site-build: …` (written by `buildVendored(runtimeSource, polyfillSource, build, chunk)`; the website updater has the same optional marker). Rebuilt 2026-12-22 for chunk `polyfill-mxy2bjt1CEwLrmJN.js`, build `607508c07bc44ee06ba8bee282b69e3b`.
- The manifest is stale-cached right after a rotation: observed 2026-12-22 at 03:28 UTC, `age` 8629 s, naming the previous day's chunk while the home page already had build `607508c0…` and chunk `polyfill-mxy2bjt1CEwLrmJN.js`; a `?t=` query on the manifest URL answers 404, so the cache cannot be busted.
- `node server/scripts/mangafire-signer.mjs --repair` fetches the home page and chunks from this PC (residential IP, passes Cloudflare), validates the candidate against the live API, and writes both copies (`site/public/js/mangafire-polyfill.js` and the phone asset).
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

- time: 2026-12-22T03:47:23
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: 2026-12-22 canary mangafire browser check
  affects: [live-canary-github-action]

- time: 2026-12-22T03:47:23
  kind: decision
  summary: "Mangafire on a challenged runner network: checkSignerInBrowser first — spawn real Chrome/Edge (headed; xvfb-run wrapper in the workflow), DevTools Protocol over Node's own WebSocket (no packages), load mangafire.to, make the signed API call inside the page with cf_clearance, sign/decrypt in Node; manifest check checkSignerBuild only as last resort"
  source: "commit 05a7da0, runs 50965773186/50965781545"
  affects: [live-canary-github-action]

- time: 2026-12-22T03:47:23
  kind: evidence
  summary: "Runner canary on 05a7da0: 2 of 3 dispatched runs PASS via browser (live in browser · build=607508c0… · first=Overgeared, 11-14 s); 1 run FAIL because Cloudflare's firewall blocked that runner IP (Attention Required page, passes no browser) — message now says re-run the job; manifest fallback gave 403 on a cold runner. Headless Chrome on the runner fails, headed under xvfb passes"
  source: "GitHub Actions runs 50965484380, 50965773186, 50965781545"
  affects: [live-canary-github-action]
