---
id: website-account-profiles-sync
title: "The website signs in to the SEKAI account for profiles, library, history and the manga shelf"
category: decision
status: active
tags: [website, account, sync, profiles, manga]
created: "2026-12-18T20:16:21"
updated: "2026-12-18T20:16:21"
---

<!-- compiled_truth -->
The public website (`site/public/`) signs in to the same SEKAI account as the desktop window and the phone app: one Supabase project (`https://hijiurhppikjgammgdmg.supabase.co`, publishable key in `site/public/js/account.js`), row-level security per account, session in localStorage `sekai:web:account:v1`. Signing in pulls, merges and pushes through the apps' own RPCs per profile:

- **Profiles** (up to 4): `sync_pull_profiles` / `sync_push_profiles` (`p_client_max_profiles: 4`, authoritative push). Active profile id is `sekai:web:profile:v1`; the site's library key is `sekai:web:library:v1` for profile 1 and `sekai:web:library:v1:p<N>` for N>1. A profile switch reloads the store from that profile's key and runs a full sync.
- **Library** (`sync_pull_library`, `sync_push_library_items`, `sync_delete_library_items`): `ha:an:<anilist id>` type `series`, `ha:ft:<slug>` type `series`, `ha:fm:<slug>` type `movie`; `poster_shape: 'POSTER'`. Local-only titles are pushed; titles the account holds that disappeared elsewhere are dropped here.
- **Watch progress** (`sync_pull_watch_progress`, `sync_push_watch_progress`, `sync_delete_watch_progress`): keys follow the desktop's `WatchProgressIdentity.kt` rule — a film is its content id, an episode is `<content_id>_s<season>e<episode>`, video id `<content_id>:<season>:<episode>`. The site plays in embeds so it writes only the opening row (`position: 1000`, `duration: 0`, the phone's rule). A real position from the desktop (position > 1000 or duration > 0) is pulled and shown, marked `from: 'account'`, and never pushed back over. Titles only the account knows are resolved through AniList/TMDB before they appear in Continue Watching.
- **History** (`sync_*_history`, `sync_clear_history`): anime/tv/movie openings are pushed on playback and pulled into the History shelf. Settings' "Clear watch history" clears the local list and the account's history for the profile but keeps saved titles and Continue Watching.
- **Manga shelf**: MangaFire has no library/progress RPCs, so the site rides the profile settings blob for platform `mobile` (`sync_pull_profile_settings_blob` / `sync_push_profile_settings_blob`, three arguments only — see [[account-settings-push-is-three-args]]), field `features.manga_library` (JSON string of the phone's rows `{id,title,poster,chapter,number,page,at,read,mal,chapters}`), preserving every other blob field. Reading a chapter records manga progress and updates the saved shelf row; Home and Library show a Continue Reading shelf whose cards link to `/manga/<id>?read=<chapterId>` and auto-open the reader. Manga openings stay out of account history (the phone owns those rows). See [[account-carries-manga-shelf-and-mal]].
- **Not synced, by design**: watched episode marks, recent searches, MAL link/sync (the site origin is not a registered MAL redirect URI), reader page position.

The merge rules are pure functions in `site/public/js/account-model.js` (`reconcileLibrary`, `mergeProgress`, `reconcileHistory`); `account.js` owns the session, profiles and plain error text; `account-sync.js` serialises syncs and pushes each local change (save, playback, manga read, clears) as it happens. Records the account owns carry `from: 'account'` so a pull owns them and they are not pushed back.

Verified on the preview 2026-12-18 with headless Edge against probe account A and a throwaway profile (removed afterwards; 51/51 checks): sign-in with a plain error for a wrong password, profile creation through the sidebar picker, pull of a seeded film + anime progress + history, push of a saved anime, playback opening (1000 ms / 0) and its history row, desktop real position left untouched, manga save + two chapters read producing the phone-shape `manga_library` in the `mobile` blob, Continue Reading and History shelves, `?read=` auto-open, profile isolation, sign-out/sign-in keeping local data, Clear watch history clearing account history while keeping saved/progress, zero page or console errors.


## Timeline

- time: 2026-12-18T20:16:21
  kind: decision
  summary: "Created this page: The website signs in to the SEKAI account for profiles, library, history and the manga shelf"
  source: "site/public/js/account.js, account-model.js, account-sync.js, store.js, site/README.md"
  affects: [website-account-profiles-sync]

- time: 2026-12-18T20:16:21
  kind: decision
  summary: "Website account, profiles, library/progress/history sync and the manga shelf blob"
  source: "site/public/js/account*.js, site/README.md; preview verification 2026-12-18"
  affects: [website-account-profiles-sync]

- time: 2026-12-18T20:16:21
  kind: evidence
  summary: "Preview verified with headless Edge against probe account A and a throwaway profile (removed after): 51/51 checks covering sign-in, profiles, pull/push, manga shelf blob, Continue Reading, History, profile isolation, sign-out/in and Clear watch history"
  source: "webtest.mjs run 2026-12-18, preview deploy requestId e1a7b5c4-6d8f-4e9a-9b2c-3d4e5f607182"
  affects: [website-account-profiles-sync, website-on-cloudflare-worker]
