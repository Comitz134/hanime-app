---
id: phone-release-is-two-publishes
title: "A phone release is two publishes, and only the second reaches a phone"
category: decision
status: active
tags: [release, phone, github]
created: "2026-10-21T02:06:28"
updated: "2026-12-31T04:40:38"
updated: "2026-12-19T21:01:58"
---


<!-- compiled_truth -->
A phone release needs publish-apk.mjs and publish-github.mjs; only the GitHub upload is what an installed phone updates from.

## What was decided

A phone release is not one step. After bumping
`shell-mobile/overrides/iosApp/Configuration/Version.xcconfig`
(`CURRENT_PROJECT_VERSION` and `MARKETING_VERSION`) and building the signed
universal APK, both of these run:

1. `node scripts/publish-apk.mjs <apk> --notes "..."` - writes the manifest this
   checkout's own server answers with (`/api/app/version`) and copies the APK
   into `server/data/apk/`. Reachable only while this PC is up.
2. `node --env-file=../.env scripts/publish-github.mjs --repo Comitz134/hanime-app --notes "..."` -
   uploads the APK and `version.json` to the `v<version>` GitHub release. **This
   is the release a phone actually updates from.**

## Why

`/releases/latest` is the phone's manifest URL, and the phone app resolves it
from GitHub, not from this PC. Running only step 1 leaves every installed phone
on the previous build while both logs read as published - it has happened, which
is why `AGENTS.md` states the rule twice.

## How a release is verified

- `https://github.com/Comitz134/hanime-app/releases/latest/download/version.json`
  must name the version code just built (2.0.2 / 202 was checked this way).
- The release must not be a prerelease, or `/releases/latest` will not resolve to
  it.
- The APK keeps the package id (`app.hanime.shell`). 2.0.12 rotated the signing
  key: the key is `android/keystore/release.jks` (alias `shell`, RSA 4096,
  cert SHA-256 `DC:18:59:16:CA:F1:13:AD:A1:6D:C3:63:70:EE:E7:9F:61:D2:59:A6:73:40:BA:05:D4:EC:2A:C6:37:61:31:6B`),
  with its password in `android/keystore.properties`; both files are gitignored.
  Because Android refuses an update signed by a different key, users on 2.0.11
  or older must sign in to sync, uninstall the old app (this erases local
  settings and downloads), install 2.0.12, and sign in again. After 2.0.12, the
  same key must sign every update so later builds install in place.


## Timeline

- time: 2026-10-21T02:06:28
  kind: decision
  summary: "Created this page: A phone release is two publishes, and only the second reaches a phone"
  source: "AGENTS.md, session that shipped 2.0.2"
  affects: [phone-release-is-two-publishes]

- time: 2026-10-21T02:06:28
  kind: decision
  summary: "recorded the two-publish rule, the failure it prevents, and how a release is verified"
  source: "AGENTS.md standing instructions, publish-apk.mjs / publish-github.mjs"
  affects: [phone-release-is-two-publishes]

- time: 2026-10-21T02:06:46
  kind: decision
  summary: index summary now reads as a sentence
  source: reworded the opening so the index summary reads as a sentence
  affects: [phone-release-is-two-publishes]

- time: 2026-10-21T04:00:14
  kind: note
  summary: "2.0.3 (203) published through both scripts; the tag v2.0.3 points at the released commit 9fe24ea, and the notes now name that commit as the source (README requires it for GPL)"
  source: "publish-apk.mjs, publish-github.mjs, release notes PATCH"
  affects: [phone-release-is-two-publishes]

- time: 2026-10-25T00:44:27
  kind: note
  summary: "2.0.5 (205) published through both scripts from 6c00944; /releases/latest/download/version.json names 205, release is not a prerelease, and the release APK installed over adb this time (the 2.0.4 install gate did not recur)"
  source: "publish-apk.mjs, publish-github.mjs, adb install on 52070e9f"
  affects: [phone-release-is-two-publishes]

