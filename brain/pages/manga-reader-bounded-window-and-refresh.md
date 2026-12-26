---
id: manga-reader-bounded-window-and-refresh
title: The phone manga reader keeps a bounded strip and can refresh a page or chapter
category: decision
status: active
tags: [manga, reader, memory, refresh, offline]
created: "2026-12-19T21:49:20"
updated: "2026-12-26T21:17:27"
---

<!-- compiled_truth -->
Reading about 200 chapters in one app run used to get slow and then crash: the continuous strip kept every chapter row, a full-chapter Coil prefetch kept uploading images, and `Manga.PAGES` was a map that never evicted (96 MB before it even began refusing entries). On bad internet a clipped page body was passed on and cached as if whole, and the reader had no way to ask again.

## Bounded memory

- `Manga.java`: `PAGES` is an access-order `LinkedHashMap` with a 24 MB byte budget (`PAGE_CACHE_BYTES`). `rememberPage` drops the least recently viewed pages; `forgetPage` removes an entry so a failed refresh cannot leave an old page as a cache hit.
- `MangaScreen.kt`: the continuous strip keeps the current chapter, the next chapter ahead and one chapter behind (`READER_CHAPTERS_KEPT_BEHIND = 1`). A trim effect removes older chapters and their Coil memory-cache keys. Pages more than four behind the first visible page (`READER_PAGES_KEPT_BEHIND = 4`) are also evicted from Coil's memory cache. The old whole-chapter Coil prefetch loop was removed; only the next chapter's page list is prefetched.
- The page-list cache in `MangaApi.pages` is still bounded and skips eviction when replacing the same chapter key.

## Whole pages only

- Both download paths in `Manga.java` (HttpURLConnection and the OkHttp fallback) reject empty bodies and bodies shorter than `Content-Length`. The check is skipped when `Content-Encoding` is present because the header names the compressed size while the stream returns decoded bytes.
- `/manga/page` now sends `cache-control: no-store`; reader image requests in Coil use `diskCachePolicy(CachePolicy.DISABLED)`.
- `ReaderPageImage` keeps the page's 2:3 space while loading, shows a loading indicator, and on error keeps the space and shows "Page N did not load." with a "Retry page" button. A failed page no longer collapses and pulls the next page up.

## Refresh page or chapter

- The reader rail has a Refresh icon ("Refresh page or chapter") that opens `ReaderRefreshSheet` with "Refresh this page (page N)" and "Refresh chapter (Ch. X)". The footer error state also has "Retry chapter".
- Refreshing a page bumps its `revision`; `imageUrl()` adds `fresh=1&v=<revision>` to loopback http URLs. `SekaiServer.page` reads `fresh` and calls `Manga.image(target, true)` to bypass and replace the page cache. Coil memory keys use the same URL, so the bumped revision is a cache miss; the previous key is removed first.
- Refreshing a chapter calls `MangaApi.pages(chapterId, force = true)` (skips the remembered page list), replaces that chapter's pages in the strip with a new shared revision and reloads them. If the page list cannot be fetched but existing pages are listed, it bumps and retries those pages and shows "Could not get a new page list. Retrying the listed pages." Saved (file://) chapters just bump the memory key and re-decode from disk.

## Tall webtoon pages

- Coil 3 caps every decoded bitmap at 4096x4096 (`maxBitmapSize`) and scales both sides down to fit. Asura Scans serves a chapter as 900x16000 webp strips (Overgeared ch 353: 12 of 24 pages), so the cap decoded each strip 230 px wide and the screen stretched it back to full width: the pages looked pixelated on the phone reader. The source bytes are full size; only the decode downsampled.
- `ReaderPageImage` sets `maxBitmapSize(READER_PAGE_MAX_BITMAP)` = `Size(4096, 32_768)` on the reader's image request. Width keeps Coil's 4096 cap (the request already sizes it to the screen); height allows twice Asura's tallest strip. The website is not affected: the browser decodes the full image and `.reader-pages img` draws it at most 820 px wide.
- Verified against the live Worker: Overgeared ch 353 pages come from `cdn.asurascans.com/asura-images/chapters/...webp` at 900x16000, 900x2750 and 1532x1024; the Coil 3.6.3 artifact has `ImageRequest.Builder.maxBitmapSize` and `Size(Int, Int)`.
- Verified on the phone (52070e9f, release `app.hanime.shell` 2.0.21 rebuilt with the change on 2026-12-26): an Asura 900x16000 strip decodes as a 900x16000 hardware bitmap (61 MB graphic buffer in logcat) instead of the old 230x4096. The same caption crop at 1:1 is 8x sharper (Laplacian variance 110 -> 892). Scrolling from Ch. 1 page 0 through Ch. 3 page 21 loaded 17 tall strips with no crash, OOM or ANR; Graphics 277 MB, total PSS 473-512 MB, Java heap 62-84 MB.

