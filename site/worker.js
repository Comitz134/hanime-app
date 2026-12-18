// worker.js — the public website's backend.
//
// The web client (server/public/index.html) already is this project's app in
// a browser: anime, manga, movies & series, the device library, the account
// and MyAnimeList. It normally talks to the Node server on the same origin,
// and the Node server cannot be deployed to Sites (no Node, no containers, no
// browsers). This file answers, on a Cloudflare Worker, the routes that client
// actually calls and nothing else:
//
//   /api/anime/*        LunarX episode lists and embed players (the catalog
//                       itself is read straight from AniList by the page:
//                       AniList blocks Cloudflare Worker addresses, so the
//                       /search, /:id and /:id/seasons handlers here stay as
//                       an unused fallback and answer 502 while that lasts)
//   /api/fmovies/*      TMDB catalog + the six cinehd doors
//   /api/manga/page     the mangafire image proxy (reader pages need a mangafire
//                       Referer, and their CDN 403s Cloudflare Worker subrequests;
//                       the client offers mangafire.to when it fails)
//   /api/mal/token      the MyAnimeList PKCE exchange
//   /api/mal/v2/*       the MyAnimeList API pipe
//
// Everything else is static: the Worker hands non-/api requests to the assets
// binding (env.ASSETS), which serves server/public. The routes the web client
// no longer reaches — the 18+ area, the hanime account playlists, the crawl,
// the browser-based in-app film resolver — answer empty or `unavailable`
// instead of pretending to work; see the stub block near the bottom.
//
// Same shapes as the Node server by construction: the handlers below are
// ports of server/src/anime.mjs and server/src/fmovies.mjs, and the web client
// cannot tell which backend answered. No npm dependencies.

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let ENV = {};

// ------------------------------------------------------------------ helpers

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      ...extra,
    },
  });
}

function text(body, status = 200, type = 'text/plain; charset=utf-8') {
  return new Response(body, {
    status,
    headers: { 'content-type': type, 'access-control-allow-origin': '*' },
  });
}

/**
 * memo(key, ttlMs, produce) — the first caller pays for the fetch, everyone
 * inside the TTL shares the promise. A rejection is evicted at once: one
 * upstream blip costs a retry, not the whole TTL of a cached failure.
 */
const cache = new Map();
function memo(key, ttlMs, produce) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = (async () => {
    try {
      return await produce();
    } catch (e) {
      cache.delete(key);
      throw e;
    }
  })();
  if (cache.size > 500) {
    for (const [k, v] of cache) if (v.expires <= Date.now()) cache.delete(k);
    if (cache.size > 500) cache.clear();
  }
  cache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

// ------------------------------------------------------------------ anime
//
// Two upstreams, one route family:
//   AniList (graphql.anilist.co)  catalog, details, recommendations, seasons
//   LunarX  (api.lunarx.to)       episode lists and embed players; it answers
//                                 requests with no Origin, and refuses
//                                 https://lunarx.to itself (measured
//                                 2026-12-18: 400 "Origin is not allowed"),
//                                 so the Origin header is left off

const ANILIST = 'https://graphql.anilist.co';
const LUNARX = 'https://api.lunarx.to';
const LUNARX_HEADERS = {
  Referer: 'https://lunarx.to/',
  'User-Agent': BROWSER_UA,
  Accept: 'application/json',
};
const TIMEOUT_MS = 12_000;
const A_TTL = {
  search: 15 * 60_000,
  details: 6 * 3600_000,
  episodes: 6 * 3600_000,
  player: 30 * 60_000,
};

async function jget(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    const err = new Error(`upstream ${res.status} for ${new URL(url).pathname}`);
    err.status = 502;
    throw err;
  }
  return res.json();
}

async function anilist(query, variables) {
  const res = await fetch(ANILIST, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || body?.errors) {
    const msg = body?.errors?.[0]?.message ?? `status ${res.status}`;
    const err = new Error(`anilist: ${msg}`);
    err.status = 502;
    throw err;
  }
  return body.data;
}

