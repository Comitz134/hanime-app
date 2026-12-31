---
id: mangafire-signer-auto-repair
title: The MangaFire signer repairs itself in CI and opens a pull request
category: decision
status: active
tags: [ci, mangafire, signer, github-actions]
created: "2026-12-22T04:27:11"
updated: "2026-12-31T04:15:04"
---

<!-- compiled_truth -->
`.github/workflows/mangafire-repair.yml` runs daily at 05:47 UTC (30 min after the live canary) and on `workflow_dispatch`. Steps: checkout, Node 22, `xvfb-run -a --server-args="-screen 0 1280x900x24" node server/scripts/mangafire-signer.mjs --repair --browser`, then a PR step. When the two vendored files did not change the step prints "Nothing to change" and stops. When they did, it commits them on `mangafire-signer-repair-<site build>`, force-pushes the branch, and opens a pull request to `main` with `gh` (`GITHUB_TOKEN`), or edits the open PR for that branch. Job permissions: `contents: write`, `pull-requests: write`; concurrency group `mangafire-repair`. The workflow never merges or deploys: after merge the website must be deployed, and the next phone release picks up the phone asset.

- `--browser` flag in `server/scripts/mangafire-signer.mjs`: `openBrowserPage()` spawns Chrome/Edge headed (under xvfb in CI), waits until the page title is not a Cloudflare challenge, and returns `{ fetchImpl, evaluate, close }`. `fetchImpl` runs requests inside the loaded mangafire.to page; the repair's home page, chunk and API calls (including candidate validation and the final check) all go through it. The signer module and decryption still run in Node. `checkSignerInBrowser` (canary) uses the same session.
- The in-page fetch uses `credentials: 'same-origin'`, not `'include'`: mangafire.to requests carry `cf_clearance`, while the `s.mfcdn.nl` chunks answer `access-control-allow-origin: *`, and `'include'` fails that CORS answer ("Failed to fetch").
- The repo setting "Allow GitHub Actions to create and approve pull requests" (`can_approve_pull_request_reviews`) was turned on 2026-12-22; it was off and `GITHUB_TOKEN` could not open a PR without it. `default_workflow_permissions` stays `read`.
- A runner IP can get Cloudflare's firewall block page ("Attention Required"); then `openBrowserPage` throws the re-run message and the job goes red without a PR.
- Verified 2026-12-22: local headless Edge repair rebuilt both files byte-identical; run 50971692725 on main (xvfb, headed Chrome) opened mangafire.to in 13 s, repaired OK and found nothing to change; a test branch with a marker line in the site copy made run 50971821148 open PR #1 from `mangafire-signer-repair-607508c07bc44ee06ba8bee282b69e3b` to `main` (user `github-actions[bot]`, title names chunk and build). The test PR was closed and its branches deleted; `main` was not changed by it.


## Timeline

- time: 2026-12-22T04:27:11
  kind: decision
  summary: "Created this page: The MangaFire signer repairs itself in CI and opens a pull request"
  source: 2026-12-22 repair workflow
  affects: [mangafire-signer-auto-repair]

- time: 2026-12-22T04:27:11
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: 2026-12-22 repair workflow
  affects: [mangafire-signer-auto-repair]

- time: 2026-12-31T04:15:04
  kind: note
  summary: "CI/in-app repair failed on build 5daee2f1 because the anti-tamper probe changed to the function-name shape; buildVendored (Node, site updater, Java) now handles both probe shapes"
  source: live repair 2026-12-31
  affects: [mangafire-signer-auto-repair, mangafire-api-v2-encrypted]