## Checks

- New `MangaPageTest` (4 tests) covers cached page reuse, refresh bypass and replacement, failed refresh forgetting the old page, truncated/empty body rejection, and eviction of the oldest pages at the 24 MB cap.
- `:androidApp:testFullDebugUnitTest` passes all 50 tests. `:composeApp:testAndroidHostTest` manga tests pass; 7 unrelated tests fail (RatingsVisibilityTest, DownloadSubtitlesTest x2, WatchProgressIdentityTest, AndroidDownloadLifecycleTest because Robolectric wants Java 21, RootTabHostTest x2) and are pre-existing on this tree.
- Phone 52070e9f, debug `com.nuviodebug.com`: loopback `/manga/page` returned JPEG 200 (152,665 bytes) with `cache-control: no-store` both normal and `fresh=1&v=1`; the refresh sheet showed both options; refreshing page 1 and refreshing Ch. 83 closed the sheet and left Ch. 83 / 102 on screen with no crash.
- Not checked: a full 200-chapter session on the phone. Shipped in phone 2.0.13 (213), signed with the same key as 2.0.12; source is in commit f1926c5.
- Phone 52070e9f, release 2.0.21 (221) built 2026-12-26 with the `maxBitmapSize` change (universal APK sha256 fdba061d..., signed with the release key and installed in place): Asura "Pick Up a Grimoire, Become a Mage" Ch. 1-3 pages are sharp at full width; flinging across 17 tall 900x16000 pages kept the app alive (pid 12288) with no FATAL, OutOfMemory, ANR or lowmemorykiller kill of the app.

## Scroll anchoring when the strip changes

- LazyColumn keeps the first visible item in place by its key, but its key map only covers about a hundred items around that item (`NearestItemsExtraItemCount` 100 plus the 30-item sliding window). A webtoon chapter is longer than that: when the trim effect removed a chapter of 123-168 pages from the front of the strip, the anchor key was outside the map, the list kept its old index, and it showed the page that many items further down - a jump of one chapter straight to the last pages of the next one. Reproduced on 52070e9f with "The Apocalypse-Level Death Knight Returns" (`0m1q9`, chapters 99-101 of 123/137/134 pages: `100|130` -> `101|129`).
- The trim effect now records the page on screen and its scroll offset, removes the old chapters, then asks for the anchor's new index with `LazyListState.requestScrollToItem` (it sets the scroll position and clears the key anchor for the next measure). The list stays on the same page. In 2.0.20 a fling that crossed into the next chapter stopped there, because `requestScrollToItem` cancelled the scroll in progress. Now the trim first waits for the scroll to rest (`snapshotFlow { listState.isScrollInProgress }.first { !it }`), then recomputes the chapter on screen and only then drops old chapters and re-seats the list, so a fast fling crosses the seam; trimming happens when the reader stops. Verified on 2.0.20 (build 220): `100|130` -> `101|0` -> `101|13` -> `101|25`, and from chapter 99: `99|100` -> `100|4`, `100|118` -> `101|0`.
- Opening a chapter at a saved page (`startPage`) had the same kind of problem: a scroll request made in the frame the pages arrive is clamped against the list as it was (the footer item alone, index 0), and the next measure holds on to that clamped item, so "Continue Ch. 101" opened at page 0. The route effect now waits until `listState.layoutInfo.totalItemsCount` shows the list has measured the added pages (up to 1.5 s), then calls `requestScrollToItem`. Verified on 2.0.20 build 220: "Continue Ch. 101" opened at the saved page 26/134 and the position stayed 26/134.
- Fixed: Back from the reader lost the resume position (the title route had no `resume`, so it offered "Start Ch. 1"). `MangaRoute.Reader` now carries `resume: MangaPosition?`; the reader reports its position through `onPosition` (debounced save) and `backToTitle(current)` passes the known position at once and refreshes `MangaApi.positions()` behind it; `MangaTitleScreen` seeds `saved` from `resume`.
- Fixed: `AniList.syncProgress` wrote page 0 when it moved a position forward. The root cause was a tracker count landing on a chapter number not in the catalogue, which resolved "wanted" to the chapter already being read and rewrote it with page 0. `progressSyncTarget(remote, local, chapters)` in `MangaProgressSync.kt` now returns null unless the target chapter is strictly ahead of the local one; `syncProgress` matches the local row by id then title and writes only that chapter. Covered by `MangaProgressSyncTest` (8 tests).
- A chapter that is the newest one (nothing continues below) ends with a "You are up to date." card naming the chapter and saying new chapters arrive on the title page, beside the existing "Back to the title" button.
- A chapter that fails to load from MangaFire (an id without `:`) also looks for the title on the reader's other enabled sources: `MangaOtherSources.kt` (`normMangaTitle`, `mangaTitleScore`, `otherSourceMatches`, up to 4 matches) filters `MangaApi.search` results, and the error block offers "Read pages from another source:" buttons that open the match in the title route. Covered by `MangaOtherSourcesTest`.