const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror',
  'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi',
  'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
const FORMATS = ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'];
const STATUSES = ['FINISHED', 'RELEASED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'];

function pick(value, allowed) {
  const raw = (value ?? '').trim();
  return allowed.find((a) => a.toLowerCase() === raw.toLowerCase()) ?? '';
}

function catalogQuery({ q, page, genre, format, status }) {
  const decls = ['$page: Int'];
  const args = ['type: ANIME'];
  const variables = { page };
  if (q) { decls.push('$search: String'); args.push('search: $search'); variables.search = q; }
  if (genre) { decls.push('$genre: String'); args.push('genre: $genre'); variables.genre = genre; }
  if (format) { decls.push('$format: MediaFormat'); args.push('format: $format'); variables.format = format; }
  if (status) { decls.push('$status: MediaStatus'); args.push('status: $status'); variables.status = status; }
  args.push(`sort: [${q ? 'SEARCH_MATCH' : 'TRENDING_DESC'}, POPULARITY_DESC]`);

  const query = `
  query (${decls.join(', ')}) {
    Page(page: $page, perPage: 24) {
      pageInfo { currentPage hasNextPage }
      media(${args.join(', ')}) {
        id title { romaji } episodes averageScore startDate { year }
        format status coverImage { large } bannerImage genres
      }
    }
  }`;
  return { query, variables };
}

const DETAILS_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id idMal title { romaji } description(asHtml: false) episodes averageScore
      startDate { year } format status genres
      coverImage { large } bannerImage
      recommendations(perPage: 10, sort: [RATING_DESC]) {
        nodes { mediaRecommendation { id title { romaji } coverImage { large }
                        averageScore episodes startDate { year } } }
      }
    }
  }`;

const DETAILS_BY_MAL_QUERY = `
  query ($idMal: Int) {
    Media(idMal: $idMal, type: ANIME) {
      id idMal title { romaji } description(asHtml: false) episodes averageScore
      startDate { year } format status genres
      coverImage { large } bannerImage
      recommendations(perPage: 10, sort: [RATING_DESC]) {
        nodes { mediaRecommendation { id title { romaji } coverImage { large }
                        averageScore episodes startDate { year } } }
      }
    }
  }`;

const SEASON_REL = { SEQUEL: 'sequel', PREQUEL: 'prequel' };

const SEASONS_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id title { romaji } episodes startDate { year } format coverImage { large }
      relations { edges { relationType node {
        id type title { romaji } episodes startDate { year } format coverImage { large }
      } } }
    }
  }`;

const MAX_SEASON_FETCHES = 10;

function shapeCard(m) {
  return {
    id: m.id,
    title: m.title?.romaji ?? 'Unknown',
    year: m.startDate?.year ?? null,
    eps: m.episodes ?? null,
    score: m.averageScore ?? null,
    format: m.format ?? null,
    status: m.status ?? null,
    cover: m.coverImage?.large ?? null,
    banner: m.bannerImage ?? null,
    genres: m.genres ?? [],
  };
}

function shapeAnimeDetails(m) {
  return {
    ...shapeCard(m),
    malId: m.idMal ?? null,
    description: (m.description ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
    recommendations: (m.recommendations?.nodes ?? [])
      .map((n) => n.mediaRecommendation)
      .filter((r) => r && r.id !== m.id)
      .map(shapeCard),
  };
}

function shapeEpisode(e) {
  return {
    number: e.number,
    title: e.title ?? '',
    description: e.description ?? '',
    img: e.img ?? null,
    airDate: e.airDate ?? null,
    length: e.length ?? e.runtime ?? null,
    hasSub: !!e.hasSub,
    hasDub: !!e.hasDub,
  };
}

async function handleAnimeSearch(url) {
  const q = (url.searchParams.get('q') ?? '').trim();
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) | 0);
  const genre = pick(url.searchParams.get('genre'), GENRES);
  const format = pick(url.searchParams.get('format'), FORMATS);
  const status = pick(url.searchParams.get('status'), STATUSES);

  const { query, variables } = catalogQuery({ q, page, genre, format, status });
  const data = await memo(`s:${q}:${page}:${genre}:${format}:${status}`, A_TTL.search,
    () => anilist(query, variables));

  const p = data.Page;
  return json({
    q,
    page: p.pageInfo.currentPage,
    hasNext: !!p.pageInfo.hasNextPage,
    items: (p.media ?? []).map(shapeCard),
  });
}

