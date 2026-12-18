// anime-catalog.js — the anime catalog straight from AniList.
//
// AniList's GraphQL API is CORS-open (`access-control-allow-origin: *`,
// preflight answered), so a browser can call it itself. It has to: the public
// website runs on a Cloudflare Worker, and AniList blocks Cloudflare's shared
// worker addresses outright ("You have been manually blocked"), which made
// every catalog call through the backend answer 502. Calling from the page
// also spends the visitor's own rate limit instead of one server's.
//
// The answers are the shapes the old `/api/anime/search`, `/api/anime/:id`
// and `/api/anime/:id/seasons` routes returned, so the view code did not move.
// Episode lists and the embed player still cross the backend (`/api/anime/
// :id/episodes`, `/api/anime/:id/player`): LunarX's API refuses requests that
// carry a page's Origin, which only a server can leave off.

const ANILIST = 'https://graphql.anilist.co';
const ANIME_TIMEOUT_MS = 12000;

const ANIME_GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror',
  'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi',
  'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
const ANIME_FORMATS = ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'];
const ANIME_STATUSES = ['FINISHED', 'RELEASED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'];

const ANIME_CATALOG_TTL_MS = 6 * 3600_000;
const animeCatalogCache = new Map();

/** First caller pays for the query; the answer is shared for a few hours. */
function animeCatalogMemo(key, produce, ttlMs = ANIME_CATALOG_TTL_MS) {
  const hit = animeCatalogCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = (async () => {
    try {
      return await produce();
    } catch (e) {
      animeCatalogCache.delete(key);   // a rejection is not an answer
      throw e;
    }
  })();
  if (animeCatalogCache.size > 200) {
    for (const [k, v] of animeCatalogCache) if (v.expires <= Date.now()) animeCatalogCache.delete(k);
    if (animeCatalogCache.size > 200) animeCatalogCache.clear();
  }
  animeCatalogCache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

function pickAnimeEnum(value, allowed) {
  const raw = (value ?? '').trim();
  return allowed.find((a) => a.toLowerCase() === raw.toLowerCase()) ?? '';
}

async function anilistQuery(query, variables) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ANIME_TIMEOUT_MS);
  try {
    const res = await fetch(ANILIST, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.errors) {
      const msg = body?.errors?.[0]?.message ?? `status ${res.status}`;
      throw new Error(`anilist: ${msg}`);
    }
    return body.data;
  } finally {
    clearTimeout(timer);
  }
}

function animeCatalogQuery({ q, page, genre, format, status }) {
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

const ANIME_DETAILS_QUERY = `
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

const ANIME_SEASON_REL = { SEQUEL: 'sequel', PREQUEL: 'prequel' };

const ANIME_SEASONS_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id title { romaji } episodes startDate { year } format coverImage { large }
      relations { edges { relationType node {
        id type title { romaji } episodes startDate { year } format coverImage { large }
      } } }
    }
  }`;

const ANIME_MAX_SEASON_FETCHES = 10;

function shapeAnimeCard(m) {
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
    ...shapeAnimeCard(m),
    malId: m.idMal ?? null,
    description: (m.description ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
    recommendations: (m.recommendations?.nodes ?? [])
      .map((n) => n.mediaRecommendation)
      .filter((r) => r && r.id !== m.id)
      .map(shapeAnimeCard),
  };
}

/** `/api/anime/search`: a page of trending, search or filtered titles. */
function animeSearch({ q = '', page = 1, genre = '', format = '', status = '' } = {}) {
  const needle = String(q ?? '').trim();
  const n = Math.max(1, Number(page) | 0);
  const g = pickAnimeEnum(genre, ANIME_GENRES);
  const f = pickAnimeEnum(format, ANIME_FORMATS);
  const s = pickAnimeEnum(status, ANIME_STATUSES);
  return animeCatalogMemo(`s:${needle}:${n}:${g}:${f}:${s}`, async () => {
    const { query, variables } = animeCatalogQuery({ q: needle, page: n, genre: g, format: f, status: s });
    const data = await anilistQuery(query, variables);
    const p = data.Page;
    return {
      q: needle,
      page: p.pageInfo.currentPage,
      hasNext: !!p.pageInfo.hasNextPage,
      items: (p.media ?? []).map(shapeAnimeCard),
    };
  }, 15 * 60_000);
}

/** `/api/anime/:id`: one title's details, description and recommendations. */
function animeDetails(id) {
  const key = `d:${id}`;
  return animeCatalogMemo(key, async () => {
    const data = await anilistQuery(ANIME_DETAILS_QUERY, { id: Number(id) });
    if (!data.Media) throw new Error(`anilist: no title ${id}`);
    return shapeAnimeDetails(data.Media);
  });
}

/** One series, every season of it, in air order (the seasons strip). */
async function animeSeasons(startId) {
  const key = `chain:${startId}`;
  return animeCatalogMemo(key, async () => {
    const nodes = new Map();
    const links = new Map();
    let fetches = 0;
    let failed = false;

    const load = async (id) => {
      if (fetches >= ANIME_MAX_SEASON_FETCHES) return null;
      try {
        const data = await anilistQuery(ANIME_SEASONS_QUERY, { id: Number(id) });
        const m = data?.Media;
        if (!m?.id) return null;
        fetches += 1;
        nodes.set(Number(m.id), m);
        const link = { prequel: null, sequel: null };
        for (const edge of m.relations?.edges ?? []) {
          const kind = ANIME_SEASON_REL[edge.relationType];
          const node = edge.node;
          if (!kind || !node?.id || node.type !== 'ANIME') continue;
          link[kind] = Number(node.id);
        }
        links.set(Number(m.id), link);
        return m;
      } catch (e) {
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

    const out = {
      partial: failed,
      data: order.map((id) => ({
        ...shapeAnimeCard(nodes.get(id)),
        current: id === Number(startId),
      })),
    };
    if (out.partial) animeCatalogCache.delete(key);   // a cut-short chain is not worth keeping
    return out;
  });
}

export { animeSearch, animeDetails, animeSeasons };