## Timeline

- time: 2026-12-19T21:49:20
  kind: decision
  summary: "Created this page: The phone manga reader keeps a bounded strip and can refresh a page or chapter"
  source: session on 52070e9f
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-19T21:49:20
  kind: decision
  summary: "bounded reader strip, 24 MB server page cache, whole-page validation and refresh sheet"
  source: session on 52070e9f
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-19T21:49:20
  kind: decision
  summary: "bounded strip and server cache, whole-page validation, per-page retry, and a refresh sheet for one page or the chapter"
  source: "session on 52070e9f, debug build installed"
  affects: [manga-reader-bounded-window-and-refresh, manga-reader-panel-and-migration, manga-cdn-page-referer]

- time: 2026-12-20T01:15:40
  kind: decision
  summary: "Released the bounded reader and refresh in phone 2.0.13 (213)"
  source: "publish-apk.mjs, publish-github.mjs, v2.0.13"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-22T00:17:21
  kind: decision
  summary: Record the scroll anchoring fixes for the reader strip trim and saved-page open
  source: "phone 2.0.20 build 220 on 52070e9f, MangaScreen.kt"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-22T00:17:22
  kind: evidence
  summary: "Phone 52070e9f 2.0.20 build 220: trim no longer jumps (100|130 -> 101|0 -> 101|13 -> 101|25; was 101|129), 99 -> 100 -> 101 continuous, and Continue Ch. 101 opens at the saved page 26/134."
  source: "adb 52070e9f, /manga/pos.json, sekai-220-fling.mjs"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-22T00:49:17
  kind: note
  summary: "Released phone 2.0.20 (versionCode 220) and GitHub release v2.0.20 (app.hanime.shell-220.apk, sha256 6f7eef32..., 128200983 bytes); website polyfill rebuilt for build a41e8de0."
  source: "publish-apk.mjs, publish-github.mjs 2026-12-22"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-22T02:32:42
  kind: decision
  summary: "Reader fixes: back keeps resume, tracker sync only moves forward, trim waits for rest, up-to-date card, other sources on failure"
  source: "2026-12-22 follow-up items, commit pending"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-26T20:25:28
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "Coil 3.6.3 maxBitmapSize, Asura cdn 900x16000 pages, ReaderPageImage"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-26T21:17:27
  kind: decision
  summary: Rewrote compiled_truth to the new best understanding
  source: "phone 52070e9f app.hanime.shell 2.0.21 (221) built 2026-12-26, adb logcat GraphicBufferAllocator + dumpsys meminfo + screenshot compare"
  affects: [manga-reader-bounded-window-and-refresh]

- time: 2026-12-26T21:17:27
  kind: evidence
  summary: "Phone 52070e9f release 2.0.21 rebuilt with maxBitmapSize: Asura 900x16000 pages decode at 900x16000 (61 MB graphic buffer), caption crop 8x sharper; 17 tall strips across Ch. 1-3 loaded, no crash/OOM (PSS 473-512 MB, Graphics 277 MB)."
  source: "adb 52070e9f, logcat, meminfo, screenshots; APK sha256 fdba061d..."
  affects: [manga-reader-bounded-window-and-refresh]
