---
id: mangafire-api-v2-encrypted
title: "Mangafire moved to /api/v2 with signed, encrypted responses"
category: concept
status: active
tags: [manga, mangafire, api, 404, signer]
created: "2026-12-18T02:22:10"
updated: "2026-12-20T01:39:07"
---

<!-- compiled_truth -->
Mangafire's API is at `https://mangafire.to/api/v2` and is signed and encrypted. The signing key belongs to the current site build: when the build changes, old `vrf` tokens stop working with `403 {"message":"This page is out of date. Reload it.","code":"key_retired"}`. On 2026-12-19 the site rotated from `window.__build` `347f021e2eef009ed2da4db6978a5fdf` (chunk `polyfill-mxsck4muDQb3iosT.js`) to `dc817a63021a0976bdd4fc81ad7d45ac` (chunk `polyfill-mxtslxy4BAQMlr0d.js`). The vendored `mangafire-polyfill.js` was re-vendored from the new chunks for the website, phone and old web client, and all three work again.

## What changed on mangafire.to

- API base: `https://mangafire.to/api/v2`.
- Routes: `/titles` and `/titles/top` replace the old listing routes; `/top-titles` no longer exists (`404` on v2). Working v2 calls: `/titles?page=1&limit=24&order[chapter_updated_at]=desc`, `/titles?keyword=...`, `/titles/top?page=1&limit=30` (extra `type`/`days` params make it answer an empty list — send only `page` and `limit`), `/titles/<hid>`, `/titles/<hid>/chapters`, `/chapters/<id>` (`data.pages.items[]`), `/filter-options`.
- Tokens: unsigned calls answer `403 {"message":"Missing token."}`. A token from a retired build answers `403 {"message":"This page is out of date. Reload it.","code":"key_retired"}`. Current tokens have the shape `...?vrf=<id>.<token>` (old `bss...` tokens and new `2z2...` tokens both occurred; the prefix is not stable).
- Signer chunk: served by the site as `polyfill-<hash>.js` beside `rolldown-runtime-<hash>.js` under `https://s.mfcdn.nl/build/mf24/assets/`. Current (2026-12-19) chunks: `polyfill-mxtslxy4BAQMlr0d.js` import `{n as e} from "./rolldown-runtime-mxtslxy4DilRcmsr.js"` (the runtime is unchanged from the first v2 build). Export `a` is the request interceptor: call `sign(config, getUri)` where config is an axios-like `{url, method, params, headers, baseURL:'/api/v2'}`; it returns the config with a signed URL and `responseType:"arraybuffer"`. Both runtime and chunk are inlined into one `mangafire-polyfill.js` (runtime wrapper exposes `n`, then `const e = __rt.n`, then the chunk scope, `export default mfMod`). The chunk has an anti-tamper `const e=0; try{e=1}...` probe that esbuild refuses to parse; the vendored copy replaces the function with `return new TypeError(\`Assignment to constant variable.\`)` (same error object). In the current chunk that function is `Mt()` (it was `Ke()` in the first build); only the probe body is changed. The export map stays `{a: Rr, c: ir, i: Ur, n: Yr, o: Er, r: Vr, s: or, t: ii}`.
- Re-vendoring (automated): `node server/scripts/mangafire-signer.mjs` checks the vendored signer against live `/titles/top` and, when it fails, fetches the current chunks, patches them, validates the candidate before writing, writes the three copies and rebuilds the old web bundle (`--check` only tests; `--repair` forces). The manual steps are: fetch `https://mangafire.to/`, read `window.__build` and the `polyfill-*.js`/`rolldown-runtime-*.js` URLs, download both from `s.mfcdn.nl`, strip the import from the polyfill, replace the runtime's `export{s as n,l as r,o as t};` with `return { n: s };`, replace the polyfill's trailing `export{...}` with the returned object `{a: Rr, ...}`, apply the probe patch, and write the same file to `site/public/js/mangafire-polyfill.js`, `shell-mobile/overrides/androidApp/src/main/assets/mangafire-polyfill.js` and `server/client/src/mangafire-polyfill.js` (then `cd server && node client/build.mjs` for `server/public/index.html` + `android/app/src/main/assets/index.html`). Test it in a browser before shipping: an obfuscated chunk can parse but fail at run time.
- Responses are encrypted: headers `X-Enc: 1`, `Content-Type: application/octet-stream`. Export `r` (`_readProtectedBody`) decodes the axios-shaped response `{data: ArrayBuffer, status, headers, config}` back into `{data: <whole API JSON body>}` (so callers still read `body.data`). It checks `headers['x-enc']==='1'`; `x-build` is not required.
- CORS gotcha: mangafire sends `Access-Control-Allow-Origin: *` but does not expose `X-Enc`/`X-Build`, so a cross-origin browser fetch sees only `content-type: application/octet-stream`. The web clients therefore treat octet-stream as protected and supply `headers['x-enc']='1'` themselves before calling `readProtectedBody`.
- Shapes changed (snake_case, wrapped in `data`): title list `{data:[...], meta:{page,limit,has_more}}`, items use `latest_chapter`, `chapter_updated_at`, `rated_avg`, `poster.{small,medium,large}`; detail adds `synopsis_html`, `rating:{average,count}`, `genres:[{id,name}]`, `themes`, `demographics`, `authors:[{id,name}]`, `mal_id`, `anilist_id`; chapters items `{id (string), number, name, volume, language, type, created_at, updated_at}`, meta `has_more` (no `lastPage`); filter-options returns `{data:{genres:[{id,name}] (numeric ids), types:[{value,label}], statuses:[{value,label}], ...}}`.

## How the clients map v2

