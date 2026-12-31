---
id: mangafire-api-v2-encrypted
title: "Mangafire moved to /api/v2 with signed, encrypted responses"
category: concept
status: active
tags: [manga, mangafire, api, 404, signer]
created: "2026-12-18T02:22:10"
updated: "2026-12-31T04:40:38"
---

<!-- compiled_truth -->
Mangafire's API is at `https://mangafire.to/api/v2` and is signed and encrypted. The signing key belongs to the current site build: when the build changes, old `vrf` tokens stop working with `403 {"message":"This page is out of date. Reload it.","code":"key_retired"}`. On 2026-12-19 the site rotated from `window.__build` `347f021e2eef009ed2da4db6978a5fdf` (chunk `polyfill-mxsck4muDQb3iosT.js`) to `dc817a63021a0976bdd4fc81ad7d45ac` (chunk `polyfill-mxtslxy4BAQMlr0d.js`). The vendored `mangafire-polyfill.js` was re-vendored from the new chunks for the website, phone and old web client, and all three work again.

## What changed on mangafire.to

- API base: `https://mangafire.to/api/v2`.
- Routes: `/titles` and `/titles/top` replace the old listing routes; `/top-titles` no longer exists (`404` on v2). Working v2 calls: `/titles?page=1&limit=24&order[chapter_updated_at]=desc`, `/titles?keyword=...`, `/titles/top?page=1&limit=30` (extra `type`/`days` params make it answer an empty list — send only `page` and `limit`), `/titles/<hid>`, `/titles/<hid>/chapters`, `/chapters/<id>` (`data.pages.items[]`), `/filter-options`.
- Tokens: unsigned calls answer `403 {"message":"Missing token."}`. A token from a retired build answers `403 {"message":"This page is out of date. Reload it.","code":"key_retired"}`. Current tokens have the shape `...?vrf=<id>.<token>` (old `bss...` tokens and new `2z2...` tokens both occurred; the prefix is not stable).
- Signer chunk: served by the site as `polyfill-<hash>.js` beside `rolldown-runtime-<hash>.js` under `https://s.mfcdn.nl/build/mf24/assets/`. Current (2026-12-31) chunks: `polyfill-myaxa83kCdyHb8kv.js` import `{n as e} from "./rolldown-runtime-myaxa83kDilRcmsr.js"` (site build `5daee2f1f111024e27780ef912647fb1`). Export `a` is the request interceptor: call `sign(config, getUri)` where config is an axios-like `{url, method, params, headers, baseURL:'/api/v2'}`; it returns the config with a signed URL and `responseType:"arraybuffer"`. Both runtime and chunk are inlined into one `mangafire-polyfill.js` (runtime wrapper exposes `n`, then `const e = __rt.n`, then the chunk scope, `export default mfMod`). The chunk has an anti-tamper "Assignment to constant variable" probe that esbuild refuses to parse; the vendored copy replaces the function with `return new TypeError(...)` (the same error object). Two shapes are handled: the old `function X(){const v=0;try{v=1}catch(e){return e}return TypeError(...)}` and the 2026-12-31 shape `function jt(){try{(function e(){return e=1,e})()}catch(e){return e}return TypeError(...)}` (assignment to a function-expression name). Only the probe body is changed. The export map stays `{a: Rr, c: ir, i: Ur, n: Yr, o: Er, r: Vr, s: or, t: ii}`.
- Re-vendoring (automated): `node server/scripts/mangafire-signer.mjs` checks the vendored signer against live `/titles/top` and, when it fails, fetches the current chunks, patches them, validates the candidate before writing, writes the three copies and rebuilds the old web bundle (`--check` only tests; `--repair` forces). The manual steps are: fetch `https://mangafire.to/`, read `window.__build` and the `polyfill-*.js`/`rolldown-runtime-*.js` URLs, download both from `s.mfcdn.nl`, strip the import from the polyfill, replace the runtime's `export{s as n,l as r,o as t};` with `return { n: s };`, replace the polyfill's trailing `export{...}` with the returned object `{a: Rr, ...}`, apply the probe patch, and write the same file to `site/public/js/mangafire-polyfill.js`, `shell-mobile/overrides/androidApp/src/main/assets/mangafire-polyfill.js` and `server/client/src/mangafire-polyfill.js` (then `cd server && node client/build.mjs` for `server/public/index.html` + `android/app/src/main/assets/index.html`). Test it in a browser before shipping: an obfuscated chunk can parse but fail at run time.
- Responses are encrypted: headers `X-Enc: 1`, `Content-Type: application/octet-stream`. Export `r` (`_readProtectedBody`) decodes the axios-shaped response `{data: ArrayBuffer, status, headers, config}` back into `{data: <whole API JSON body>}` (so callers still read `body.data`). It checks `headers['x-enc']==='1'`; `x-build` is not required.
- CORS gotcha: mangafire sends `Access-Control-Allow-Origin: *` but does not expose `X-Enc`/`X-Build`, so a cross-origin browser fetch sees only `content-type: application/octet-stream`. The web clients therefore treat octet-stream as protected and supply `headers['x-enc']='1'` themselves before calling `readProtectedBody`.
- Shapes changed (snake_case, wrapped in `data`): title list `{data:[...], meta:{page,limit,has_more}}`, items use `latest_chapter`, `chapter_updated_at`, `rated_avg`, `poster.{small,medium,large}`; detail adds `synopsis_html`, `rating:{average,count}`, `genres:[{id,name}]`, `themes`, `demographics`, `authors:[{id,name}]`, `mal_id`, `anilist_id`; chapters items `{id (string), number, name, volume, language, type, created_at, updated_at}`, meta `has_more` (no `lastPage`); filter-options returns `{data:{genres:[{id,name}] (numeric ids), types:[{value,label}], statuses:[{value,label}], ...}}`.

