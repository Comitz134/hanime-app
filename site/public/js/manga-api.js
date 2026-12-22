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
//   signer.a  signRequest(config, getUri) -> config with signed `url`
//   signer.r  readProtectedBody(response)  -> { data: JSON }
// No cookies, no expiry, no shared secret — the token is deterministic, so
// the signer only has to run, not stay in sync with a session.
//
// The signer belongs to a site build and goes stale when mangafire.to ships a
// new one (403 key_retired). The website repairs itself: it reads the build
// manifest from their CDN, builds the current signer from the live chunks and
// swaps it in when the chunk changed or a call fails in a way a newer signer
// can mend (see checkForNewSigner).
//
// Requests go out as plain GETs with only the safelisted Accept header, so
// the browser never has to send a CORS preflight at all.

import mfSigner from './mangafire-polyfill.js';
import {
  buildVendored, fetchChunks, fetchManifestChunk, importBundle, isRetiredAnswer,
  readStored, STORAGE_KEY, usableSigner, writeStored,
} from './mangafire-signer-update.js';

/**
 * The signer in use: it starts as the bundled copy; a copy kept in
 * localStorage by an earlier self-update, or one built just now from the live
 * chunks, replaces it. `signerBuild` is the polyfill chunk file the signer in
 * use was built from ('' for the bundled copy, whose chunk is not recorded).
 */
let signer = usableSigner(mfSigner) ? mfSigner : null;
let signerBuild = '';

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

/** How often a page asks the CDN whether mangafire shipped a new signer chunk. */
const REFRESH_CHECK_MS = 60_000;

let lastSignerCheck = 0;
let signerCheck = null;