async function handleAnimeDetails(id) {
  const data = await memo(`d:${id}`, A_TTL.details, () => anilist(DETAILS_QUERY, { id: Number(id) }));
  if (!data.Media) return json({ error: 'not_found', id }, 404);
  return json({ details: shapeAnimeDetails(data.Media) });
}

async function handleAnimeByMal(malId) {
  const id = Number(malId);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'not_found', malId }, 404);
  const data = await memo(`m:${id}`, A_TTL.details, () => anilist(DETAILS_BY_MAL_QUERY, { idMal: id }));
  if (!data.Media) return json({ error: 'not_found', malId: id }, 404);
  return json({ details: shapeAnimeDetails(data.Media) });
}

async function seasonChain(startId) {
  const nodes = new Map();
  const links = new Map();
  let fetches = 0;
  let failed = false;

  const load = async (id) => {
    if (fetches >= MAX_SEASON_FETCHES) return null;
    try {
      const data = await memo(`s:${id}`, A_TTL.details, () => anilist(SEASONS_QUERY, { id }));
      const m = data?.Media;
      if (!m?.id) return null;
      fetches += 1;
      nodes.set(Number(m.id), m);
      const link = { prequel: null, sequel: null };
      for (const edge of m.relations?.edges ?? []) {
        const kind = SEASON_REL[edge.relationType];
        const node = edge.node;
        if (!kind || !node?.id || node.type !== 'ANIME') continue;
        link[kind] = Number(node.id);
      }
      links.set(Number(m.id), link);
      return m;
    } catch (e) {
      cache.delete(`s:${id}`);
      failed = true;
      if (!nodes.size) throw e;
      return null;
    }
  };

  const first = await load(Number(startId));
  if (!first) return { data: [], partial: failed };

  let head = Number(first.id);
  for (;;) {
    const prev = links.get(head)?.prequel;
    if (!prev || nodes.has(prev)) break;
    const m = await load(prev);
    if (!m) break;
    head = Number(m.id);
  }

  const order = [head];
  let cursor = head;
  for (;;) {
    const next = links.get(cursor)?.sequel;
    if (!next || order.includes(next)) break;
    const m = nodes.has(next) ? nodes.get(next) : await load(next);
    if (!m) break;
    order.push(Number(m.id));
    cursor = Number(m.id);
  }

  return {
    partial: failed,
    data: order.map((id) => ({
      ...shapeCard(nodes.get(id)),
      current: id === Number(startId),
    })),
  };
}

async function handleAnimeSeasons(id) {
  const key = `chain:${id}`;
  let out;
  try {
    out = await memo(key, A_TTL.details, () => seasonChain(Number(id)));
  } catch (e) {
    cache.delete(key);
    throw e;
  }
  if (out?.partial) cache.delete(key);
  return json({ id: Number(id), data: out?.data ?? [] });
}

async function handleAnimeEpisodes(id) {
  const data = await memo(`e:${id}`, A_TTL.episodes, async () => {
    const body = await jget(`${LUNARX}/api/animes/v2/episodes?id=${encodeURIComponent(id)}`, LUNARX_HEADERS);
    return (body?.data ?? []).map(shapeEpisode);
  });
  return json({ id, data });
}

function playerSources(id, ep = 1) {
  const n = Math.max(1, Number(ep) | 0);
  return memo(`p:${id}:${n}`, A_TTL.player, async () => {
    const body = await jget(
      `${LUNARX}/api/3rdprovider?anilist=${encodeURIComponent(id)}&episode=${n}`,
      LUNARX_HEADERS,
    );
    return (body?.data ?? [])
      .filter((row) => row.player_url)
      .map((row) => ({ label: row.server ?? 'auto', url: row.player_url }));
  });
}