- Phone (`shell-mobile/overrides`): `Manga.java` API base `/api/v2`; `Transport.get` returns `Manga.Reply` (bytes + content-type/x-enc/x-build; `Reply.text` for JVM tests); `get()` signs via `MangaSigner.sign(path, paramsJson)` -> signed URL (falls back to Java `encode` when unsigned; 403/401 unsigned retry kept), then `read()` decrypts octet-stream answers through `MangaSigner.decode(bytes, headersJson, url)` -> JSON text. Routes/shapes: trending `/titles/top?page=1&limit=N` -> `shape(data)`; search `/titles` -> `{items,page,hasNext: meta.has_more}`; detail `/titles/<hid>` -> `shapeTitle` (description from `synopsis_html`, rating `rated_avg`/`rating.average`, malId `mal_id`, latestChapter `latest_chapter`, genres+themes+demographics names); chapters walk `data` while `meta.has_more` (language=en fallback without language) -> `{id, number, name, at: yyyy-MM-dd from epoch, created: epoch seconds}`; pages `/chapters/<id>` -> `data.pages.items[]` -> loopback proxies; filters unchanged `body.data`.
- Signer page `mf-signer.html` imports the vendored polyfill as a module; exposes `__mfSign(path, paramsJson)` (returns id; result JSON `{url,why,debug}` in `__mfResultFor(id)`) and `__mfDecode(base64, headersJson, url)` (returns id; decrypted JSON text in `__mfDecodedFor(id)`); `window.__mfReady=true` when the module loaded. The page and polyfill are served out of the APK assets on the mangafire.to origin by `MangaSigner.java`; the 2.0.12 debug build carries the new polyfill.
- Website (`site/public/js/manga-api.js`): imports `site/public/js/mangafire-polyfill.js`, signs with `mfSigner.a(config, getUri)` (`baseURL:'/api/v2'`), rewrites the signed URL to `https://mangafire.to`, fetches ArrayBuffer, adds `x-enc:1` for octet-stream and decodes with `mfSigner.r`. The website reads the MangaFire catalog directly from the browser; only reader pages go through the Worker's `/api/manga/page`, which Cloudflare's `Cf-Worker` header makes 403 (unchanged; the site shows the `Read this chapter on mangafire.to` fallback). Covers/search/title/chapters work.
- Old web client (`server/client/src/manga-api.js`): same vendored polyfill, mapped to the old contracts; built to `server/public/index.html` and `android/app/src/main/assets/index.html`. `manga.js` compares chapter ids as strings.
- Tests: `MangaRouteTest` answers `Manga.Reply.text` and asserts v2 URLs/shapes; `MangaRetryTest` unchanged; `web-client.test.mjs` asserts `https://mangafire.to/api/v2`, `signRequest`, `x-enc` and `String(c.id)===String(chapter)`.

## Verified (2026-12-19, build dc817a63)

- Web: headless Edge harness against live mangafire.to with the new vendored file: `/titles/top`, `/filter-options`, `/titles/ro8ro`, `/titles/ro8ro/chapters`, `/titles?keyword=solo`, `/chapters/nxndmp0` all returned 200 and decrypted; 98 pages for chapter `nxndmp0`; the first page URL answered 200 JPEG from the CDN with `Referer: https://mangafire.to/`.
- Website: preview and production (https://sekai-v0ij29.freebuff.site) `/manga/ro8ro` rendered "All-Class Awakening: God Slayer" with 120 chapter buttons (`Ch. 100`...`Ch. 219`) and no 403/error text; production asset contains the patched `Mt(){return new TypeError...}` and site deploy is published.
- Phone: debug APK built and installed on 52070e9f as `com.nuviodebug.com` 2.0.12 (212) signed with the debug key (`adb push` to `/data/local/tmp/` then `pm install -r -d`, because Git Bash needs `MSYS2_ARG_CONV_EXCL='*'` for leading-slash paths). Loopback (`adb forward tcp:8787`) checks: `/manga/trending.json` 3 items (Overgeared, One Piece, All-Class Awakening: God Slayer), `/manga/search.json?q=solo` 3 items, `/manga/title.json?hid=ro8ro` title + rating 7.7, `/manga/chapters.json?hid=ro8ro` 307 chapters (first `nxndmp0` number 176), `/manga/filters.json` all groups, `/manga/pages.json?chapter=nxndmp0` 98 pages, `/manga/page?u=...` 200 `image/jpeg` 152,665 bytes. Logcat shows `[mf-signer] ready`, `signed GET .../api/v2/...`, no upstream 403. `web-client.test.mjs` 54/54; `:androidApp:assembleFullDebug` BUILD SUCCESSFUL in 8m 13s.

## Build notes

- Toolchain lives on C: under `C:/Users/micro/AppData/Local/Temp/sekai-tools` (Temurin JDK 17 at `jdk/jdk-17.0.21.1+2`, Android SDK at `sdk` with platform 37.0/build-tools 37.0.0 + 36.0.0). Upstream NuvioMobile pin `229c083cf3db7bab6fda284484f87439eb4e0eb0` is cloned at `/tmp/sekai-upstream`; copying all overrides changes timestamps and triggers a full Kotlin rebuild (~8 min), so run long builds in the background and poll the log. Gradle wrapper is 9.4.1; invoke as `java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain :androidApp:assembleFullDebug --no-daemon --console=plain`.
- On Git Bash, adb arguments that start with `/` (e.g. `/data/local/tmp/...`) need `MSYS2_ARG_CONV_EXCL='*'` and local paths must be Windows paths (`C:/...`), otherwise Git Bash rewrites the remote path into the Git install folder. Curl on native Windows also needs native output paths (`C:/...`) once `MSYS2_ARG_CONV_EXCL='*'` is set.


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
