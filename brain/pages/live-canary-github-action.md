---
id: live-canary-github-action
title: A daily GitHub Action asks the live upstreams whether they still answer
category: decision
status: active
tags: [canary, ci, signer, mangafire, lunarx]
created: "2026-12-22T02:32:44"
updated: "2026-12-22T02:32:44"
---

<!-- compiled_truth -->
`.github/workflows/canary.yml` runs daily (`17 5 * * *`, UTC) and on `workflow_dispatch`: Node 22, `npm run canary` in `server/` (`server/scripts/canary.mjs`).

- Checks, each pass/fail with a detail and time: `endpoints` (the remote `config/endpoints.json` is served, parses, every URL is https, every door has `{id}` templates), `mangafire` (`checkSigner` on the vendored `site/public/js/mangafire-polyfill.js` signs and decrypts a real listing), `lunarx` (`/api/animes/v2/episodes?id=21` returns rows), `embeds` (`/api/3rdprovider?anilist=21&episode=1` names an embed), `flixcloud` and `vixsrc` (the configured origins answer, status < 500). The endpoints check runs first and its merged config feeds the others.
- Exit 1 when any check fails (so the workflow goes red), and a Markdown table is appended to `GITHUB_STEP_SUMMARY`.
- First local run (2026-12-22) found the vendored MangaFire signer retired (`403 key_retired`): `node server/scripts/mangafire-signer.mjs --repair` rebuilt both copies (`site/public/js/mangafire-polyfill.js` and the phone asset) for site build `607508c07bc44ee06ba8bee282b69e3b` and the check then passed. The endpoints check stays red until `config/endpoints.json` is on `main`.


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
