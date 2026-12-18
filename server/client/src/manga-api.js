// manga-api.js — a direct line to mangafire.to's public JSON API (v2).
//
// The browser calls their API itself: their CORS is wide open
// (`access-control-allow-origin: *` on every answer, preflight included), so
// neither the Node server nor Java needs a catalog proxy — only reader pages
// do, because their image CDN refuses hotlinks without a mangafire Referer
// (see /api/manga/page).
//
// Their API v2 does two things to every listing call:
//   1. signs it — a `vrf` token is added to the URL's query;
//   2. encrypts the answer — `X-Enc: 1`, application/octet-stream, which the
//      signer's `readProtectedBody` turns back into JSON.
// Both live in the signer chunk vendored beside this file
// (mangafire-polyfill.js, their own polyfill-*.js for build mf24). It is
// driven the way their client drives it:
//   mfSigner.a  signRequest(config, getUri) -> config with signed `url`
//   mfSigner.r  readProtectedBody(response)  -> { data: JSON }
// No cookies, no expiry, no shared secret — the token is deterministic, so
// the signer only has to run, not stay in sync with a session.
//
// Requests go out as plain GETs with only the safelisted Accept header, so
// the browser never has to send a CORS preflight at all.

import mfSigner from './mangafire-polyfill.js';

const signRequest = mfSigner.a;
const readProtectedBody = mfSigner.r;

const ORIGIN = 'https://mangafire.to';
const API_PATH = '/api/v2';
const API = 'https://mangafire.to/api/v2';

/** One request's worth of time before the fetch is given up on. */
const TIMEOUT_MS = 15000;

/**
 * Drop anything that would make our query string disagree with what is
 * signed: undefined/null, empty strings, empty arrays and objects. What is
 * signed and what is sent must be built from this same object — an extra or
 * missing key changes the token, and upstream answers 403 rather than saying
 * which.
 */
function clean(params) {
  const out = {};
  Object.keys(params).forEach((k) => {
    const v = params[k];
    if (v === undefined || v === null || v === '') return;
    if (Array.isArray(v)) { if (v.length) out[k] = v; return; }
    if (typeof v === 'object') { if (Object.keys(v).length) out[k] = v; return; }
    out[k] = v;
  });
  return out;
}

/** The query string, serialised the way axios does it: `key[]=a`, `key[sub]=v`. */
function encode(params) {
  const out = [];
  const put = (k, v) => out.push(encodeURIComponent(k) + '=' + encodeURIComponent(v == null ? '' : v));
  Object.keys(params).forEach((k) => {
    const v = params[k];
    if (Array.isArray(v)) v.forEach((x) => put(k + '[]', x));
    else if (typeof v === 'object') Object.keys(v).forEach((s) => put(k + '[' + s + ']', v[s]));
    else put(k, v);
  });
  return out.join('&');
}

/** getUri as their axios instance builds it: baseURL + url + serialised params. */
function getUri(cfg) {
  let uri = (cfg.baseURL || '') + (cfg.url || '');
  const qs = encode(cfg.params || {});
  if (qs) uri += (uri.indexOf('?') >= 0 ? '&' : '?') + qs;
  return uri;
}

/** Turn the signer's URL (built against this page's origin) into mangafire's. */
function absolute(signedUrl) {
  if (!signedUrl) return '';
  if (signedUrl.startsWith(API_PATH)) return ORIGIN + signedUrl;
  try {
    const u = new URL(signedUrl, ORIGIN);
    return ORIGIN + u.pathname + u.search;
  } catch (e) {
    return '';
  }
}

/**
 * GET one path of their API: sign, fetch the (possibly encrypted) body with a
 * deadline, and decrypt it when upstream says it is protected.
 */