## How the clients map v2

- Phone (`shell-mobile/overrides`): `Manga.java` API base `/api/v2`; `Transport.get` returns `Manga.Reply` (bytes + content-type/x-enc/x-build; `Reply.text` for JVM tests); `get()` signs via `MangaSigner.sign(path, paramsJson)` -> signed URL (falls back to Java `encode` when unsigned; 403/401 unsigned retry kept), then `read()` decrypts octet-stream answers through `MangaSigner.decode(bytes, headersJson, url)` -> JSON text. Routes/shapes: trending `/titles/top?page=1&limit=N` -> `shape(data)`; search `/titles` -> `{items,page,hasNext: meta.has_more}`; detail `/titles/<hid>` -> `shapeTitle` (description from `synopsis_html`, rating `rated_avg`/`rating.average`, malId `mal_id`, latestChapter `latest_chapter`, genres+themes+demographics names); chapters walk `data` while `meta.has_more` (language=en fallback without language) -> `{id, number, name, at: yyyy-MM-dd from epoch, created: epoch seconds}`; pages `/chapters/<id>` -> `data.pages.items[]` -> loopback proxies; filters unchanged `body.data`.
- Signer page `mf-signer.html` imports the vendored polyfill as a module; exposes `__mfSign(path, paramsJson)` (returns id; result JSON `{url,why,debug}` in `__mfResultFor(id)`) and `__mfDecode(base64, headersJson, url)` (returns id; decrypted JSON text in `__mfDecodedFor(id)`); `window.__mfReady=true` when the module loaded. The page and polyfill are served out of the APK assets on the mangafire.to origin by `MangaSigner.java`; the 2.0.12 debug build carries the new polyfill.
- Website (`site/public/js/manga-api.js`): imports `site/public/js/mangafire-polyfill.js`, signs with `mfSigner.a(config, getUri)` (`baseURL:'/api/v2'`), rewrites the signed URL to `https://mangafire.to`, fetches ArrayBuffer, adds `x-enc:1` for octet-stream and decodes with `mfSigner.r`. The website reads the MangaFire catalog directly from the browser; only reader pages go through the site API's `/api/manga/page`, which mfcdn answers 403 to (Cloudflare Worker `Cf-Worker` and Vercel Functions; the site opens the chapter in the embedded MangaFire reader instead). Covers/search/title/chapters work.
- Old web client (`server/client/src/manga-api.js`): same vendored polyfill, mapped to the old contracts; built to `server/public/index.html` and `android/app/src/main/assets/index.html`. `manga.js` compares chapter ids as strings.
- Tests: `MangaRouteTest` answers `Manga.Reply.text` and asserts v2 URLs/shapes; `MangaRetryTest` unchanged; `web-client.test.mjs` asserts `https://mangafire.to/api/v2`, `signRequest`, `x-enc` and `String(c.id)===String(chapter)`.

