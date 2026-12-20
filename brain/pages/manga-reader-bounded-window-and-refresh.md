---
id: manga-reader-bounded-window-and-refresh
title: The phone manga reader keeps a bounded strip and can refresh a page or chapter
category: decision
status: active
tags: [manga, reader, memory, refresh, offline]
created: "2026-12-19T21:49:20"
updated: "2026-12-20T01:15:40"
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

## Checks

- New `MangaPageTest` (4 tests) covers cached page reuse, refresh bypass and replacement, failed refresh forgetting the old page, truncated/empty body rejection, and eviction of the oldest pages at the 24 MB cap.
- `:androidApp:testFullDebugUnitTest` passes all 50 tests. `:composeApp:testAndroidHostTest` manga tests pass; 7 unrelated tests fail (RatingsVisibilityTest, DownloadSubtitlesTest x2, WatchProgressIdentityTest, AndroidDownloadLifecycleTest because Robolectric wants Java 21, RootTabHostTest x2) and are pre-existing on this tree.
- Phone 52070e9f, debug `com.nuviodebug.com`: loopback `/manga/page` returned JPEG 200 (152,665 bytes) with `cache-control: no-store` both normal and `fresh=1&v=1`; the refresh sheet showed both options; refreshing page 1 and refreshing Ch. 83 closed the sheet and left Ch. 83 / 102 on screen with no crash.
- Not checked: a full 200-chapter session on the phone. Shipped in phone 2.0.13 (213), signed with the same key as 2.0.12; source is in commit f1926c5.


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
