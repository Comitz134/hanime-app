# SEKAI website

The public SEKAI website. The home page at `/` follows the nuvio.tv layout for
the phone app, the desktop app and the website (fixed pill header, centred
headline, device stage, screen picker, feature bands, sources, GitHub releases,
closing download band, legal footer). The web app behind it at `/home` keeps
the desktop SEKAI look (dark theme, hover-expanding icon rail, hero carousel,
poster shelves, desktop title pages, stream picker, theme cards). It is its own
small front end in `site/public/`, separate from the desktop app and the phone
app.

Hosted on Vercel (project `sekai-web`, root directory `site`, linked to
`Comitz134/hanime-app`). Vercel serves the files in `site/public/` as static
files and runs `site/api/[...path].js` as a Node Function for `/api/*`; the
function converts Node requests to the Web-standard `Request`/`Response`
interface and hands them to `site/worker.js`, which holds the routes. Every
other path is rewritten to `/index.html` for the SPA router.

- Production (live): https://sekai-web.vercel.app
- Project id: `prj_exKPD4c8II0yqFArfHtdXFDyHSqI` (Vercel team `rafaelestevesnunes-4707`)

## Files

| file | what it is |
| --- | --- |
| `worker.js` | zero-dependency API routes (Web-standard fetch): `/api/anime/*` (LunarX episodes/player), `/api/fmovies/*` (TMDB + cinehd doors), `/api/manga/page` (MangaFire image proxy), `/api/manga/proxy` (browser manga extension fetch proxy), `/api/manga/file` (repository index/bundle fetch), `/api/manga/img` (source image proxy with Referer), `/api/mal/token` and `/api/mal/v2/*`; stubs for routes the site does not have; the adapter supplies a 404 stub for `env.ASSETS` |
| `api/[...path].js` | Vercel Node Function for `/api/*`: converts Node `(req, res)` to `Request`/`Response` and calls `worker.js`; `env` comes from `process.env` (for example `TMDB_API_KEY`, `MAL_CLIENT_SECRET`) |
| `vercel.json` | Vercel config: static output from `public`, the function in `api/`, rewrite `/api/:path*` to the function (a plain Node `[...path].js` file matches one segment only), SPA rewrite to `/index.html`, function `maxDuration` 60 s |
| `package.json` | `"type": "module"` so Node and Vercel load `worker.js` and the function as ES modules; no dependencies |
| `public/index.html` | site shell: icon rail, `#side-account` profile chip, `#view`, modal and toast roots, theme boot script, manifest and icon links; adds `is-landing` on `/` before first paint |
| `public/sw.js` | service worker: keeps the page files in the `sekai-shell-v1` cache and answers from it when the network is slow or gone (API calls are never cached) |
| `public/manifest.webmanifest`, `public/icons/` | web app manifest and icons (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`) so the site can be installed on a phone or desktop |
| `public/style.css` | desktop look: tokens, 12 `[data-theme]` palettes, hero, shelves, detail pages, modals/player, account card and profile chips, chapter read marks, mobile bottom bar (≤760px) |
| `public/landing.css` | nuvio.tv-style home page: `#07080B` stage, fixed pill header, hero, device mockups, tabs, feature bands, service row, release list, legal footer; hides the app rail under `body.is-landing` |
| `public/assets/screens/` | `web-home.jpg`, `web-mobile.jpg`, `web-shelf.jpg`, `web-reader.jpg` — screenshots of the web app and its manga reader used on the home page |
| `public/fonts/` | JetBrains Sans (regular, semibold, bold) |
| `public/js/app.js` | History API router: `/` (landing), `/home` (web app home), `/search`, `/library`, `/settings`, `/anime/:id`, `/movies/:type/:slug`, `/manga/:hid`; sidebar account chip and profile picker modal |
| `public/js/landing.js` | home page view: device tabs (Phone / Desktop / Web), mobile menu, live GitHub release list, desktop release link, deep link to `#get` |
| `public/js/store.js` | localStorage per profile: library (`sekai:web:library:v1`, profile N>1 at `…:v1:pN`), history, manga reading progress, settings, searches; merge helpers for account sync |
| `public/js/account.js` | SEKAI account session (Supabase auth, same project and publishable key as the apps), profiles, plain error text |
| `public/js/account-model.js` | pure translation between site records and the account's rows (library, watch progress, history) and the merge rules |
| `public/js/account-sync.js` | pull/merge/push on sign-in, profile switch and every change; manga shelf in the profile settings blob |
| `public/js/api.js` | AniList queries (browser), site API calls for LunarX/fmovies, re-exports MangaFire v2 |
| `public/js/ui.js`, `player.js` | cards, shelves (with drag/arrow controls), skeletons, toasts, modals, stream picker, full-screen embed player, reader |
| `public/js/home.js`, `search.js`, `library.js`, `settings.js`, `anime.js`, `movies.js`, `manga.js` | page views |
| `public/js/manga-api.js`, `mangafire-polyfill.js`, `mangafire-signer-update.js` | MangaFire v2 client with the vendored signer; the browser keeps that signer current by itself: it reads the build manifest on `s.mfcdn.nl`, builds the live chunks into a new signer when the chunk changed or a call fails with a refusal a newer signer can mend, checks it against the API and keeps it in localStorage (`sekai.mf.signer.v1`). `server/scripts/mangafire-signer.mjs` is the repo-side twin for the bundled copies |
| `public/js/manga-sources.js`, `cheerio.js` | Keiyoushi web-port sources: repository index, browser extension host, cookie jar, default-source preference, search/popular/title/chapter/page calls, cross-source lookup for MangaFire titles; `cheerio.js` is a vendored cheerio 1.0.0 browser bundle (MIT) for the extension host |

## Look

Derived from the NuvioDesktop source at commit `bc4566a5c474f5f90c6dc40062723f37f823c59e`:
the default White palette (bg `#0D0D0D`, surface `#1A1A1A`, card `#222222`,
accent `#F5F5F5`, on-accent `#111111`, text `#F5F7F8`, muted `#969CA3`,
border `#252A2A`) and the other 11 palettes from `ThemeColors.kt` (gold, jade,
rose_gold, arctic_blue, graphite, crimson, ocean, violet, emerald, amber, rose).
Settings stores the picked theme; an inline script applies it before first paint.

The public home page at `/` follows https://nuvio.tv: fixed pill header with
logo, nav, GitHub icon and Log in / Open app; "Anime, manga and more, on every
screen." hero with a desktop browser mockup and an overlapping phone mockup;
platform strip; "Pick your screen." tabs (Phone → Android APK on GitHub
Releases, Desktop → Windows release from GitHub Releases, Web → `/home` and
`/settings`); "What it is like to use." feature rows (profile picker mock,
synced shelf crop, browser window); catalogues and services; "Made in the open."
with live GitHub release rows (the latest desktop release is kept in the list);
closing download band and legal footer. The header and app links stay inside
the SPA (sidebar and code split are hidden by `body.is-landing`). The home page
is always dark, independent of the app theme.

App pages under `/home`: Home (hero carousel, Continue Watching, Continue
Reading, Trending / Popular / Top Rated Anime, Movies, TV Series, Manga),
Search (recent searches, Discover chips with sort, grouped result shelves,
Load more), Library (Continue Watching, Continue Reading, History, Recently
watched, Saved grid with kind filter), Settings (Account and profiles, themes,
clear search history, clear watch history, clear library, About), and title
pages for anime, movies, TV series and manga.

## Account, profiles and sync

Signed out, everything stays in this browser. Signed in (Settings → Account),
the site uses the same SEKAI account as the desktop app and the phone app:

- **Sign in / create account** with email and password against the shared
  Supabase project (public URL and publishable key only; row-level security
  scopes every row to the account). The session is kept in localStorage
  (`sekai:web:account:v1`) and renewed before it expires.
- **Profiles**: up to 4 per account, the same list the apps show
  (`sync_pull_profiles` / `sync_push_profiles`, authoritative). Creating or
  picking a profile in the sidebar chip or Settings switches the local library
  key: profile 1 keeps `sekai:web:library:v1`, profile N>1 uses
  `sekai:web:library:v1:pN`.
- **Synced per profile**, using the apps' own RPCs:
  - saved titles (`sync_*_library`): anime `ha:an:<id>` (series),
    TV `ha:ft:<slug>` (series), films `ha:fm:<slug>` (movie);
  - watching (`sync_*_watch_progress`): a film is keyed by its id, an episode
    by `<content_id>_s<season>e<episode>`. An embed player cannot report a
    second, so the site writes the opening (`position: 1000`, `duration: 0`) —
    the same row the phone writes. A real position from the desktop is pulled
    and shown, and is never written over by the site's opening;
  - history (`sync_*_history`, `sync_clear_history`): titles opened on the site
    are pushed; openings from other clients appear in the History shelf;
  - manga shelf: the account's profile settings blob for platform `mobile`
    (`sync_pull_profile_settings_blob` / `sync_push_profile_settings_blob`,
    three arguments — the project rejects the four-argument form with
    PGRST202), field `features.manga_library`, a JSON string of
    `{id,title,poster,chapter,number,page,at,read,mal,chapters}` rows — the
    same field the phone reads and writes. Other blob fields are preserved.
- **Not synced, by design**: watched episode marks and recent searches (the
  phone and the site keep watched marks local too; MyAnimeList is the
  account's watched list), MAL UI (the site origin is not a registered MAL
  redirect URI), and manga history openings (the phone owns those rows). The
  reader's last page stays on this device; the shelf and last chapter opened
  sync.
- A title opened on another client appears on Home / Library once its
  catalogue details resolve (AniList for anime, TMDB for films and series).

## What works on the website

- Home shelves, search and title pages for anime (AniList), movies and TV
  (TMDB through the site API) and manga (MangaFire v2 signed in the browser plus
  the enabled Keiyoushi web sources).
- Anime playback: episode list from the site API, stream picker, embed player,
  Continue Watching / resume, watched marks (local).
- Movies and TV: details, seasons and episodes, stream picker showing the
  seven cinehd doors (Orion, Max, Vidpro, V2, Premium, 4K, Vidfast); films play
  in the embed doors directly from the visitor's browser.
- Manga: MangaFire catalogue, title page, chapter list, save, last-read
  chapter, Continue Reading (with `?read=<chapterId>` auto-opening the reader),
  History. Manga pages load from enabled Keiyoushi (web port) sources: a
  chapter opens in the reader, fetches each page with the source's own headers
  through the site API, and shows the image. MangaFire chapters open in MangaFire's
  own reader embedded in the reader window (see below), with an **Other
  sources** panel that lists matches on the enabled sources. MangaDex and
  MangaPill start on. A title page has a chapter finder (number or name) for
  long series, and **Start reading** opens the first chapter in the reader when
  there is no last-read chapter yet. Chapters already opened show a read check
  and **Mark earlier chapters read** (one tap, in reading order) fills in the
  chapters before the last-read one; **Settings → Clear manga read marks**
  clears those local marks. The Library gathers saved titles that got new
  chapters or episodes in **New chapters** / **New episodes** shelves.
- Our own manga reader (extension sources, and a local MangaFire proxy): the
  bar has **previous chapter** and **next chapter** buttons; the layout row
  switches between **Strip**, **Single** and **Double** pages. Single and Double
  flip with the arrow keys (left arrow goes forward in right-to-left, the
  default; the direction button switches it), while Strip scrolls with the
  arrow keys, Space and Page Up/Down. **Wide** makes the strip wider on large
  windows. The page you stop on is saved on this device and reopening the
  chapter jumps back to it. An end-of-chapter card holds **Next chapter** and
  **Back to chapters**, and a page that fails shows a retry button. Next and
  Previous skip a chapter number listed twice (two scanlations). The embedded
  MangaFire reader keeps the same previous/next chapter buttons.
- Installable and offline shell: `/manifest.webmanifest`, icons and `sw.js`
  register a service worker that keeps the page files (HTML, CSS, JS, fonts,
  icons, screenshots) in the `sekai-shell-v1` cache and serves them when the
  network is gone. The landing page's Web tab shows **Install web app** when the
  browser offers the install prompt. API calls and other origins are never
  cached.
- Shelf and episode rows can be dragged sideways with the mouse (a drag never
  opens the card it started on); on desktop a hover arrow scrolls a row one
  page at a time, shown only for the side that has more cards. This works on
  Home, Search, Library and the episode rows on title pages.
- Manga sources: Settings → Manga sources lists the seeded **Keiyoushi (web
  port)** repository (Tsuyoushi, `https://kirielios.github.io/tsuyoushi/index.json`,
  `mangareader-kei/1` format) with 600+ browser-runnable Keiyoushi extensions.
  **Choose sources** filters and switches them on or off; MangaDex and
  MangaPill are on by default. **Add repository** accepts another
  `mangareader-kei/1` `index.json`;
  an official Keiyoushi `.pb`/Android index is rejected with a note that a
  browser cannot run APK/JAR extensions. Enabled sources stay in this browser
  (`sekai:web:manga-sources:v1`).
- First-run setup: the first visit after the default-source update opens a
  one-time popup (`public/js/manga-onboarding.js`, opened by `app.js` boot on
  any route). Step 1 has a search bar for the Keiyoushi web-port sources and
  turns sources on or off; step 2 lists the enabled sources plus MangaFire to
  pick the default. Finish saves `sekai:web:manga-default:v1`; the popup is
  marked seen in `sekai:web:manga-onboarding:v1` as soon as it opens, so it
  shows once per browser. **Not now**, Escape, a backdrop click or Finish close
  it.
- Account, profiles and sync as described above.

## What the website cannot do

- **Mangafire pages fetched by the site API.** Their image CDN answers only
  requests with `Referer: https://mangafire.to/`, which a browser cannot put on
  an `<img>`. The API sets that header, but mfcdn still answers 403 to Vercel
  Function requests (measured 2026-12-29: the same URL answers 200 with the
  Referer from a local Node one-liner and 403 from `https://sekai-web.vercel.app/api/manga/page`).
  **The way around:** when `/api/manga/page` does not serve the first page
  (the API answers 502), the reader opens the same chapter in MangaFire's own
  reader inside our reader window: a sandboxed `<iframe>` to
  `https://mangafire.to/title/<hid>/chapter/<id>`, which loads its pages with
  its own Referer. The bar keeps our title, chapter, close button and an
  **Other sources** button that lists the title on the enabled Keiyoushi web
  sources where pages can load in our own reader. A local server that proxies
  the pages still gets the direct page list. MangaFire covers, search, filters,
  title pages and chapter lists still work.
- **Keiyoushi's own Android repository.** Its `index.pb`/`index.min.json` lists
  APK/JAR extensions that need Android's source-api; a website cannot run them.
  The site seeds the Tsuyoushi web port of Keiyoushi instead (Apache-2.0 bundles,
  fetched from `kirielios.github.io` and run in the visitor's browser).
- **Some sources block datacenter addresses.** An enabled extension may reach
  a site that answers 403 to Function requests (for example Cloudflare-protected
  scan sites, and MangaDex cover images behind its edge challenge). Search or
  pages for that source then show a note; other enabled sources still work.
  MangaDex, MangaPill and Asura Scans pages were read through the Vercel
  Function on 2026-12-29 (the server canary against `https://sekai-web.vercel.app`).
- **MyAnimeList link/sync**: no MAL UI on the site; the site API's `/api/mal/*`
  routes remain as API parity.
- **Films in-app resolver** (the server's Chrome/CDP walk) is not on the
  website; films play in the embed doors instead.

## Manga sources (Keiyoushi web port)

Keiyoushi extensions are Android apps, so the website cannot load their APKs.
The seeded repository is the **Keiyoushi web port (Tsuyoushi)**: its
`index.json` (`format: "mangareader-kei/1"`) lists Keiyoushi extensions compiled
to browser JavaScript bundles. `manga-sources.js` fetches the bundle
(`/api/manga/file`), evaluates `__tsuyoushi.create(host, meta)` in the browser
with cheerio as `host.load`, and gives the extension a `host.fetch` that posts
`{url, method, headers, body}` to `/api/manga/proxy`. The site API makes the
upstream request (so no CORS is needed) and returns status, final URL, headers,
Set-Cookie values and a base64 body; the browser keeps cookies per source.
Reader pages call the extension's `getImage` (headers, tokens and any image
composition included) and display the returned bytes as object URLs. Covers go
through `/api/manga/img?u=…&ref=…`, which sets the source site's Referer.

The API routes are same-origin for `/api/manga/proxy`, accept only
http/https URLs outside private hosts, strip hop-by-hop and CDN headers, and
cap request/response bodies (16 MB proxy, 24 MB files). `/api/manga/file` and
`/api/manga/img` are GET-only. The official Keiyoushi repository URL is
rejected on purpose when added as a browser repository, with a hint to use the
seeded web port.

All enabled sources are queried for a search (one shelf per source, like the
phone app), popular shelves appear under Search → Manga, and the title page,
reader, save button, Continue Reading and History work with the source-aware
`ext.<source>.<manga>` ids. MangaDex (`kei:all.mangadex:en`) and MangaPill
(`kei:en.mangapill:en`) start enabled so a first visit can read pages right
away; MangaPill was verified end to end in headless Edge on the preview deploy
(Berserk title, 24-page chapter, page images loaded as object URLs at
1200×1694). MangaDex pages were verified through the deployed site (20-page
chapter, 1 MB JPEG first page); its cover images sit behind MangaDex's edge
challenge, so cards fall back to the title placeholder.

## Deploy

No build step: edit `site/public/` or `site/worker.js` directly, commit and
push to `main`; Vercel builds the `site` root directory of the GitHub repo and
publishes the deployment to `https://sekai-web.vercel.app`. A deployment with
changes on another branch or commit can also be made through the Vercel tools
(`gitSource` `github` repo id `1407758289`, ref `main`).

Environment variables (Vercel project settings, optional): `TMDB_API_KEY`
(falls back to the public key in `worker.js`), `MAL_CLIENT_SECRET` (only needed
for a confidential MyAnimeList app).

Host moved from Freebuff Sites to Vercel on 2026-12-29 (`dpl_AZpaej654CR1hDYgJNdXZC9NtVSu`,
commit `ee1a7f1`, aliased to `https://sekai-web.vercel.app`). Git pushes to `main`
deploy the `site` directory automatically. The old Sites deployment
(`a7c41f6e-2b8d-4e9a-9c53-6d1f0b2e7a44`) is unpublished.

Checks on 2026-12-29 against production:

- Headless Edge (8/8): landing renders with `sekai-web.vercel.app` mockup URLs
  and no horizontal overflow, `/home` renders shelves, `/manga/ro8ro` lists 120
  chapters, a chapter opens in the embedded MangaFire reader (the page proxy
  probe answers 502 from Vercel), `/search` renders, no page exceptions or
  console errors.
- `server/scripts/canary.mjs` with `SEKAI_SITE_ORIGIN=https://sekai-web.vercel.app`:
  endpoints, lunarx, embeds, flixcloud, vixsrc, mangadex (20 pages, 1 MB JPEG),
  mangapill (Berserk, 24 pages, 260 KB JPEG), asura-title (Overgeared, 354
  chapters) and asura-read (24 pages, WebP) pass. The mangafire signer check
  fails with upstream `key_retired` (the vendored signer is old; the browser's
  own signer update handles it), not from the host.
- `curl`: `/`, `/home`, `/manga/ro8ro`, `/sw.js`, `/manifest.webmanifest`, icons,
  screenshots, fonts and `/api/health` answer 200; nested API routes work
  through the `/api/:path*` rewrite; `/api/fmovies/search`, `/api/anime/1/episodes`,
  `/api/manga/file` and `/api/manga/proxy` (GET 405, other origin 403, private
  host 400, public host 200) match the old behavior.

The old web client and the retired phone clients are gone; `site/` is the only
browser client in this repository.
