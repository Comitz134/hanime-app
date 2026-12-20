---
id: old-clients-retired-ci-on-github
title: "Old clients and the old web bundle are removed; CI runs on GitHub Actions"
category: decision
status: active
tags: [retirement, ci, keystore]
created: "2026-12-20T02:18:34"
updated: "2026-12-20T02:32:04"
---

<!-- compiled_truth -->
On 2026-12-20 the old clients and the old web bundle were removed: `android/` (WebView shell 1.0.42), `mobile/` (Flutter app), `server/client/` and `server/public/` (the old web client bundle), `docs/loading-surfaces/`, `README-ANDROID-BUILD.md`, and the old-client-only server tests. `site/` is the only web client; `shell/` (desktop) and `shell-mobile/` (phone) are the apps. `server/` is API-only: no `build:client`, no esbuild, no runtime npm dependencies; `/` falls through to a JSON 404 after the MAL landing handler.

- **Keystore:** the release key and its properties moved from `android/` to `keystore/release.jks` and `keystore/keystore.properties` (both gitignored; `storeFile=release.jks`). Release builds read them through `NUVIO_RELEASE_*`.
- **Shared account payloads:** `server/client/src/account-model.js` moved to `accounts/account-model.js`; `accounts/probe.mjs` imports it there.
- **CI:** `.github/workflows/ci.yml` runs on push, pull request and manual dispatch. The `server` job (Ubuntu, Node 22) runs `npm ci`, `npm run selftest`, `node --check site/worker.js`. The release-on-disk consistency test returns early when the gitignored `server/data/apk/release.json` is absent (clean CI checkout). The `phone` job (Ubuntu, Temurin 17, `ANDROID_HOME=/usr/local/lib/android/sdk`) uses the runner's own `sdkmanager` (found under `$ANDROID_HOME/cmdline-tools`) to install `platforms;android-37.0`, `build-tools;37.0.0`, `platform-tools` — not `android-actions/setup-android@v3`, whose `sdkmanager tools` call fails because the `tools` package was removed — then runs `bash ./shell-mobile/sync.sh`, `:androidApp:testFullDebugUnitTest :androidApp:assembleFullDebug` via the Gradle wrapper, and uploads the debug APK artifact.
- **MangaFire signer:** `server/scripts/mangafire-signer.mjs` now updates both vendored copies (website + phone assets); no bundle rebuild.


## Timeline

- time: 2026-12-20T02:18:34
  kind: decision
  summary: "Created this page: Old clients and the old web bundle are removed; CI runs on GitHub Actions"
  source: 2026-12-20 retirement/CI work
  affects: [old-clients-retired-ci-on-github]

- time: 2026-12-20T02:18:34
  kind: decision
  summary: "Retired android/, mobile/, server/client, server/public; keystore moved; GitHub Actions CI added"
  source: 2026-12-20 retirement/CI work
  affects: [old-clients-retired-ci-on-github]

- time: 2026-12-20T02:32:04
  kind: decision
  summary: "Retired old clients/web bundle; keystore moved; GitHub Actions CI runs server + phone tests and debug APK"
  source: 2026-12-20 CI fix
  affects: [old-clients-retired-ci-on-github]