## Verified (2026-12-19, build dc817a63)

- Web: headless Edge harness against live mangafire.to with the new vendored file: `/titles/top`, `/filter-options`, `/titles/ro8ro`, `/titles/ro8ro/chapters`, `/titles?keyword=solo`, `/chapters/nxndmp0` all returned 200 and decrypted; 98 pages for chapter `nxndmp0`; the first page URL answered 200 JPEG from the CDN with `Referer: https://mangafire.to/`.
- Website: preview and production (https://sekai-v0ij29.freebuff.site) `/manga/ro8ro` rendered "All-Class Awakening: God Slayer" with 120 chapter buttons (`Ch. 100`...`Ch. 219`) and no 403/error text; production asset contains the patched `Mt(){return new TypeError...}` and site deploy is published.
- Phone: debug APK built and installed on 52070e9f as `com.nuviodebug.com` 2.0.12 (212) signed with the debug key (`adb push` to `/data/local/tmp/` then `pm install -r -d`, because Git Bash needs `MSYS2_ARG_CONV_EXCL='*'` for leading-slash paths). Loopback (`adb forward tcp:8787`) checks: `/manga/trending.json` 3 items (Overgeared, One Piece, All-Class Awakening: God Slayer), `/manga/search.json?q=solo` 3 items, `/manga/title.json?hid=ro8ro` title + rating 7.7, `/manga/chapters.json?hid=ro8ro` 307 chapters (first `nxndmp0` number 176), `/manga/filters.json` all groups, `/manga/pages.json?chapter=nxndmp0` 98 pages, `/manga/page?u=...` 200 `image/jpeg` 152,665 bytes. Logcat shows `[mf-signer] ready`, `signed GET .../api/v2/...`, no upstream 403. `web-client.test.mjs` 54/54; `:androidApp:assembleFullDebug` BUILD SUCCESSFUL in 8m 13s.

## Build notes

- Toolchain lives on C: under `C:/Users/micro/AppData/Local/Temp/sekai-tools` (Temurin JDK 17 at `jdk/jdk-17.0.21.1+2`, Android SDK at `sdk` with platform 37.0/build-tools 37.0.0 + 36.0.0). Upstream NuvioMobile pin `229c083cf3db7bab6fda284484f87439eb4e0eb0` is cloned at `/tmp/sekai-upstream`; copying all overrides changes timestamps and triggers a full Kotlin rebuild (~8 min), so run long builds in the background and poll the log. Gradle wrapper is 9.4.1; invoke as `java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain :androidApp:assembleFullDebug --no-daemon --console=plain`.
- On Git Bash, adb arguments that start with `/` (e.g. `/data/local/tmp/...`) need `MSYS2_ARG_CONV_EXCL='*'` and local paths must be Windows paths (`C:/...`), otherwise Git Bash rewrites the remote path into the Git install folder. Curl on native Windows also needs native output paths (`C:/...`) once `MSYS2_ARG_CONV_EXCL='*'` is set.

## Current build and the phone's auto-updater (2026-12-22)

- Build `a41e8de08a6a3e59891ed462bf05aa2a` (chunks `polyfill-mxwmvn0mCoA6Udqi.js`, `rolldown-runtime-mxwmvn0mDilRcmsr.js`) retired the `dc817a63` key: old tokens answer 403 `key_retired`. The vendored `mangafire-polyfill.js` for the website and the phone asset were rebuilt for it. `buildVendored`/`repair` in `server/scripts/mangafire-signer.mjs` now write a `// site-build: <hash>` marker into the file and `repair` passes the home page's `__build`.
- Phone (`MangaSigner.java`): the signer updates itself. `mangafire-polyfill.js` is served from `candidateFile()` -> `bundleFile()` (`mangafire-signer.js` in the app's files dir) -> the APK asset. On start a background thread calls `updateFromSite(false)` (10-minute throttle; it returns at once when the bundle's marker equals the live `__build`); a `key_retired` 403 in `Manga.get()` calls `updateFromSite(true)` and retries the signed request once. With `force` the throttle is skipped and the bundle is rebuilt even when its marker names the live build, because the refusal says the key stopped working, not the name. The update fetches the home page, reads `__build`, the `polyfill-*.js` URL and its runtime import, builds the bundle with the Java twin `buildVendored` of the Node script (inlines runtime and polyfill, patches the single anti-tamper probe, adds the marker), writes `mangafire-signer.next.js`, reloads the WebView, checks the candidate by signing `/titles/top` + HTTP GET + decode + `data`/`items`, then renames it to `mangafire-signer.js` and reloads. A candidate that fails is deleted and the previous bundle is loaded again. `Manga.Refusal` keeps the 403 body so `retired()` can see `key_retired`/`out of date`.
- The start-up check is best effort: on a cold start the network can be not connected yet (`Software caused connection abort`), the check is skipped until the next call or a `key_retired`.
- Swap test (2026-12-22, phone 52070e9f): a debug build (`com.nuviodebug.com`) carrying the old `dc817a63` signer with a `// site-build: dc817a63...` marker booted, logged `signer candidate built from site build a41e8de0... (370240 bytes); checking it` then `signer updated from the live site: build a41e8de0...`; `files/mangafire-signer.js` was 370242 bytes with the new marker and `/manga/title.json` returned 200; after a restart the log said `signer is current (site build a41e8de0...)` and the route still returned 200. A second run with a stored bundle that had a matching marker but the retired key: boot said `signer is current`, the first `/manga/title.json` got 403 `key_retired`, logged `signer retired upstream; updating it from mangafire.to`, rebuilt, verified and stored the bundle, and the same request returned 200 in 2.1 s; the next call returned 200 in 0.27 s with no second rebuild.
- Website self-update (2026-12-22): a Worker route `/api/manga/signer.js` was tried and removed — Cloudflare Worker requests to `mangafire.to` (home page, `/api/v2`) answer openresty 404 whatever the headers, and the home page sends no CORS header to browsers, so the chunk name cannot be read from there. The CDN build manifest `https://s.mfcdn.nl/build/mf24/manifest.json` does answer `access-control-allow-origin: *` (cache-bust it: `Cache-Control: max-age=14400`), names the signer chunk (`name: "polyfill"`, `file: assets/polyfill-<hash>.js`), and the chunks on `s.mfcdn.nl` are CORS-open too. `site/public/js/mangafire-signer-update.js` (twin of the script's `buildVendored`, held equal by a test) fetches the manifest, builds the module from the live chunks, imports it from a blob URL, checks it by signing and reading `/titles/top`, and stores it in `localStorage` (`sekai.mf.signer.v1`: `{build: <chunk file>, code, savedAt}`). `manga-api.js` loads that stored signer on start, asks the manifest for the current chunk at most once a minute per page, and swaps when the chunk differs; when a signed call fails in a way a newer signer can mend (401/403/404, `key_retired`/`out of date` body, signing or decoding failure) it runs one shared check-and-swap and retries the call once. The bundled `mangafire-polyfill.js` stays as the first-visit fallback; a fresh browser rebuilds once from the CDN and then uses its stored copy. `mangafire-signer.mjs --repair` plus a deploy is still the way to refresh the bundled copies in the repo (phone asset).
- 2026-12-31 build rotation: build `5daee2f1f111024e27780ef912647fb1` retired the earlier key; the desktop in-app repair and the CI repair failed with "expected one anti-tamper probe to patch, found 0" because the probe changed from the const shape to the function-name shape. `buildVendored` in `server/scripts/mangafire-signer.mjs`, `site/public/js/mangafire-signer-update.js` and `MangaSigner.java` now matches both shapes, and the three vendored copies were rebuilt from the new chunks. Verified: with the old signer, `mangaTrending` in `server/src/manga.mjs` repaired `server/data/mangafire-signer.js` and returned titles; the installed desktop app (1.0.13 reinstall) serves `/api/manga/trending` again.


## Timeline

- time: 2026-12-18T02:22:10
  kind: decision
  summary: "Created this page: Mangafire moved to /api/v2 with signed, encrypted responses"
  source: "adb on 52070e9f app.hanime.shell 2.0.11, mangafire.to mf24 bundle"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-18T02:22:18
  kind: decision
  summary: "Fill in the new API base, routes, signer chunk, encrypted response format and blast radius"
  source: "adb on 52070e9f app.hanime.shell 2.0.11, mangafire.to mf24 bundle"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-18T02:58:44
  kind: decision
  summary: "Record the v2 migration: signer page, Java and web client moved to /api/v2 with sign+decrypt; CORS hides X-Enc so the web client infers it from Content-Type"
  source: "mangafire v2 migration (web Edge test passed, Android build in progress)"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-18T03:13:27
  kind: decision
  summary: "Verified on phone 52070e9f: debug APK signs and decrypts all v2 manga routes; web client verified live in Edge (54/54 tests)"
  source: "adb 52070e9f com.nuviodebug.com 2.0.11 + Edge headless + MangaRouteTest"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-18T03:13:27
  kind: evidence
  summary: "Phone verification passed: debug APK 2.0.11 on 52070e9f signed and decrypted trending/search/detail/chapters/pages/filters v2 calls; MangaRouteTest and web-client tests passed"
  source: "adb 52070e9f logcat ShellManga + loopback 8787 curls, Gradle testFullDebugUnitTest, node --test web-client.test.mjs"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-19T20:28:26
  kind: decision
  summary: "Mangafire rotated its signer to build dc817a63 (polyfill-mxtslxy4BAQMlr0d.js); old tokens answer 403 key_retired, and the re-vendored polyfill restores the website, debug phone app and old web client."
  source: "mangafire.to build dc817a63, Edge headless, production site, adb 52070e9f debug 2.0.12"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-19T20:28:26
  kind: decision
  summary: "Mangafire rotated its signing key (build dc817a63, chunk polyfill-mxtslxy4BAQMlr0d.js); old tokens now answer 403 key_retired. Re-vendored the new package into the three mangafire-polyfill.js copies and rebuilt the legacy web client bundle."
  source: "mangafire.to home HTML + token probe, /tmp build script"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-19T20:28:26
  kind: evidence
  summary: "Verified the new signer: Edge harness signed+decrypted all v2 routes; production site /manga/ro8ro rendered title and 120 chapters; phone 52070e9f com.nuviodebug.com 2.0.12 listed trending/title/search/chapters (307)/pages (98) and proxied a page image (200 JPEG 152,665 bytes); web-client.test.mjs 54/54."
  source: "Edge headless, https://sekai-v0ij29.freebuff.site, adb logcat ShellManga + loopback 8787, node --test"
  affects: [mangafire-api-v2-encrypted, website-on-cloudflare-worker]

- time: 2026-12-20T01:39:07
  kind: decision
  summary: "The MangaFire signer now has a self-check and auto-repair script; recorded the command and what a repair does"
  source: "server/scripts/mangafire-signer.mjs, server/test/mangafire-signer.test.mjs"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-20T01:39:07
  kind: evidence
  summary: "2026-12-20: mangafire-signer.mjs --check passed against live mangafire.to (HTTP 200, build dc817a63, first title Overgeared); --repair regenerated all three copies byte-for-byte identical to the committed files and rebuilt the old web bundle with no diff; the script loads the chunk in Node with browser globals and process hidden. New unit tests 5/5 and web-client.test.mjs 54/54 pass."
  source: "node server/scripts/mangafire-signer.mjs, node --test, live mangafire.to"
  affects: [mangafire-api-v2-encrypted, website-on-cloudflare-worker]

- time: 2026-12-22T00:36:30
  kind: decision
  summary: "Record the a41e8de0 rotation, the phone's self-updating signer and the verified swap test"
  source: "phone 2.0.20 session, MangaSigner.java, adb 52070e9f"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T00:36:31
  kind: decision
  summary: "The phone signer updates itself on a build change and on key_retired (forced rebuild regardless of marker); the website live-signer Worker route was removed because mangafire.to answers 404 to Cloudflare Worker requests."
  source: "MangaSigner.java, site Worker probe 2026-12-21"
  affects: [mangafire-api-v2-encrypted, website-on-cloudflare-worker]

- time: 2026-12-22T00:36:31
  kind: evidence
  summary: "Debug build with the old dc817a63 bundle swapped itself to build a41e8de0 on 52070e9f (candidate built, checked, stored; title.json 200; current after restart); a bundle with a matching marker but a retired key rebuilt after the 403 key_retired and the same request returned 200 in 2.1 s."
  source: "adb 52070e9f com.nuviodebug.com logcat + run-as, loopback /manga/title.json"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T00:49:17
  kind: note
  summary: "Released phone 2.0.20 (versionCode 220) and GitHub release v2.0.20 (app.hanime.shell-220.apk, sha256 6f7eef32..., 128200983 bytes); website polyfill rebuilt for build a41e8de0."
  source: "publish-apk.mjs, publish-github.mjs 2026-12-22"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T00:51:14
  kind: evidence
  summary: "Production site deployed (mf-signer-revert-prod-20261222a, published true): /js/mangafire-polyfill.js serves the a41e8de0 build (371106 bytes, marker present, same hash as preview), /api/manga/signer.js returns 404, /js/manga-api.js has no signer route, home 200."
  source: "sites deploy + inspect, curl production 2026-12-22"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T01:19:59
  kind: decision
  summary: "Record the website's self-updating MangaFire signer (CDN manifest, browser-built bundle, stored in localStorage)"
  source: "site/public/js/mangafire-signer-update.js, manga-api.js, Edge test 2026-12-22"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T01:20:11
  kind: evidence
  summary: "Edge headless on preview and production: fresh profile rendered /manga/0m1q9 (120 chapters) and stored the rebuilt signer polyfill-mxwmvn0mCoA6Udqi.js (370150 bytes, marker, default export); with the retired dc817a63 signer in localStorage the first calls got 403 /titles/0m1q9 and /chapters, the page rebuilt and stored the live chunk, and the retry returned 200 with 120 chapters; the next load used the stored signer with no 403 and no rebuild. Server tests 229/229 (4 new for the site updater)."
  source: "mf-selfupdate-edge.mjs (Edge headless CDP), preview + production 2026-12-22"
  affects: [mangafire-api-v2-encrypted, website-on-cloudflare-worker]

- time: 2026-12-22T02:32:45
  kind: evidence
  summary: "Vendored MangaFire signer rebuilt by mangafire-signer.mjs --repair for site build 607508c07bc44ee06ba8bee282b69e3b (chunk polyfill-mxy2bjt1CEwLrmJN.js); canonical check passes; daily canary now watches it"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T03:36:15
  kind: evidence
  summary: "Vendored files now carry // signer-chunk: <polyfill chunk> next to // site-build: <__build> (buildVendored 4th arg; repair writes it; website updater caller passes chunk); repair 2026-12-22 03:45Z rebuilt both copies for chunk polyfill-mxy2bjt1CEwLrmJN.js, build 607508c07bc44ee06ba8bee282b69e3b"
  source: 2026-12-22 canary mangafire gap fix
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-22T04:27:11
  kind: decision
  summary: "The signer now repairs itself: daily mangafire-repair workflow runs --repair --browser under xvfb (openBrowserPage, in-page fetch with credentials same-origin) and opens a PR from mangafire-signer-repair-<build> when the vendored files change; GitHub Actions PR creation was enabled on the repo"
  source: "commit 44f8b31, run 50971821148"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-29T02:53:48
  kind: decision
  summary: "Website reader pages now go through the Vercel Function's /api/manga/page, which mfcdn also answers 403 to; the embedded MangaFire reader stays"
  source: "website-on-vercel, curl /api/manga/page 2026-12-29"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-31T04:15:04
  kind: decision
  summary: "Build 5daee2f1 retired the key; probe changed to the function-name shape and buildVendored now handles both shapes"
  source: "server/scripts/mangafire-signer.mjs, site/public/js/mangafire-signer-update.js, MangaSigner.java, live repair 2026-12-31"
  affects: [mangafire-api-v2-encrypted]

- time: 2026-12-31T04:40:38
  kind: evidence
  summary: "Phone signer auto-update verified live 2026-12-31 on 52070e9f with the fixed Java twin (2.0.23 test build carrying the old retired signer): 403 key_retired, candidate built from the live chunks of build 5daee2f1, checked in the WebView, stored and reloaded, retry 200 in 7.4 s; after restart the log said signer is current. Shipped in phone 2.0.23."
  source: "adb 52070e9f logcat ShellManga, /manga/trending.json and /manga/title.json"
  affects: [mangafire-api-v2-encrypted, phone-release-is-two-publishes]