async function handleAnimePlayer(id, ep) {
  const n = Math.max(1, Number(ep) | 0);
  const list = await playerSources(id, n);
  if (!list.length) return json({ error: 'no_player', id, ep: n }, 404);
  return json({ id, ep: n, sources: list });
}

async function handleAnime(url, pathname) {
  if (/^\/api\/anime\/search$/.test(pathname)) return handleAnimeSearch(url);

  const byMal = /^\/api\/anime\/by-mal\/(\d+)$/.exec(pathname);
  if (byMal) return handleAnimeByMal(byMal[1]);

  // Subtitles are served through the embed itself; the web client never asks
  // for this route, and relay links do not exist on the Worker. An empty list
  // is the honest answer, matching the "an episode with no subtitles" shape.
  const subs = /^\/api\/anime\/(\d+)\/subtitles$/.exec(pathname);
  if (subs) return json({ id: subs[1], ep: Math.max(1, Number(url.searchParams.get('ep') ?? 1) | 0), tracks: [] });

  const episodes = /^\/api\/anime\/(\d+)\/episodes$/.exec(pathname);
  if (episodes) return handleAnimeEpisodes(episodes[1]);

  const player = /^\/api\/anime\/(\d+)\/player$/.exec(pathname);
  if (player) return handleAnimePlayer(player[1], url.searchParams.get('ep') ?? '1');

  const seasons = /^\/api\/anime\/(\d+)\/seasons$/.exec(pathname);
  if (seasons) return handleAnimeSeasons(seasons[1]);

  const details = /^\/api\/anime\/(\d+)$/.exec(pathname);
  if (details) return handleAnimeDetails(details[1]);

  return json({ error: 'not_found', pathname }, 404);
}

// ------------------------------------------------------------------ films

const TMDB_API = 'https://api.themoviedb.org/3';
const TMDB_IMAGE = 'https://image.tmdb.org/t/p';
const PUBLIC_TMDB_KEY = 'ef311eb0b9b07b9c73e9fb0a732cc150';
const SEARCH_PAGE_SIZE = 20;
const HEALTH_TIMEOUT_MS = 8_000;

const SERVERS = [
  { id: 'max', label: 'Max', movie: 'https://ythd.org/embed/{id}', tv: 'https://ythd.org/embed/{id}/{season}-{episode}' },
  { id: 'vidpro', label: 'Vidpro', movie: 'https://vixsrc.to/movie/{id}', tv: 'https://vixsrc.to/tv/{id}/{season}/{episode}' },
  { id: 'v2', label: 'V2', movie: 'https://player2.vidplus.pro/embed/movie/{id}?autoplay=true', tv: 'https://player2.vidplus.pro/embed/tv/{id}/{season}/{episode}' },
  { id: 'premium', label: 'Premium', movie: 'https://player.vidplus.pro/embed/movie/{id}?autoplay=true&download=true', tv: 'https://player.vidplus.pro/embed/tv/{id}/{season}/{episode}' },
  { id: '4k', label: '4K', movie: 'https://player.videasy.to/movie/{id}', tv: 'https://player.videasy.to/tv/{id}/{season}/{episode}' },
  { id: 'vidfast', label: 'Vidfast', movie: 'https://vidfast.vc/movie/{id}?autoplay=true', tv: 'https://vidfast.vc/tv/{id}/{season}/{episode}?autoplay=true' },
];

const F_TTL = {
  search: 15 * 60_000,
  catalog: 15 * 60_000,
  details: 6 * 3600_000,
  episodes: 6 * 3600_000,
  health: 10 * 60_000,
};

function tmdbKey() {
  return ENV.TMDB_API_KEY || ENV.HANIME_TMDB_KEY || PUBLIC_TMDB_KEY;
}

function upstreamError(status, note) {
  const e = new Error(`tmdb: ${note ?? `status ${status}`}`);
  e.status = status === 404 ? 404 : 502;
  return e;
}

