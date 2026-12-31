---
id: desktop-releases-tagged-namespaced
title: "Desktop releases are prereleases tagged desktop-v<version>"
category: decision
status: active
tags: [release, desktop, github]
created: "2026-10-21T02:06:28"
updated: "2026-10-21T02:06:46"
updated: "2026-12-31T04:50:19"
---


<!-- compiled_truth -->
Desktop builds ship as GitHub prereleases tagged desktop-v<version>, so the phone's manifest URL keeps resolving to phone releases.

## What was decided

Desktop releases are published as **prereleases** tagged `desktop-v<version>`,
never as a bare `v<version>`.

## Why

The two clients version themselves independently in one repository, so a bare
tag belongs to whichever line reached that number first - phone 1.0.9 already
existed when the desktop line reached 1.0.9, and `publish-desktop.mjs` merged its
zip and `desktop.json` into that phone release and replaced its notes.

The prerelease flag is a second, separate protection: `/releases/latest` is the
**phone's** manifest URL and resolves by position, so a desktop release that
counted as "latest" would hand phones a desktop zip. The window strips the
`desktop-v` prefix before comparing versions (`releaseVersionTag` in the
updater), so the namespace costs nothing on the client side.


## Timeline

- time: 2026-10-21T02:06:28
  kind: decision
  summary: "Created this page: Desktop releases are prereleases tagged desktop-v<version>"
  source: "AGENTS.md, commit 8bf43cf"
  affects: [desktop-releases-tagged-namespaced]

- time: 2026-10-21T02:06:28
  kind: decision
  summary: recorded why the desktop line namespaces its tags and stays a prerelease
  source: "AGENTS.md, publish-desktop.mjs"
  affects: [desktop-releases-tagged-namespaced]

- time: 2026-10-21T02:06:46
  kind: decision
  summary: index summary now reads as a sentence
  source: reworded the opening so the index summary reads as a sentence
  affects: [desktop-releases-tagged-namespaced]

- time: 2026-12-29T22:08:24
  kind: note
  summary: "Desktop 1.0.13 (code 14) published as prerelease desktop-v1.0.13 from the Manga tab commit 562f2e2 (tag on 5e40a64); zip 230653420 bytes sha256 e265fdd9; /releases/latest still the phone release v2.0.22; installed app re-mirrored to 1.0.13"
  source: "publish-desktop.mjs, GitHub release check, install-desktop.sh --stop --no-build"
  affects: [desktop-releases-tagged-namespaced, desktop-manga-tab]

- time: 2026-12-31T04:50:19
  kind: note
  summary: "desktop-v1.0.14 published from commit 9ead8e4 (tag points at 9ead8e4): prerelease=true, draft=false, assets SEKAI-Windows-x64-1.0.14.zip (230654820 bytes, sha256 51c1e039b63a54c6b2f31840253f538f5b45a5bef043df5bc42e370bf9ff24e4) and desktop.json (503 bytes, version 1.0.14 code 15); /releases/latest still resolves to phone v2.0.23. The zip carries the fixed signer repair script (both probe shapes) and vendored signer build 5daee2f1 (polyfill-myaxa83kCdyHb8kv.js), jar composeApp-desktop-c8a2b8b47dcff0a8f51d273ec9550.jar. install-desktop.sh --stop --no-build mirrored the build to the local install, version 1.0.14."
  source: "publish-desktop.mjs, GitHub API, git ls-remote, install-desktop.sh, zip/jar inspection"
  affects: [desktop-releases-tagged-namespaced, mangafire-signer-auto-repair, desktop-manga-tab]
