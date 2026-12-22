// api.js — every catalogue and playback call the website makes.
//
// Anime comes straight from AniList in the browser (a Cloudflare Worker cannot
// call AniList: its shared addresses are blocked), episodes and embed players
// cross the Worker's /api/anime routes, films cross /api/fmovies, and manga
// uses MangaFire's own signed browser API (manga-api.js + the vendored signer)
// and the Keiyoushi web sources in manga-sources.js (pages via the Worker).

import {
  mangaTrending, mangaSearch, mangaDetail, mangaChapters, mangaPages,
  posterFor, sourceUrl, chapterSourceUrl, proxied,
} from './manga-api.js';

export {
  mangaTrending, mangaSearch, mangaDetail, mangaChapters, mangaPages,
  posterFor, sourceUrl, chapterSourceUrl, proxied,
};

const ANILIST = 'https://graphql.anilist.co';
const TIMEOUT_MS = 15000;

/* ------------------------------------------------------------------ helpers */

async function getJSON(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = body && (body.error || body.message);
      throw new Error(reason ? String(reason) : `status ${res.status}`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

export function stripHtml(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const memo = new Map();
function cached(key, ttlMs, produce) {
  const hit = memo.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = (async () => {
    try {
      return await produce();
    } catch (e) {
      memo.delete(key);
      throw e;
    }
  })();
  if (memo.size > 150) {
    for (const [k, v] of memo) if (v.expires <= Date.now()) memo.delete(k);
    if (memo.size > 150) memo.clear();
  }
  memo.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

/* ------------------------------------------------------------------- AniList */

async function anilist(query, variables) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(ANILIST, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || (body && body.errors)) {
      const msg = body && body.errors && body.errors[0] && body.errors[0].message;
      throw new Error(`AniList: ${msg || `status ${res.status}`}`);
    }
    return body.data;
  } finally {
    clearTimeout(timer);
  }
}

const CARD_FIELDS = `
  id idMal
  title { romaji english }
  episodes averageScore startDate { year } seasonYear
  format status
  coverImage { large extraLarge }
  bannerImage
  genres
  description(asHtml: false)
`;

function shapeCard(m) {
  if (!m) return null;
  const title = (m.title && (m.title.romaji || m.title.english)) || 'Unknown';
  return {
    id: m.id,
    malId: m.idMal ?? null,
    title,
    year: (m.startDate && m.startDate.year) || m.seasonYear || null,
    eps: m.episodes ?? null,
    score: m.averageScore ?? null,
    format: m.format ?? null,
    status: m.status ?? null,
    cover: (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) || null,
    banner: m.bannerImage || null,
    genres: Array.isArray(m.genres) ? m.genres : [],
    description: stripHtml(m.description || ''),
  };
}

/** A page of anime: trending, popular, top rated, or a text search. */
export function animeCatalog({ q = '', page = 1, sort = 'TRENDING_DESC', perPage = 24, genre = '', format = '', status = '' } = {}) {
  const needle = String(q || '').trim();
  const n = Math.max(1, Number(page) | 0);
  const key = `a:${needle}:${n}:${sort}:${perPage}:${genre}:${format}:${status}`;
  return cached(key, needle ? 10 * 60_000 : 60 * 60_000, async () => {
    const decls = ['$page: Int', '$perPage: Int'];
    const args = ['type: ANIME', 'isAdult: false'];
    const variables = { page: n, perPage };
    if (needle) { decls.push('$search: String'); args.push('search: $search'); variables.search = needle; }
    if (genre) { decls.push('$genre: String'); args.push('genre: $genre'); variables.genre = genre; }
    if (format) { decls.push('$format: MediaFormat'); args.push('format: $format'); variables.format = format; }
    if (status) { decls.push('$status: MediaStatus'); args.push('status: $status'); variables.status = status; }
    const sorts = [];
    if (needle) sorts.push('SEARCH_MATCH');
    sorts.push(sort);
    if (sort !== 'POPULARITY_DESC' && !sorts.includes('POPULARITY_DESC')) sorts.push('POPULARITY_DESC');
    args.push(`sort: [${sorts.join(', ')}]`);
    const query = `
      query (${decls.join(', ')}) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { currentPage hasNextPage }
          media(${args.join(', ')}) { ${CARD_FIELDS} }
        }
      }`;
    const data = await anilist(query, variables);
    const p = data.Page;
    return {
      items: (p.media || []).map(shapeCard).filter(Boolean),
      page: p.pageInfo.currentPage,
      hasNext: !!p.pageInfo.hasNextPage,
    };
  });
}

/** Hero slides: trending titles that have a wide banner and a synopsis. */
export function animeHero() {
  return cached('a:hero', 30 * 60_000, async () => {
    const query = `
      query {
        Page(page: 1, perPage: 12) {
          media(type: ANIME, isAdult: false, sort: [TRENDING_DESC]) { ${CARD_FIELDS} }
        }
      }`;
    const data = await anilist(query, {});
    return (data.Page.media || [])
      .map(shapeCard)
      .filter((m) => m && m.banner && m.description)
      .slice(0, 6);
  });
}

export function animeDetails(id) {
  const key = `a:d:${id}`;
  return cached(key, 6 * 3600_000, async () => {
    const query = `
      query ($id: Int) {
        Media(id: $id, type: ANIME) {
          ${CARD_FIELDS}
          recommendations(perPage: 12, sort: [RATING_DESC]) {
            nodes {
              mediaRecommendation {
                id title { romaji english } episodes averageScore startDate { year }
                format coverImage { large extraLarge }
              }
            }
          }
        }
      }`;
    const data = await anilist(query, { id: Number(id) });
    const m = data.Media;
    if (!m) throw new Error('Title not found');
    const details = shapeCard(m);
    details.recommendations = (m.recommendations && m.recommendations.nodes ? m.recommendations.nodes : [])
      .map((n) => n && n.mediaRecommendation)
      .filter((r) => r && Number(r.id) !== Number(m.id))
      .map(shapeCard)
      .filter(Boolean);
    return details;
  });
}

const SEASON_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id title { romaji english } episodes startDate { year } format coverImage { large extraLarge }
      relations { edges { relationType node {
        id type title { romaji english } episodes startDate { year } coverImage { large extraLarge }
      } } }
    }
  }`;

/** Every season of one series, in air order (prequel to sequel). */
export function animeSeasons(startId) {
  const key = `a:s:${startId}`;
  return cached(key, 6 * 3600_000, async () => {
    const nodes = new Map();
    const links = new Map();
    let fetches = 0;
    let failed = false;
    const load = async (id) => {
      if (fetches >= 10) return null;
      try {
        const data = await anilist(SEASON_QUERY, { id: Number(id) });
        const m = data.Media;
        if (!m || !m.id) return null;
        fetches += 1;
        nodes.set(Number(m.id), m);
        const link = { prequel: null, sequel: null };
        const edges = (m.relations && m.relations.edges) || [];
        for (const edge of edges) {
          const kind = edge.relationType === 'SEQUEL' ? 'sequel' : edge.relationType === 'PREQUEL' ? 'prequel' : null;
          const node = edge.node;
          if (!kind || !node || !node.id || node.type !== 'ANIME') continue;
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
      const prev = links.get(head) && links.get(head).prequel;
      if (!prev || nodes.has(prev)) break;
      const m = await load(prev);
      if (!m) break;
      head = Number(m.id);
    }

    const order = [head];
    let cursor = head;
    for (;;) {
      const next = links.get(cursor) && links.get(cursor).sequel;
      if (!next || order.includes(next)) break;
      const m = nodes.has(next) ? nodes.get(next) : await load(next);
      if (!m) break;
      order.push(Number(m.id));
      cursor = Number(m.id);
    }

    const data = order.map((id) => {
      const m = nodes.get(id);
      return {
        ...shapeCard(m),
        current: id === Number(startId),
      };
    });
    if (failed) memo.delete(key);
    return { data, partial: failed };
  });
}

export async function animeEpisodes(id) {
  const body = await getJSON(`/api/anime/${encodeURIComponent(id)}/episodes`);
  return Array.isArray(body && body.data) ? body.data : [];
}

export async function animeSources(id, ep, prefer = '') {
  // `prefer` is the provider that played last time (anime.js keeps it): the
  // Worker puts it first so an auto-play lands on the one that worked.
  const extra = prefer ? `&prefer=${encodeURIComponent(prefer)}` : '';
  const body = await getJSON(`/api/anime/${encodeURIComponent(id)}/player?ep=${encodeURIComponent(ep)}${extra}`);
  const list = body && body.sources;
  return Array.isArray(list) ? list.filter((s) => s && s.url) : [];
}

/* -------------------------------------------------------------------- films */

export async function moviesSearch({ q = '', page = 1, type = '' } = {}) {
  const params = new URLSearchParams({ q, page: String(page) });
  if (type) params.set('type', type);
  const body = await getJSON(`/api/fmovies/search?${params.toString()}`);
  return {
    items: Array.isArray(body && body.items) ? body.items.filter(Boolean) : [],
    page: (body && body.page) || page,
    hasNext: !!(body && body.hasNext),
  };
}

export async function movieDetails(type, slug) {
  const body = await getJSON(`/api/fmovies/${encodeURIComponent(type)}/${encodeURIComponent(slug)}`);
  if (!body || !body.details) throw new Error('Title not found');
  return body.details;
}

export async function tvEpisodes(slug, season) {
  const body = await getJSON(`/api/fmovies/tv/${encodeURIComponent(slug)}/episodes?season=${encodeURIComponent(season)}`);
  return Array.isArray(body && body.data) ? body.data : [];
}

export async function movieSources(type, slug, season, episode) {
  const params = new URLSearchParams();
  if (type === 'tv') {
    params.set('season', String(season || 1));
    params.set('episode', String(episode || 1));
  }
  const qs = params.toString();
  const body = await getJSON(`/api/fmovies/${encodeURIComponent(type)}/${encodeURIComponent(slug)}/player${qs ? `?${qs}` : ''}`);
  const list = body && body.sources;
  return Array.isArray(list) ? list.filter((s) => s && s.url) : [];
}