async function mfGet(path, params = {}) {
  const q = clean(params);

  let signedUrl = '';
  let signedCfg = null;
  if (typeof signRequest === 'function') {
    try {
      signedCfg = await signRequest({
        url: path,
        method: 'get',
        params: q,
        headers: { Accept: 'application/json' },
        baseURL: API_PATH,
      }, getUri);
      signedUrl = absolute(signedCfg && signedCfg.url);
    } catch (e) {
      // Signed or not, the request is still worth sending: upstream's own
      // answer (403 "Missing token.") is a clearer failure than a throw here.
      signedUrl = '';
    }
  }

  const qs = encode(q);
  const url = signedUrl || (API + path + (qs ? '?' + qs : ''));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const body = await res.arrayBuffer();
    const headers = {};
    ['content-type', 'x-enc', 'x-build'].forEach((name) => {
      const value = res.headers.get(name);
      if (value !== null) headers[name] = value;
    });
    const protectedAnswer = headers['x-enc'] === '1'
      || (headers['content-type'] || '').toLowerCase().includes('octet-stream');
    if (protectedAnswer) {
      if (typeof readProtectedBody !== 'function') throw new Error('no decoder for the encrypted answer');
      // Their CORS does not expose X-Enc (only Content-Type is visible across
      // origins), and readProtectedBody checks that header to decide whether
      // the body is protected. Content-Type already told us it is — say so.
      if (!headers['x-enc']) headers['x-enc'] = '1';
      const decoded = await readProtectedBody({
        data: body,
        status: res.status,
        statusText: res.statusText,
        headers,
        config: {
          ...(signedCfg || {}),
          url: signedUrl || url,
          method: 'get',
          headers: { Accept: 'application/json' },
          baseURL: API_PATH,
          responseType: 'arraybuffer',
        },
      });
      if (!decoded || decoded.data === undefined || decoded.data === null) {
        throw new Error('empty decrypted answer');
      }
      return decoded.data;
    }
    return JSON.parse(new TextDecoder().decode(body));
  } finally {
    clearTimeout(timer);
  }
}

// -------------------------------------------------------------- v2 -> app

/** A v2 list item as the shelf and search cards want it. */
function shapeCard(item) {
  return {
    hid: item.id,
    id: item.id,
    title: item.title,
    type: item.type,
    year: item.year == null ? '' : String(item.year),
    status: item.status,
    description: item.synopsis_html || item.description || '',
    rating: item.rated_avg,
    malId: item.mal_id == null ? '' : String(item.mal_id),
    latestChapter: item.latest_chapter == null ? '' : String(item.latest_chapter),
    poster: item.poster || {},
  };
}

/** `/titles/top` → `{ items, meta }`, as the old `/top-titles` answered. */
function mangaTrending(limit = 30) {
  return mfGet('/titles/top', { page: 1, limit }).then((body) => ({
    items: (body.data ?? body.items ?? []).map(shapeCard),
    meta: body.meta,
  }));
}

/**
 * The catalog: keyword and/or filters, paged. `keyword` is their search
 * parameter (not `q`), the filters ride as `types[]`, `statuses[]` and
 * `genres_in[]`, and the default order is chapter-updated descending — what
 * their own browse page shows. v2 answers `{ data, meta: { page, limit,
 * has_more } }`; it is handed on as `{ items, meta: { ..., hasNext } }`.
 */
function mangaSearch({ q = '', page = 1, limit = 24, type = '', status = '', genre = '' } = {}) {
  const params = { page, limit };
  if (q) {
    // With a keyword, upstream ranks by relevance — sending an order instead
    // buries the match the reader typed their query for. Browsing (no keyword)
    // is ordered by latest chapter update, which is what their own page shows.
    params.keyword = q;
  } else {
    params.order = { chapter_updated_at: 'desc' };
  }
  if (type) params.types = [type];
  if (status) params.statuses = [status];
  if (genre) params.genres_in = [genre];
  return mfGet('/titles', params).then((body) => {
    const meta = body.meta ?? {};
    const hasNext = meta.has_more !== undefined ? !!meta.has_more : !!meta.hasNext;
    return {
      items: (body.data ?? body.items ?? []).map(shapeCard),
      meta: { page: meta.page ?? page, limit: meta.limit ?? limit, hasNext },
      hasNext,
    };
  });
}

/** One title: synopsis, genres, ratings, languages — everything but chapters. */
function mangaDetail(hid) {
  return mfGet('/titles/' + encodeURIComponent(hid)).then((body) => {
    const item = body.data ?? body;
    const tags = [].concat(item.genres || [], item.themes || [], item.demographics || []);
    return {
      ...shapeCard(item),
      synopsisHtml: item.synopsis_html || item.description || '',
      rating: item.rating?.average ?? item.rated_avg ?? null,
      follows: item.follows ?? 0,
      languages: item.languages || [],
      genres: tags.map((g) => (g && typeof g === 'object' ? { id: g.id, name: g.name || g.title || '' } : { name: String(g) })),
      authors: (item.authors || []).map((a) => (a && typeof a === 'object' ? (a.name || a.title || '') : String(a))).filter(Boolean),
      artists: (item.artists || []).map((a) => (a && typeof a === 'object' ? (a.name || a.title || '') : String(a))).filter(Boolean),
      malId: item.mal_id == null ? '' : String(item.mal_id),
    };
  });
}

