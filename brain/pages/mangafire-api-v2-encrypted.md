---
id: mangafire-api-v2-encrypted
title: "Mangafire moved to /api/v2 with signed, encrypted responses"
category: concept
status: active
tags: [manga, mangafire, api, 404, signer]
created: "2026-12-18T02:22:10"
updated: "2026-12-18T03:13:27"
---

<!-- compiled_truth -->
Mangafire rebuilt its site (build `mf24`, `window.__build` `347f021e2eef009ed2da4db6978a5fdf`) around `/api/v2`, and every old `/api/...` route now answers 404. Both Mangafire clients (phone Java + web) are migrated to `/api/v2`, the new signer chunk and encrypted answers.

## What changed on mangafire.to

- API base: `https://mangafire.to/api` -> `https://mangafire.to/api/v2`.
- Routes: `/titles` and `/titles/top` replace the old listing routes; `/top-titles` no longer exists (`404` on v2). Working v2 calls: `/titles?page=1&limit=24&order[chapter_updated_at]=desc`, `/titles?keyword=...`, `/titles/top?page=1&limit=30` (extra `type`/`days` params make it answer an empty list — send only `page` and `limit`), `/titles/<hid>`, `/titles/<hid>/chapters`, `/chapters/<id>` (`data.pages.items[]`), `/filter-options`.
- Tokens: v2 rejects the old signer's `vrf` with `403 {"message":"Invalid token."}` and unsigned calls with `403 {"message":"Missing token."}`.
- Signer chunk replaced: `polyfill-mxsck4muDQb3iosT.js` (mangafire's `polyfill-*.js`). Export `a` is now the request interceptor itself: call `sign(config, getUri)` where config is an axios-like `{url, method, params, headers, baseURL:'/api/v2'}`; it returns the config with a signed URL (`...?vrf=bss.<id>.<token>`) and `responseType:"arraybuffer"`. Chunk imports `./rolldown-runtime-mxsck4muDilRcmsr.js`; both are vendored inline in `mangafire-polyfill.js` (one wrapper scope for the runtime, one for the chunk). The chunk has an anti-tamper `const e=0; try{e=1}...` probe that esbuild refuses to parse; the vendored copy replaces `Ke()` with `return new TypeError('Assignment to constant variable.')` (same error object, nothing else changed).
- Responses are encrypted: headers `X-Enc: 1`, `Content-Type: application/octet-stream`. Export `r` (`_readProtectedBody`) decodes the axios-shaped response `{data: ArrayBuffer, status, headers, config}` back into `{data: <whole API JSON body>}` (so callers still read `body.data`). It checks `headers['x-enc']==='1'`; `x-build` is not required (verified absent and still decrypts).
- CORS gotcha: mangafire sends `Access-Control-Allow-Origin: *` but does not expose `X-Enc`/`X-Build`, so a cross-origin browser fetch sees only `content-type: application/octet-stream`. The web client therefore treats octet-stream as protected and supplies `headers['x-enc']='1'` itself before calling `readProtectedBody`. Without that it silently returns the raw bytes.
- Shapes changed (snake_case, wrapped in `data`): title list `{data:[...], meta:{page,limit,has_more}}`, items use `latest_chapter`, `chapter_updated_at`, `rated_avg`, `poster.{small,medium,large}`; detail adds `synopsis_html`, `rating:{average,count}`, `genres:[{id,name}]`, `themes`, `demographics`, `authors:[{id,name}]`, `mal_id`, `anilist_id`; chapters items `{id (string e.g. nxnmjx6), number, name, volume, language, type, created_at, updated_at}`, meta `has_more` (no `lastPage`); filter-options returns `{data:{genres:[{id,name}] (numeric ids), types:[{value,label}], statuses:[{value,label}], ...}}`.

## How the clients map v2

- Phone (`shell-mobile/overrides`): `Manga.java` API base `/api/v2`; `Transport.get` returns `Manga.Reply` (bytes + content-type/x-enc/x-build; `Reply.text` for JVM tests); `get()` signs via `MangaSigner.sign(path, paramsJson)` -> signed URL (falls back to Java `encode` when unsigned; 403/401 unsigned retry kept), then `read()` decrypts octet-stream answers through `MangaSigner.decode(bytes, headersJson, url)` -> JSON text. Routes/shapes: trending `/titles/top?page=1&limit=N` -> `shape(data)`; search `/titles` -> `{items,page,hasNext: meta.has_more}`; detail `/titles/<hid>` -> `shapeTitle` (description from `synopsis_html`, rating `rated_avg`/`rating.average`, malId `mal_id`, latestChapter `latest_chapter`, genres+themes+demographics names); chapters walk `data` while `meta.has_more` (language=en fallback without language) -> `{id, number, name, at: yyyy-MM-dd from epoch, created: epoch seconds}`; pages `/chapters/<id>` -> `data.pages.items[]` -> loopback proxies; filters unchanged `body.data`.
- Signer page `mf-signer.html` imports the vendored polyfill as a module; exposes `__mfSign(path, paramsJson)` (returns id; result JSON `{url,why,debug}` in `__mfResultFor(id)`) and `__mfDecode(base64, headersJson, url)` (returns id; decrypted JSON text in `__mfDecodedFor(id)`); `window.__mfReady=true` when the module loaded.
- Web (`server/client/src/manga-api.js`): imports the vendored polyfill, signs with `mfSigner.a(config, getUri)` (`baseURL:'/api/v2'`), rewrites the signed URL (built on page origin) to `https://mangafire.to`, fetches ArrayBuffer, adds `x-enc:1` for octet-stream and decodes with `mfSigner.r`; maps v2 to the old contracts: cards keep `hid`, detail adds `synopsisHtml`/`rating`/`follows`/`languages`/`genres[{id,name}]`/`authors[]`/`artists[]`/`malId`, chapters map to `{id string, number string, name, createdAt epoch seconds}` (pager checks `meta.has_more`), pages from `data.pages.items`. `manga.js` chapter ids are compared/rendered as strings (v2 ids like `nxnmjx6`; old `Number(c.id)` produced NaN in the list button, jump panel, restore-history and next-chapter paths).
- Tests: `MangaRouteTest` answers `Manga.Reply.text` and asserts v2 URLs/shapes (`titles/top?page=1&limit=30`, `has_more`, string chapter ids, `pages.items`, detail tags/rating); `MangaRetryTest` unchanged; `web-client.test.mjs` asserts `https://mangafire.to/api/v2`, `signRequest`, `x-enc` and `String(c.id)===String(chapter)`.

## Verified

- Web: live Edge headless run against real mangafire.to via 127.0.0.1 test page returned trending (4), search (`hasNext:true`), detail (rating 7.7, genres Action/Fantasy/Monsters/Shounen), 306 chapters (`nxnmjx6`, createdAt epoch), 91 pages, filters (4 types, 5 statuses, 30 genres). Built client (`server/public/index.html` and `android/app/src/main/assets/index.html`) passes `web-client.test.mjs` 54/54.
- Phone: APK (`/tmp/sekai-upstream/androidApp/build/outputs/apk/full/debug/androidApp-full-debug.apk`, 168 MB) built and installed on 52070e9f as `com.nuviodebug.com` 2.0.11 (211) (streamed `adb install` got `INSTALL_FAILED_USER_RESTRICTED`; `adb push` to `/data/local/tmp/` + `pm install -r -d` succeeded). Release `app.hanime.shell` was force-stopped to free port 8787 and the debug app was launched. Signer log: `[mf-signer] ready` -> `signed GET .../api/v2/titles/top?page=1&limit=3&vrf=...` -> decrypted. Loopback (`adb forward tcp:8787`) tests all returned decrypted v2 data with no ShellManga warnings/errors: trending 3 items (Overgeared, One Piece, The Greatest Estate Developer; rating/latestChapter strings); search `q=solo` 4 items `hasNext:true`; filtered browse `type=manhwa&genre=1` works; title `ro8ro` rating 7.7, genres Action/Fantasy/Monsters/Shounen, 730-char description, latestChapter 175; chapters 306 with string ids (`nxnmjx6` number 175, `at: 2026-12-11`, `created: 1797015601`, oldest `v6e1rx` number 0); filters 4 types/5 statuses/30 genres; pages chapter `nxnmjx6` 91 loopback URLs; `/manga/page` returned 200 image/jpeg 146,201 bytes. `:androidApp:testFullDebugUnitTest --tests app.hanime.shell.MangaRouteTest` BUILD SUCCESSFUL.

## Build notes

- Toolchain lives on C: under `C:/Users/micro/AppData/Local/Temp/sekai-tools` (Temurin JDK 17, Android SDK with `platforms;android-37.0`, `build-tools;37.0.0` + 36.0.0). Upstream NuvioMobile pin `229c083cf3db7bab6fda284484f87439eb4e0eb0` is cloned at `/tmp/sekai-upstream` (not on F:, which failed once mid-session); overrides are copied over it and `local.properties` sets `sdk.dir` with forward slashes. Gradle wrapper is 9.4.1 (AGP 9.2.0, compileSdk 37.0, targetSdk 36, minSdk 24). Scripts invoke it as `java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain :androidApp:assembleFullDebug --no-daemon --console=plain`.
- On Git Bash, adb arguments that start with `/` (e.g. `/data/local/tmp/...`) need `MSYS2_ARG_CONV_EXCL='*'` and local paths must be Windows paths (`C:/...`), otherwise Git Bash rewrites the remote path.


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
