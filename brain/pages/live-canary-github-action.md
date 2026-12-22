---
id: live-canary-github-action
title: A daily GitHub Action asks the live upstreams whether they still answer
category: decision
status: active
tags: [canary, ci, signer, mangafire, lunarx]
created: "2026-12-22T02:32:44"
updated: "2026-12-22T02:54:50"
---

<!-- compiled_truth -->
`.github/workflows/canary.yml` runs daily (`17 5 * * *`, UTC) and on `workflow_dispatch`: Node 22, `npm run canary` in `server/` (`server/scripts/canary.mjs`).

- Checks, each pass/fail with a detail and time: `endpoints` (the remote `config/endpoints.json` is served, parses, every URL is https, every film door's `movie` and `tv` templates are https and carry `{id}`), `mangafire` (`checkSigner` on the vendored `site/public/js/mangafire-polyfill.js` signs and decrypts a real listing), `lunarx` (`/api/animes/v2/episodes?id=21` returns rows), `embeds` (`/api/3rdprovider?anilist=21&episode=1` names embeds), `flixcloud` (the origin answers below 500), `vixsrc` (the origin answers below 500).
- A result is one of `PASS`, `FAIL`, or `BLOCKED`. `BLOCKED` is used only when the upstream answer is Cloudflare's bot-challenge HTML (mangafire from a GitHub runner answers `403` with `<title>Just a moment...</title>`): a datacenter IP cannot check the signer, and the answer says nothing about it. A retired key still fails, because it answers JSON (`key_retired`), not a challenge page. A `BLOCKED` check does not fail the run.
- `flixcloud` and `vixsrc` only ask that the origin answers below 500, because Cloudflare answers 403 to the runner.
- Exit 1 when any check FAILS (so the workflow goes red); otherwise exit 0. A Markdown table is appended to `GITHUB_STEP_SUMMARY` and the footer counts passed / blocked / failed.
- First local run (2026-12-22) found the vendored MangaFire signer retired (`403 key_retired`): `node server/scripts/mangafire-signer.mjs --repair` rebuilt both copies (`site/public/js/mangafire-polyfill.js` and the phone asset) for site build `607508c07bc44ee06ba8bee282b69e3b` and the check then passed. The endpoints check needed `config/endpoints.json` on `main`; after the push all 6 checks pass locally.
- The film door shape is `{id, label, movie, tv}` (not origins/players); the first canary draft checked the wrong fields and reported every door unusable, and was fixed before the first green local run.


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