/** A v2 chapter as the reader's list and ETA want it (`createdAt` in seconds). */
function shapeChapter(item) {
  const created = Number(item.created_at ?? item.updated_at ?? 0);
  return {
    id: String(item.id),
    number: item.number == null ? '' : String(item.number),
    name: item.name || '',
    createdAt: Number.isFinite(created) ? created : 0,
  };
}

/**
 * The chapter list, newest first. Long series exceed one page (200 a page,
 * the upstream maximum), so pages are walked until `meta.has_more` is false —
 * five pages, a thousand chapters, after which the reader sees what there is.
 * A title with no English translation answers empty for `language=en`, and
 * the same list without the language filter is still worth showing.
 */
async function mangaChapters(hid) {
  const base = '/titles/' + encodeURIComponent(hid) + '/chapters';
  const fetchPage = (n, lang) => {
    const params = { sort: 'number', order: 'desc', page: n, limit: 200 };
    if (lang) params.language = lang;
    return mfGet(base, params);
  };

  let items = [];
  let page = 1;
  let more = true;
  do {
    const body = await fetchPage(page, 'en');
    items = items.concat(body.data ?? body.items ?? []);
    const meta = body.meta ?? {};
    more = meta.has_more !== undefined ? !!meta.has_more : (meta.hasNext !== undefined ? !!meta.hasNext : page < (meta.lastPage ?? page));
    page += 1;
  } while (more && page <= 5);

  if (!items.length) {
    const body = await mfGet(base, { sort: 'number', order: 'desc', page: 1, limit: 200 });
    items = body.data ?? body.items ?? [];
  }
  return items.map(shapeChapter);
}

/** The page list of one chapter: image URLs for the reader (proxied). */
function mangaPages(chapterId) {
  return mfGet('/chapters/' + encodeURIComponent(chapterId)).then((body) => {
    const pages = body.data?.pages;
    const items = Array.isArray(pages) ? pages : (pages?.items ?? []);
    return items.map((p) => ({ url: p.url, width: p.width, height: p.height }));
  });
}

/** Types, statuses and genres with their upstream enum values — for the filters. */
function mangaFilterOptions() {
  return mfGet('/filter-options').then((b) => b.data ?? b);
}

/**
 * Where a poster is served from: their static CDN answers hotlinks fine
 * (verified 200 with no Referer), so covers are used at their real URLs —
 * only reader pages, which do refuse, go through /api/manga/page.
 */
function posterFor(item, size = 'medium') {
  const p = item?.poster ?? {};
  return p[size] || p.medium || p.large || p.small || '';
}

/**
 * Where a title lives on their own site. Their API and their pages address a
 * title by the same id, so the WebView tile on a title page needs no lookup and
 * no translation — it is the id the page was already opened with.
 *
 * `/title/<id>` answers 200 directly (measured), while `/manga/<id>` is a 301
 * into it, so the canonical path is used directly.
 */
function sourceUrl(hid) {
  return hid ? 'https://mangafire.to/title/' + encodeURIComponent(hid) : '';
}

/**
 * One chapter on their own site, in the shape their reader addresses it:
 * `/title/<hid>/chapter/<chapterId>` resolves without the title slug too
 * (measured 2026-12-18: it opened "All-Class Awakening: God Slayer -
 * Chapter 175"). Where the website cannot show pages, it links here.
 */
function chapterSourceUrl(hid, chapterId) {
  const base = sourceUrl(hid);
  return base && chapterId ? base + '/chapter/' + encodeURIComponent(chapterId) : base;
}

/** Reader images as the app loads them: through the same-origin proxy. */
function proxied(url) {
  return url ? '/api/manga/page?u=' + encodeURIComponent(url) : '';
}

export {
  mangaTrending, mangaSearch, mangaDetail, mangaChapters,
  mangaPages, mangaFilterOptions, posterFor, proxied, sourceUrl, chapterSourceUrl,
};