async function tmdb(path, params, kind) {
  const url = new URL(TMDB_API + path);
  url.searchParams.set('language', 'en-US');
  url.searchParams.set('api_key', tmdbKey());
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  const href = url.toString();
  return memo(href, F_TTL[kind] ?? F_TTL.details, async () => {
    let res;
    try {
      res = await fetch(href, {
        headers: { accept: 'application/json', 'user-agent': BROWSER_UA },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw upstreamError(502, e.message);
    }
    if (res.status === 404) throw upstreamError(404, 'not found');
    if (!res.ok) throw upstreamError(res.status);
    return res.json();
  });
}

function slugify(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'title';
}

const titleOf = (type, raw) => (type === 'tv' ? raw.name ?? raw.original_name : raw.title ?? raw.original_title)
  ?? 'Untitled';
const yearOf = (raw) => Number(String(raw.release_date ?? raw.first_air_date ?? '').slice(0, 4)) || null;
const slugFor = (type, raw) => `${slugify(titleOf(type, raw))}-${raw.id}`;
const posterUrl = (path, size = 'w500') => (path ? `${TMDB_IMAGE}/${size}${path}` : null);

function shapeItem(raw) {
  const type = raw?.media_type === 'tv' ? 'tv' : raw?.media_type === 'movie' ? 'movie' : null;
  if (!type) return null;
  const score = typeof raw.vote_average === 'number' && raw.vote_average > 0
    ? Math.round(raw.vote_average * 10) / 10
    : null;
  return {
    type,
    slug: slugFor(type, raw),
    title: titleOf(type, raw),
    year: yearOf(raw),
    score,
    poster: posterUrl(raw.poster_path),
  };
}

const asList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const personName = (v) => (typeof v === 'string' ? v : v?.name ?? null);

function shapeDetails(type, slug, raw) {
  const credits = raw.credits ?? {};
  const crew = asList(credits.crew);
  const creator = type === 'tv'
    ? asList(raw.created_by ?? credits.created_by).map(personName)
    : crew.filter((c) => c?.job === 'Director').map(personName);
  return {
    type,
    slug,
    title: titleOf(type, raw),
    description: raw.overview ? String(raw.overview) : null,
    poster: posterUrl(raw.poster_path),
    backdrop: posterUrl(raw.backdrop_path, 'original'),
    year: yearOf(raw),
    score: typeof raw.vote_average === 'number' && raw.vote_average > 0
      ? Math.round(raw.vote_average * 10) / 10
      : null,
    genres: asList(raw.genres).map((g) => g?.name).filter(Boolean),
    cast: asList(credits.cast).map(personName).filter(Boolean).slice(0, 20),
    creator: creator.filter(Boolean),
    seasons: type === 'tv'
      ? asList(raw.seasons).map((s) => s?.season_number).filter((n) => Number.isInteger(n) && n > 0)
      : [],
    numberOfSeasons: raw.number_of_seasons ?? null,
    numberOfEpisodes: raw.number_of_episodes ?? null,
    imdb_id: raw.external_ids?.imdb_id ?? null,
  };
}

function detailsRaw(type, id) {
  return tmdb(`/${type}/${id}`, { append_to_response: 'credits,external_ids' }, 'details');
}

async function handleFmoviesSearch(url) {
  const q = (url.searchParams.get('q') ?? '').trim();
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) | 0);
  const type = url.searchParams.get('type') === 'tv' ? 'tv' : url.searchParams.get('type') === 'movie' ? 'movie' : '';

  const body = q
    ? await tmdb('/search/multi', { query: q, page, include_adult: 'false' }, 'search')
    : await tmdb(type ? `/trending/${type}/week` : '/trending/all/week', { page }, 'catalog');

  const all = asList(body.results).map(shapeItem).filter(Boolean);
  const items = type ? all.filter((i) => i.type === type) : all;
  const totalPages = Number(body.total_pages ?? 0);

  return json({
    q,
    page,
    type,
    source: 'TMDB',
    hasNext: Number.isFinite(totalPages) ? page < totalPages : all.length >= SEARCH_PAGE_SIZE,
    items,
  });
}

