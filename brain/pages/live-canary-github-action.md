---
id: live-canary-github-action
title: A daily GitHub Action asks the live upstreams whether they still answer
category: decision
status: active
tags: [canary, ci, signer, mangafire, lunarx]
created: "2026-12-22T02:32:44"
updated: "2026-12-22T04:42:21"
---

<!-- compiled_truth -->
`.github/workflows/canary.yml` runs daily (`17 5 * * *`, UTC) and on `workflow_dispatch`: Node 22, `npm run canary` in `server/` (`server/scripts/canary.mjs`). When `xvfb-run` exists the step runs under `xvfb-run -a --server-args="-screen 0 1280x900x24"`, so the installed Chrome can run headed.

- Checks, each pass/fail with a detail and time: `endpoints` (the remote `config/endpoints.json` is served, parses, every URL is https, every film door's `movie` and `tv` templates are https and carry `{id}`), `mangafire` (see below), `lunarx` (`/api/animes/v2/episodes?id=21` returns rows), `embeds` (`/api/3rdprovider?anilist=21&episode=1` names embeds), `flixcloud` (the origin answers below 500), `vixsrc` (the origin answers below 500), and the reading-path checks `mangadex`, `mangapill`, `asura-title`, `asura-read` (see below).
- Exit 1 when any check FAILS (so the workflow goes red); otherwise exit 0. A Markdown table is appended to `GITHUB_STEP_SUMMARY`. There is no `BLOCKED` state: a check passes or fails.
- Reading-path checks (`server/scripts/manga-read.mjs`): the canary copies the website's own `site/public/js/manga-sources.js` + `cheerio.js` to a temp directory (with a `package.json` `{"type":"module"}`), sets `location.origin` to `SEKAI_SITE_ORIGIN` (default production site) and imports it in Node, so every request the Keiyoushi (Tsuyoushi) extension makes goes through the website Worker exactly as in a browser (`/api/manga/file` for the repo index and bundles, `/api/manga/proxy` for pages, cookies kept in the host). No DOM is needed; localStorage reads fall back. It runs after the mangafire check because `loadSigner`'s browser sandbox overwrites `globalThis.location`.
- `mangadex` (`kei:all.mangadex:en`) and `mangapill` (`kei:en.mangapill:en`): first popular title → title page (`extMangaTitle`) → first chapter's page list (`extPages`) → first page bytes (`extPageImage`). `asura-title` (`kei:en.asurascans:en`): popular → title page only, the path that threw "Cannot read properties of undefined (reading 'slug')" and shipped unseen. `asura-read`: the full read on Asura, reusing the title from `asura-title` (memoized per run). The first page must sniff as JPEG, PNG, WebP, GIF or AVIF and be at least 1 KiB (`sniffImage`). Each check has a 120 s limit on top of the module's 35 s per call.
- Observed 2026-12-22 (local and runner run 50974178399): mangadex "The Strongest and Laziest Mage…" ch 4 · 20 pages · jpeg ~1 MB (2.4 s); mangapill "Berserk" ch 386 · 24 pages · jpeg 260462 B (1.9 s); asura-title "Overgeared" · 354 chapters (1.0 s); asura-read "Overgeared" ch 353 · 24 pages · webp 233660 B (2.0 s). Source ids come from the Tsuyoushi index (`https://kirielios.github.io/tsuyoushi/index.json`, 722 extensions).
- `mangafire` step 1: the live API from Node (`checkSigner`: sign, fetch, decrypt, read the first title). Works from a residential IP (this PC); detail `live · build=… · first=…`.
- Step 2, on a Cloudflare challenge HTML answer: `checkSignerInBrowser` in `server/scripts/mangafire-signer.mjs` (`openBrowserPage`: real Chrome/Edge headed — under xvfb in CI, `SEKAI_CANARY_BROWSER` overrides the binary; DevTools Protocol over Node's own WebSocket, no packages; waits until the page title is not a Cloudflare challenge; the signed API call is made from inside the page; signer and decryption run in Node). Pass detail: `live in browser · build=… · first=…` (6–14 s on the runner). Verified locally with headless Edge (3–4 s).
- Probe 2026-12-22 on the runner: headless Chrome stays on the challenge; headed Chrome under xvfb passes (title "MangaFire - Read Manga Online Free", cookie `cf_clearance`, in-page API reached).
- The runner IP decides. Dispatched runs on 05a7da0: 2 passed via the browser, 1 got Cloudflare's firewall block page ("Attention Required! | Cloudflare"), which no browser can pass; that run reports `live API challenged; browser check: Cloudflare firewall blocked this runner IP … — re-run the job; the signer was not checked; manifest check: …`. A re-run gets a new runner and IP. Later runs on 9198c32 and 7badfc6 passed via the browser.
- Step 3, last resort when no browser can start or stays blocked: `checkSignerBuild` reads `https://s.mfcdn.nl/build/mf24/manifest.json` through the website Worker's manga proxy and compares the vendored file's `// signer-chunk:` marker with the manifest chunk (rebuild text equality; Last-Modified for the 4 h manifest lag). Unreliable from a cold runner (run 50964681182 got HTTP 403 for the manifest through the Worker).
- The vendored signer carries `// signer-chunk: polyfill-….js` next to `// site-build: …` (written by `buildVendored(runtimeSource, polyfillSource, build, chunk)`; the website updater has the same optional marker). Rebuilt 2026-12-22 for chunk `polyfill-mxy2bjt1CEwLrmJN.js`, build `607508c07bc44ee06ba8bee282b69e3b`.
- The manifest is stale-cached right after a rotation: observed 2026-12-22 at 03:28 UTC, `age` 8629 s, naming the previous day's chunk while the home page already had build `607508c0…` and chunk `polyfill-mxy2bjt1CEwLrmJN.js`; a `?t=` query on the manifest URL answers 404.
- `node server/scripts/mangafire-signer.mjs --repair` fetches the home page and chunks from this PC (residential IP, passes Cloudflare), validates the candidate against the live API, and writes both copies. The daily `mangafire-repair` workflow does the same with `--repair --browser` under xvfb and opens a pull request (see mangafire-signer-auto-repair).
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

- time: 2026-12-22T04:42:21
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: 2026-12-22 reading-path canary checks
  affects: [live-canary-github-action]

- time: 2026-12-22T04:42:21
  kind: decision
  summary: "Canary checks the real manga reading path: server/scripts/manga-read.mjs imports the website's manga-sources.js in Node (location.origin = site) so requests go through the Worker like a browser's; mangadex + mangapill + asura-read do popular -> title page -> first chapter page list -> first image (sniffed JPEG/PNG/WebP/GIF/AVIF, >= 1 KiB); asura-title checks the Asura title page alone (the slug crash path); manga checks run after mangafire because loadSigner's sandbox overwrites globalThis.location"
  source: "commit 7badfc6, run 50974178399"
  affects: [live-canary-github-action]