/** Use the signer kept in localStorage from an earlier self-update, when it still loads. */
async function loadStoredSigner() {
  try {
    const kept = readStored(window.localStorage);
    if (!kept) return;
    const mod = await importBundle(kept.code);
    if (usableSigner(mod)) {
      signer = mod;
      signerBuild = kept.build;
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch (e) {
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (e2) { /* storage blocked */ }
  }
}

const signerReady = loadStoredSigner();

/**
 * Sign one tiny listing call with `s` and read the answer back: the round trip
 * every catalogue call makes, so a candidate that passes can serve them all.
 */
async function probeSigner(s) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const signedCfg = await s.a({
      url: '/titles/top',
      method: 'get',
      params: { page: 1, limit: 1 },
      headers: { Accept: 'application/json' },
      baseURL: API_PATH,
    }, getUri);
    const signedUrl = absolute(signedCfg && signedCfg.url);
    if (!signedUrl) return false;
    const res = await fetch(signedUrl, {
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) return false;
    const body = await res.arrayBuffer();
    const headers = {};
    ['content-type', 'x-enc', 'x-build'].forEach((name) => {
      const value = res.headers.get(name);
      if (value !== null) headers[name] = value;
    });
    const protectedAnswer = headers['x-enc'] === '1'
      || (headers['content-type'] || '').toLowerCase().includes('octet-stream');
    let payload;
    if (protectedAnswer) {
      if (!headers['x-enc']) headers['x-enc'] = '1';
      const decoded = await s.r({
        data: body,
        status: res.status,
        statusText: res.statusText,
        headers,
        config: {
          ...(signedCfg || {}),
          url: signedUrl,
          method: 'get',
          headers: { Accept: 'application/json' },
          baseURL: API_PATH,
          responseType: 'arraybuffer',
        },
      });
      payload = decoded && decoded.data;
    } else {
      payload = JSON.parse(new TextDecoder().decode(body));
    }
    const items = payload && (payload.data ?? payload.items);
    return items !== undefined && items !== null;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the CDN's build manifest for the current signer chunk. When it is not the
 * one in use, download the live chunks, build the vendored module, check it
 * against the API, and swap it in (and keep it for the next visit). One run at
 * a time; every caller shares its answer. Resolves true when the signer was
 * replaced.
 */
function checkForNewSigner() {
  if (signerCheck) return signerCheck;
  signerCheck = (async () => {
    try {
      const m = await fetchManifestChunk();
      if (signer && m.chunk === signerBuild) return false;
      const { runtimeSource, polyfillSource } = await fetchChunks(m.url);
      const { text } = buildVendored(runtimeSource, polyfillSource, m.chunk, m.chunk);
      const mod = await importBundle(text);
      if (!usableSigner(mod)) return false;
      if (!(await probeSigner(mod))) return false;
      signer = mod;
      signerBuild = m.chunk;
      try { writeStored(window.localStorage, { build: m.chunk, code: text }); } catch (e) { /* storage blocked */ }
      console.info('[mf-signer] rebuilt the signer from the live site: ' + m.chunk);
      return true;
    } catch (e) {
      return false;
    } finally {
      signerCheck = null;
    }
  })();
  return signerCheck;
}

/** A failure another signer could mend is marked so mfGet asks once more. */
function repairable(err) {
  err.repairable = true;
  return err;
}

/**
 * One signer's attempt at a GET: sign, fetch the (possibly encrypted) body with
 * a deadline, and decrypt it when upstream says it is protected.
 */
async function mfRequest(s, path, params = {}) {
  const q = clean(params);

  let signedUrl = '';
  let signedCfg = null;
  if (s && typeof s.a === 'function') {
    try {
      signedCfg = await s.a({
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
    if (!res.ok) {
      // The body tells a retired key apart from any other refusal.
      let detail = '';
      try { detail = new TextDecoder().decode(await res.arrayBuffer()).slice(0, 400); } catch (e) { /* no body */ }
      const err = new Error(`status ${res.status}`);
      // 401/403/404 and the out-of-date refusal are what a newer signer may mend.
      if (res.status === 401 || res.status === 403 || res.status === 404 || isRetiredAnswer(detail)) {
        err.repairable = true;
      }
      throw err;
    }
    const body = await res.arrayBuffer();
    const headers = {};
    ['content-type', 'x-enc', 'x-build'].forEach((name) => {
      const value = res.headers.get(name);
      if (value !== null) headers[name] = value;
    });
    const protectedAnswer = headers['x-enc'] === '1'
      || (headers['content-type'] || '').toLowerCase().includes('octet-stream');
    if (protectedAnswer) {
      if (!s || typeof s.r !== 'function') throw repairable(new Error('no decoder for the encrypted answer'));
      // Their CORS does not expose X-Enc (only Content-Type is visible across
      // origins), and readProtectedBody checks that header to decide whether
      // the body is protected. Content-Type already told us it is — say so.
      if (!headers['x-enc']) headers['x-enc'] = '1';
      let decoded;
      try {
        decoded = await s.r({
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
      } catch (e) {
        throw repairable(new Error('could not read the encrypted answer'));
      }
      if (!decoded || decoded.data === undefined || decoded.data === null) {
        throw repairable(new Error('empty decrypted answer'));
      }
      return decoded.data;
    }
    try {
      return JSON.parse(new TextDecoder().decode(body));
    } catch (e) {
      throw repairable(new Error('could not read the answer'));
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET one path of their API: sign, fetch the (possibly encrypted) body with a
 * deadline, and decrypt it when upstream says it is protected.
 *
 * The signer is checked against the CDN's build manifest now and then, so a
 * new site build is picked up before it causes errors; a request that fails in
 * a way a newer signer can mend forces one check-and-swap and is asked once
 * more with the new signer.
 */
async function mfGet(path, params = {}) {
  await signerReady;
  if (Date.now() - lastSignerCheck >= REFRESH_CHECK_MS) {
    lastSignerCheck = Date.now();
    void checkForNewSigner();
  }
  let retried = false;
  for (;;) {
    const used = signer;
    try {
      return await mfRequest(used, path, params);
    } catch (e) {
      if (retried || !e || !e.repairable) throw e;
      // A refusal the signer may be the cause of: one check-and-swap (shared
      // with any check already running), then ask once more with the new signer.
      if (signer === used) await checkForNewSigner();
      if (signer === used) throw e;
      retried = true;
    }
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
