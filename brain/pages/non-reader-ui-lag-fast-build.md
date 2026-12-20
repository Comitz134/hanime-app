---
id: non-reader-ui-lag-fast-build
title: Non-reader lag is the debug phone build plus per-frame glass bar work and poster fades
category: decision
status: active
tags: [phone, performance, compose, coil, navigation]
created: "2026-12-20T00:13:43"
updated: "2026-12-20T01:15:40"
---

<!-- compiled_truth -->
The app felt laggy outside the reader (Home, Library, Settings, Manga) while the reader was fine. Three things helped, in order of size:

## 1. The phone was on the debug build
`com.nuviodebug.com` installed on phone 52070e9f was `fullDebug` (Compose debug, no R8). On the debug build `dumpsys gfxinfo` showed 25-38% janky frames, 31-48 ms median frames, 90th up to 200 ms, and Choreographer "Skipped 39-94 frames" stalls during swipes. Installed `:androidApp:assembleFullFast` (R8, non-debuggable, same debug signing key and package, so data/account stay). Jank fell to about 3% on Home/Library/Settings and the long skipped-frame stalls during swipes vanished. Dev testing on a slow phone should install `fullFast`, not `fullDebug`.

## 2. Floating nav bar glass no longer blurs or refracts per frame
Upstream `GlassBarSurface.kt` (androidMain) used Haze blur plus a `RuntimeShader` refraction (`RefractedGlassBar`) on API 33+; the default `ADAPTIVE` nav bar runs it on every non-reader tab, and the reader hides the bar, which matched the symptom. New override `shell-mobile/overrides/composeApp/src/androidMain/kotlin/com/nuvio/app/core/ui/glass/GlassBarSurface.kt` draws a static 0.82-alpha dark pill with the same edge highlight and glow. The Haze source stays so the profile popup blur still works. A/B in Settings on the fast build: classic bar gave 17 ms median (second pass) vs 23 ms adaptive; the static glass keeps the floating bar look with that saving. In the rebuilt app the glass bar stays on and Home warm scroll is 18-19 ms median, 2-4 janky frames in 172 (2.3-2.9%).

## 3. Posters no longer crossfade
New override `shell-mobile/overrides/composeApp/src/androidMain/kotlin/com/nuvio/app/NuvioApplication.kt` sets Coil `.crossfade(false)` so each newly loaded poster does not alpha-animate for 200 ms while the user scrolls. Disk and memory caches, SVG/GIF decoders and `CustomPosterFallbackInterceptor` are unchanged.

## Measured on phone 52070e9f (fast build, Android 15, 60 Hz)
- Home warm: 2.33-2.92% janky, 18-19 ms median, 22 ms 90th (was 23-24 ms median, 36 ms 90th before this change; debug was 34-38 ms median and 33% janky).
- Library: 3.62% janky, 25 ms median (was 27 ms).
- Manga first pass: 4.52% janky, 23 ms median (earlier cold-cache pass was 18%, 40 ms; this pass had cached images). Second pass: 4.9%, 23 ms.
- Settings: 3.73% janky, 23 ms median.
- Home first scroll right after cold launch: 9.04%, 21 ms median (cold start warmup); the only Choreographer skip logs were three at launch, none during measured swipes.

## State
- Overrides added: `GlassBarSurface.kt` and `NuvioApplication.kt` under `shell-mobile/overrides/composeApp/src/androidMain/...`; reader code untouched. Fast APK installed on the phone over the debug package with data kept. Shipped in phone 2.0.13 (213), signed with the same key as 2.0.12; source is in commit f1926c5. The release package `app.hanime.shell` is 2.0.13.


## Timeline

- time: 2026-12-20T00:13:43
  kind: decision
  summary: "Created this page: Non-reader lag is the debug phone build plus per-frame glass bar work and poster fades"
  source: session on 52070e9f
  affects: [non-reader-ui-lag-fast-build]

- time: 2026-12-20T00:13:43
  kind: decision
  summary: "Outside the reader the phone was running the debug build; the fast build plus a static glass bar and no poster crossfade cuts jank and frame time."
  source: session on 52070e9f
  affects: [non-reader-ui-lag-fast-build]

- time: 2026-12-20T00:13:43
  kind: decision
  summary: "static glass nav bar and no Coil crossfade; fast build installed on phone"
  source: session on 52070e9f
  affects: [non-reader-ui-lag-fast-build, phone-release-is-two-publishes]

- time: 2026-12-20T01:15:40
  kind: decision
  summary: "Released the non-reader lag fixes in phone 2.0.13 (213)"
  source: "publish-apk.mjs, publish-github.mjs, v2.0.13"
  affects: [non-reader-ui-lag-fast-build]