- time: 2026-10-25T01:14:14
  kind: note
  summary: "2.0.6 (206) published through both scripts from cda9c19; publish-apk and publish-github agreed on sha256 faf58d91, and /releases/latest/download/version.json names 206. The release APK was uninstalled and installed clean on 52070e9f first: Home opened on 5 catalogues with the seeded addon, and a search still reached Mangafire, MangaDex and Omega Scans."
  source: "publish-apk.mjs, publish-github.mjs, release URL, phone 52070e9f"
  affects: [phone-release-is-two-publishes]

- time: 2026-10-25T05:20:00
  kind: note
  summary: "2.0.7 (207) published through both scripts from 83fe322; both agreed on sha256 992c4491, /releases/latest/download/version.json names 207, the release is not a prerelease (APK 128,028,111 bytes + version.json), and the APK was clean-installed on 52070e9f first. HyperOS refused the fresh package with INSTALL_FAILED_USER_RESTRICTED until Developer options -> Install via USB was switched on and the adb server was restarted; upgrades of the already-installed debug package had worked all along, which is what made the gate look install-specific."
  source: "publish-apk.mjs, publish-github.mjs, GitHub API, phone 52070e9f"
  affects: [phone-release-is-two-publishes, manga-reader-panel-and-migration]

- time: 2026-10-26T23:49:27
  kind: note
  summary: "2.0.8 (208) published through both scripts from 3bb6e44; publish-apk and publish-github agreed on sha256 92c81e68, /releases/latest/download/version.json names 208 with size 128045483, the release is not a prerelease, and v2.0.8 points at 3bb6e44. The universal APK carries the account-carried shelf and MAL session, the last-chapter-number length rule and the global suggestion list. No phone was attached to adb at publish time, so no install was attempted."
  source: "publish-apk.mjs, publish-github.mjs, GitHub API, git ls-remote, adb devices"
  affects: [phone-release-is-two-publishes, account-carries-manga-shelf-and-mal, manga-length-is-last-chapter-number, manga-global-suggestions]

- time: 2026-10-27T18:38:00
  kind: note
  summary: "2.0.9 (209) published through both scripts from fc7b138; both agreed on sha256 a6fa73b5, /releases/latest/download/version.json names 209 with size 128046943, the release is not a prerelease, and v2.0.9 carries the per-request signer fix and the seeded Keiyoushi repository. The build was installed on 52070e9f and the reader's back-and-forth loop was walked there: no 403. The universal APK is named androidApp-full-universal-release.apk now, not app-universal-release.apk as AGENTS.md still says."
  source: "publish-apk.mjs, publish-github.mjs, GitHub API, adb on 52070e9f"
  affects: [phone-release-is-two-publishes, manga-signer-one-answer-per-request, manga-extension-repositories]

- time: 2026-12-19T21:01:57
  kind: decision
  summary: "2.0.12 rotated the release signing key, so the page now records the clean-install step for older users and the new key to keep for future updates"
  source: "2.0.12 release session, adb 52070e9f, GitHub v2.0.12"
  affects: [phone-release-is-two-publishes]

- time: 2026-12-19T21:01:58
  kind: reversal
  summary: "2.0.12 (212) replaced the old shell release key with a new key (cert SHA-256 DC:18:59:...:31:6B); 2.0.11 and older can no longer install in place, so the notes tell users to sign in/sync, uninstall, install 2.0.12 clean, and sign in again. Published through both scripts from local 2.0.12 changes on top of commit 26919ec; both manifests agree on versionCode 212 and sha256 b8999afc864990529a52a45e4b6b6a2d4c556d513f545e7bec34d5a2b9cc2861, /releases/latest/download/version.json names 212, and the release is not a prerelease. Clean-installed on 52070e9f from Downloads (MIUI adb install prompt kept auto-cancelling) and loopback test passed: trending/search/title, 307 chapters, 98 pages, image 200 JPEG 152665 bytes, no 403."
  source: "publish-apk.mjs, publish-github.mjs, GitHub latest API, adb 52070e9f"
  affects: [phone-release-is-two-publishes, mangafire-api-v2-encrypted]