function idFromSlug(slug) {
  const m = /-(\d+)$/.exec(String(slug));
  return m ? Number(m[1]) : null;
}

async function handleFmoviesDetails(type, slug) {
  const id = idFromSlug(slug);
  if (id === null) return json({ error: 'not_found', slug }, 404);
  const raw = await detailsRaw(type, id);
  return json({ details: shapeDetails(type, slug, raw) });
}

async function handleFmoviesEpisodes(slug, url) {
  const id = idFromSlug(slug);
  if (id === null) return json({ error: 'not_found', slug }, 404);
  const season = Math.max(1, Number(url.searchParams.get('season') ?? 1) | 0);

  let body;
  try {
    body = await tmdb(`/tv/${id}/season/${season}`, {}, 'episodes');
  } catch (e) {
    if (e.status === 404) return json({ error: 'season_not_found', slug, season }, 404);
    throw e;
  }

  const data = asList(body.episodes)
    .map((ep) => ({ n: Number(ep?.episode_number), title: ep?.name ? String(ep.name) : null }))
    .filter((ep) => Number.isInteger(ep.n))
    .sort((a, b) => a.n - b.n);
  if (!data.length) return json({ error: 'no_episodes', slug, season }, 404);
  return json({ slug, season, data });
}

function health(url) {
  return memo(`h:${url}`, F_TTL.health, async () => {
    let res;
    try {
      res = await fetch(url, {
        redirect: 'follow',
        headers: { 'user-agent': BROWSER_UA, accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
    } catch (e) {
      return { ok: false, code: 'unreachable' };
    }
    try {
      res.body?.cancel?.();
    } catch (e) {
      // nothing to release
    }
    if (!res.ok) return { ok: false, code: `http_${res.status}` };
    const xfo = (res.headers.get('x-frame-options') ?? '').toLowerCase();
    if (xfo.includes('deny') || xfo.includes('sameorigin')) {
      return { ok: false, code: 'frames_refused' };
    }
    const ancestors = /frame-ancestors\s+([^;]+)/i.exec(res.headers.get('content-security-policy') ?? '');
    if (ancestors && /'none'/i.test(ancestors[1])) return { ok: false, code: 'frames_refused' };
    return { ok: true };
  });
}

function requestTarget(type, slug, url) {
  const id = idFromSlug(slug);
  if (id === null) return null;
  return {
    type,
    id,
    season: Math.max(1, Number(url.searchParams.get('season') ?? 1) | 0),
    episode: Math.max(1, Number(url.searchParams.get('episode') ?? 1) | 0),
  };
}

function doorUrl(server, target) {
  return (target.type === 'tv' ? server.tv : server.movie)
    .replaceAll('{id}', String(target.id))
    .replaceAll('{season}', String(target.season))
    .replaceAll('{episode}', String(target.episode));
}

function doorSource(server, target) {
  const url = doorUrl(server, target);
  return health(url).then((probe) => ({
    label: server.label,
    url,
    ok: probe.ok,
    note: probe.ok ? null : probe.code,
  }));
}

async function handleFmoviesPlayer(type, slug, url) {
  const target = requestTarget(type, slug, url);
  if (!target) return json({ error: 'not_found', slug }, 404);
  const sources = await Promise.all(SERVERS.map((s) => doorSource(s, target)));
  return json({ type, slug, id: target.id, season: target.season, episode: target.episode, sources });
}

async function handleFmovies(url, pathname) {
  if (pathname === '/api/fmovies/search') return handleFmoviesSearch(url);

  const m = /^\/api\/fmovies\/(movie|tv)\/([a-z0-9.-]+)(?:\/(episodes|player|resolve|subtitles))?$/.exec(pathname);
  if (!m) return json({ error: 'not_found', pathname }, 404);
  const [, type, slug, sub] = m;
  if (sub === 'episodes') {
    if (type !== 'tv') return json({ error: 'not_found', pathname }, 404);
    return handleFmoviesEpisodes(slug, url);
  }
  if (sub === 'player') return handleFmoviesPlayer(type, slug, url);
  if (sub === 'resolve') {
    // The local server boots a browser over CDP to read a door's playlist.
    // A Worker has no browser; the embed players above are the web answer.
    return json({ error: 'no_browser', slug, hint: 'The in-app film resolver needs the desktop app.' }, 503);
  }
  if (sub === 'subtitles') {
    return json({
      slug,
      season: Math.max(1, Number(url.searchParams.get('season') ?? 1) | 0),
      episode: Math.max(1, Number(url.searchParams.get('episode') ?? 1) | 0),
      imdb_id: null,
      tracks: [],
    });
  }
  return handleFmoviesDetails(type, slug);
}

// ------------------------------------------------------------------ manga images

// Reader pages. Their CDN answers only with `Referer: https://mangafire.to/`,
// which a browser cannot put on an <img>. A local Node server passes that
// header and gets the JPEG; a Cloudflare Worker cannot: Cloudflare adds
// `Cf-Worker` to every subrequest, and mfcdn's firewall answers 403 to any
// request that carries it (measured 2026-12-18 — the header cannot be removed or
// changed from the Worker side). The route stays for a CDN change and for
// parity with the local server; when it fails, the web client offers a button
// that opens the same chapter on mangafire.to instead of broken pages.
const MANGA_IMAGE_HOST = /^(?:[\w-]+\.)*mfcdn\d*\.(?:nl|xyz|com)$|^(?:[\w-]+\.)*mangafire\.to$/;

async function handleMangaPage(url) {
  let target;
  try {
    target = new URL(url.searchParams.get('u') ?? '');
  } catch (e) {
    target = null;
  }
  if (!target || target.protocol !== 'https:') return text('bad image link', 400);
  if (!MANGA_IMAGE_HOST.test(target.hostname)) return text('host not allowed', 403);

  const upstream = await fetch(target, {
    headers: {
      'user-agent': BROWSER_UA,
      referer: 'https://mangafire.to/',
      accept: 'image/*,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!upstream.ok) return text(`upstream ${upstream.status}`, 502);

  const type = (upstream.headers.get('content-type') ?? '').split(';')[0].toLowerCase();
  if (!type.startsWith('image/')) return text('upstream did not answer an image', 502);

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': type,
      'cache-control': 'public, max-age=86400',
      'access-control-allow-origin': '*',
    },
  });
}

// ------------------------------------------------------------------ MyAnimeList
//
// Pure pipe, no storage. The PKCE exchange adds MAL_CLIENT_SECRET from the
// Worker environment when the registration is confidential (Sites secret);
// the API route forwards the caller's own Bearer token.

const MAL_TOKEN_ENDPOINT = 'https://myanimelist.net/v1/oauth2/token';
const MAL_API_BASE = 'https://api.myanimelist.net';
const MAL_TIMEOUT_MS = 15_000;
const MAL_FORWARDABLE = new Set(['GET', 'POST', 'PUT', 'DELETE']);

function sameOrigin(request, url) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  return origin === url.origin;
}

async function malPipe(upstream, body) {
  return new Response(body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}

async function handleMalToken(request, url) {
  if (request.method.toUpperCase() !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!sameOrigin(request, url)) return json({ error: 'origin_not_allowed' }, 403);

  const q = url.searchParams;
  const clientId = q.get('client_id') ?? '';
  const grant = q.get('grant_type') ?? '';
  if (!clientId) return json({ error: 'client_id_required' }, 400);
  if (grant !== 'authorization_code' && grant !== 'refresh_token') {
    return json({ error: 'unsupported_grant_type' }, 400);
  }

  const form = new URLSearchParams();
  form.set('client_id', clientId);
  form.set('grant_type', grant);
  if (grant === 'authorization_code') {
    for (const key of ['code', 'code_verifier', 'redirect_uri']) {
      const value = q.get(key);
      if (value) form.set(key, value);
    }
    if (!form.has('code') || !form.has('code_verifier') || !form.has('redirect_uri')) {
      return json({ error: 'code_verifier_and_redirect_required' }, 400);
    }
  } else {
    const refresh = q.get('refresh_token');
    if (!refresh) return json({ error: 'refresh_token_required' }, 400);
    form.set('refresh_token', refresh);
  }
  if (ENV.MAL_CLIENT_SECRET) form.set('client_secret', ENV.MAL_CLIENT_SECRET);

  const upstream = await fetch(MAL_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: form.toString(),
    signal: AbortSignal.timeout(MAL_TIMEOUT_MS),
  });
  return malPipe(upstream, await upstream.text());
}

async function handleMalApi(request, url, pathname) {
  if (!sameOrigin(request, url)) return json({ error: 'origin_not_allowed' }, 403);

  const method = request.method.toUpperCase();
  if (!MAL_FORWARDABLE.has(method)) return json({ error: 'method_not_allowed' }, 405);

  const rest = pathname.slice('/api/mal/'.length);
  if (!rest.startsWith('v2/')) return json({ error: 'not_found' }, 404);

  const authorization = request.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+/i.test(authorization)) return json({ error: 'token_required' }, 401);

  const headers = { authorization, accept: 'application/json' };
  const writesBody = method === 'PUT' || method === 'POST';

  let target = `${MAL_API_BASE}/${rest}`;
  let body;
  if (writesBody) {
    const form = new URLSearchParams();
    for (const [key, value] of url.searchParams) {
      if (value === '') continue;
      form.set(key, value);
    }
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = form.toString();
  } else if (url.search) {
    target += url.search;
  }

  const upstream = await fetch(target, {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
    signal: AbortSignal.timeout(MAL_TIMEOUT_MS),
  });
  return malPipe(upstream, await upstream.text());
}

// ------------------------------------------------------------------ router

export default {
  async fetch(request, env) {
    ENV = env ?? {};
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'content-type, authorization',
          'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
        },
      });
    }

    try {
      if (pathname === '/api/health') return json({ ok: true, mode: 'site' });
      if (pathname === '/api/manga/page') return await handleMangaPage(url);

      if (pathname === '/api/mal/token') return await handleMalToken(request, url);
      if (pathname === '/api/mal/desktop-callback') return json({ error: 'none_pending' }, 404);
      if (pathname.startsWith('/api/mal/v2/')) return await handleMalApi(request, url, pathname);

      if (pathname.startsWith('/api/anime/')) return await handleAnime(url, pathname);
      if (pathname.startsWith('/api/fmovies/')) return await handleFmovies(url, pathname);

      // Routes of the local server the website does not have. The web client
      // no longer shows the 18+ area or the hanime playlists, but a few old
      // code paths still ask — answering "nothing here" beats a 404 page.
      if (pathname === '/api/videos') return json({ page: 0, per_page: 30, total: 0, pages: 0, data: [] });
      if (/^\/api\/videos\/[^/]+$/.test(pathname) || /^\/api\/videos\/[^/]+\/sources$/.test(pathname)) {
        return json({ error: 'not_found' }, 404);
      }
      if (pathname === '/api/tags' || pathname === '/api/brands') return json({ total: 0, data: [] });
      if (pathname === '/api/session') {
        if (method === 'GET') return json({ configured: false, live: false, reason: 'website' });
        if (method === 'DELETE') return json({ cleared: true });
        return json({ error: 'unavailable' }, 410);
      }
      if (pathname.startsWith('/api/public/')) {
        return json({ ok: true, total: 0, playlists: [], owners: [], tags: [], crawling: false, stats: null });
      }
      if (pathname.startsWith('/api/playlists')) {
        return json({ configured: false, reason: 'website', playlists: [], stats: null, data: [] });
      }
      if (pathname.startsWith('/api/')) return json({ error: 'not_found', pathname }, 404);

      return await env.ASSETS.fetch(request);
    } catch (err) {
      const status = err?.status ?? 500;
      return json({ error: 'upstream_error', message: err?.message ?? String(err) }, status);
    }
  },
};
