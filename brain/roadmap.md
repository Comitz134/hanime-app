---
slug: roadmap
title: Roadmap
role: milestones
updated: "2026-12-20T01:38:40"
---

# Roadmap

Provisional. The two grounded items are done; the rest are candidates, not commitments.

## Milestones

```mermaid
gantt
  title Roadmap (provisional)
  dateFormat YYYY-MM-DD
  section Grounded
  Record reads per chapter instead of inferring :done, a0, 2026-10-21, 1d
  Port the film backend to TMDB on the phone    :done, a1, 2026-10-21, 14d
  MangaFire signer self-check and auto-repair   :done, a2, 2026-12-20, 1d
  section Candidate
  Finish the shelf backfill in one pass         :b1, after a2, 14d
  Unify the release scripts behind one command  :b2, after b1, 14d
```

- **Done: record reads per chapter.** The title page and the read ink on the
  chapter list come from a stored set of chapter numbers, so a reader who jumps
  is counted by what they opened (see [[manga-read-record]]). The
  trackers keep their own meaning and are told the chapter number.
- **Done: port the phone film backend to TMDB.** `shell-mobile/.../Fmovies.java`
  reads TMDB and offers cinehd's six doors with Vidpro first, the same as Node,
  and its search response names the source `TMDB`. Only the retired `android/`
  app (frozen at 1.0.42) still scrapes f-movies.org.
- **Done: MangaFire signer self-check and auto-repair.**
  `server/scripts/mangafire-signer.mjs` signs a real listing request with the
  vendored signer, and when mangafire.to rotates its build key it fetches the
  new chunks, validates them, writes the three copies and rebuilds the old web
  bundle (see [[mangafire-api-v2-encrypted]]).
- **Candidates.** Measuring a long imported shelf in one pass instead of fifteen
  rows per visit, and unifying the two publish scripts so a phone release cannot
  be half-published again (see [[phone-release-is-two-publishes]]).