- time: 2026-12-20T01:15:41
  kind: note
  summary: "2.0.13 (213) published through both scripts from commit f1926c5; signed with the same key as 2.0.12 (cert SHA-256 dc185916...:31:6B), universal APK sha256 2f3b31c02b600b567829738e576f42b808391c2245b29121ce992a069cd960e6, size 128172139. /releases/latest/download/version.json names 213, the release is not a prerelease, and tag v2.0.13 points at f1926c5. It carries the bounded manga reader with page/chapter refresh, the static glass nav bar, no poster crossfade, and the re-vendored MangaFire polyfill. No install on the phone was attempted."
  source: "publish-apk.mjs, publish-github.mjs, GitHub API, git ls-remote"
  affects: [phone-release-is-two-publishes, manga-reader-bounded-window-and-refresh, non-reader-ui-lag-fast-build, mangafire-api-v2-encrypted]

- time: 2026-12-20T01:23:24
  kind: evidence
  summary: "2.0.13 tested as an in-place update on 52070e9f through the app's own updater: installed app.hanime.shell 2.0.12 showed Atualização disponível v2.0.13, downloaded 122 MB, asked once to allow installs from Nuvio, then installed in place. Result: versionCode 213, versionName 2.0.13, firstInstallTime unchanged (2026-12-19 20:57:49), lastUpdateTime 2026-12-20 01:22:01, and Continue Watching still showed Fool Night and World Trigger. The rotated key's update path works."
  source: "adb 52070e9f, in-app updater, dumpsys package"
  affects: [phone-release-is-two-publishes]

- time: 2026-12-22T02:54:50
  kind: evidence
  summary: "2.0.21 (221) published: publish-apk wrote app.hanime.shell-221.apk, publish-github created v2.0.21; latest version.json names 221, sha256 9d618c6f7fe21d6e; build 14m52s, host tests MangaProgressSyncTest 8, MangaOtherSourcesTest 5, MangaSourcesSyncTest 7, MangaShelfTest 6, MangaShelfLineTest 5 all pass"
  source: 2026-12-22 release 2.0.21
  affects: [phone-release-is-two-publishes]

- time: 2026-12-26T21:54:42
  kind: note
  summary: "2.0.22 (222) published through both scripts from 65b924e; publish-apk and publish-github agreed on sha256 cd753c08, /releases/latest/download/version.json names 222 with size 128236591, release is not a prerelease, and tag v2.0.22 points at 65b924e. Carries the sharp Asura page decode (maxBitmapSize 4096x32768) and the chapter-row memo for extension page lists."
  source: "publish-apk.mjs, publish-github.mjs, GitHub API, git ls-remote"
  affects: [phone-release-is-two-publishes, manga-reader-bounded-window-and-refresh, manga-extension-repositories]

- time: 2026-12-31T04:40:38
  kind: note
  summary: "2.0.23 (223) published through both scripts from commit c92415b; tag v2.0.23 points at c92415b, publish-apk and publish-github agreed on sha256 530802d1 size 128237683, /releases/latest/download/version.json names 223 and the release is not a prerelease. Before publish, the phone 52070e9f auto-updater test used a 2.0.23 build carrying the retired signer asset (build 3b7db448, polyfill-my6myr64BCzC0KQi.js): opening Manga got 403 key_retired, log showed 'signer candidate built from site build 5daee2f1... checking it' then 'signer updated from the live site: build 5daee2f1...', and the retry returned trending in 7.4 s. After a restart the log showed 'signer is current (site build 5daee2f1...)' and the title route returned 200. The final APK (bundled signer build 5daee2f1, release key dc185916...) was installed in place on 52070e9f and serves /manga/trending.json."
  source: "publish-apk.mjs, publish-github.mjs, GitHub API, git ls-remote, adb 52070e9f"
  affects: [phone-release-is-two-publishes, mangafire-api-v2-encrypted]
