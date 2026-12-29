// Manga for the desktop app: mangafire.to (API v2) through the vendored signer,
// plus the local shelf, reading positions and read marks.
//
// The phone's Manga.java is the same contract over its own loopback server;
// this is the Node twin for the window that boots this server. Routes:
//
//   GET /api/manga/trending?limit=30             trending titles
//   GET /api/manga/search?q=&page=&limit=        search / browse (type, status, genre)
//   GET /api/manga/title?hid=                    one title
//   GET /api/manga/chapters?hid=                 chapter list, newest first
//   GET /api/manga/pages?chapter=                page list, proxied through /api/manga/page
//   GET /api/manga/filters                       types, statuses, genres
//   GET /api/manga/library[?hid=&title=&poster=&chapters=&remove=1]   shelf (read or write)
//   GET /api/manga/pos[?hid=&chapter=&number=&page=&pages=] reading positions
//   GET /api/manga/read?hid=[&chapter=N|&chapters=a,b&seed=1] read marks
//   GET /api/manga/size?hid=&chapters=N          remember a title's length
//
// Their API signs every call with a `vrf` token minted by the site's own
// polyfill chunk and encrypts the answer (X-Enc, octet-stream). The signer is
// vendored at server/vendor/mangafire-polyfill.js and repaired from the live
// CDN manifest when mangafire.to retires its build key: the new module is
// checked against the live API before it replaces the stored copy in
// server/data/mangafire-signer.js.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadSigner,
  buildVendored,
  fetchSignerSources,
  validateCandidate,
} from '../scripts/mangafire-signer.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const ORIGIN = 'https://mangafire.to';
export const API_PATH = '/api/v2';
const TIMEOUT_MS = 15_000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const VENDOR_FILE = path.resolve(HERE, '../vendor/mangafire-polyfill.js');
const SIGNER_FILE = process.env.HANIME_MANGA_SIGNER ?? path.resolve(HERE, '../data/mangafire-signer.js');
const DATA_FILE = process.env.HANIME_MANGA_DATA ?? path.resolve(HERE, '../data/manga.json');

// ------------------------------------------------------------------ helpers

function str(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return '';
  return String(value);
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  '#039': "'", '#39': "'", '#8217': '\u2019', '#8216': '\u2018', '#8220': '\u201c', '#8221': '\u201d', '#8230': '\u2026',
};

function stripHtml(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#?[a-zA-Z0-9]+);/g, (match, name) => ENTITIES[name] ?? match)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Epoch seconds as the short date the chapter list draws, or "". */
function date(epochSeconds) {
  if (!epochSeconds || epochSeconds <= 0) return '';
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10);
}

/** When a chapter went up, in epoch seconds, or 0. */
function stamp(item) {
  for (const key of ['created_at', 'updated_at', 'createdAt', 'created', 'updatedAt']) {
    const raw = item?.[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) return Math.floor(value);
  }
  return 0;
}

/** Drop anything that would make the signed and the sent query disagree. */
export function cleanParams(params = {}) {
  const out = {};
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) out[key] = value;
      continue;
    }
    if (typeof value === 'object') {
      if (Object.keys(value).length) out[key] = value;
      continue;
    }
    out[key] = value;
  }
  return out;
}

/** The query string the way axios serialises it: `key[]=a`, `key[sub]=v`. */
export function encodeParams(params = {}) {
  const out = [];
  const put = (k, v) => out.push(encodeURIComponent(k) + '=' + encodeURIComponent(v == null ? '' : v));
  for (const [key, value] of Object.entries(params || {})) {
    if (Array.isArray(value)) value.forEach((x) => put(key + '[]', x));
    else if (value && typeof value === 'object') {
      for (const [sub, v] of Object.entries(value)) put(key + '[' + sub + ']', v);
    } else put(key, value);
  }
  return out.join('&');
}

/** getUri as their axios instance builds it: baseURL + url + serialised params. */
export function getUri(cfg) {
  let uri = (cfg.baseURL || '') + (cfg.url || '');
  const qs = encodeParams(cfg.params || {});
  if (qs) uri += (uri.indexOf('?') >= 0 ? '&' : '?') + qs;
  return uri;
}

/** Turn the signer's URL (built against a page origin) into mangafire's. */
export function absoluteUrl(signedUrl) {
  if (!signedUrl) return '';
  if (signedUrl.startsWith(API_PATH)) return ORIGIN + signedUrl;
  try {
    const u = new URL(signedUrl, ORIGIN);
    return ORIGIN + u.pathname + u.search;
  } catch {
    return '';
  }
}

// -------------------------------------------------------------- v2 -> app

/** The poster URL of a v2 title, whatever shape `poster` has. */
export function posterOf(item) {
  const poster = item?.poster;
  if (poster && typeof poster === 'object') {
    for (const key of ['medium', 'large', 'small', 'original']) {
      const value = str(poster[key]);
      if (value) return value;
    }
    return '';
  }
  return str(poster);
}

/** A v2 title as the desktop cards and title page want it. */
export function shapeCard(item) {
  const source = item && typeof item === 'object' ? item : {};
  const tags = [];
  for (const group of [source.genres, source.themes, source.demographics]) {
    if (!Array.isArray(group)) continue;
    for (const entry of group) {
      const name = entry && typeof entry === 'object'
        ? str(entry.name) || str(entry.title)
        : str(entry);
      if (name && !tags.includes(name)) tags.push(name);
    }
  }
  const rating = str(source.rated_avg)
    || str(source.rating && typeof source.rating === 'object' ? source.rating.average : source.rating)
    || str(source.score);
  return {
    id: str(source.id) || str(source.hid),
    title: str(source.title),
    poster: posterOf(source),
    type: str(source.type),
    year: str(source.year),
    status: str(source.status),
    description: stripHtml(str(source.synopsis_html) || str(source.description)),
    rating,
    malId: str(source.mal_id ?? source.malId),
    latestChapter: str(source.latest_chapter ?? source.latestChapter),
    genres: tags,
  };
}

export function shapeList(items) {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => item && typeof item === 'object').map(shapeCard).filter((card) => card.id);
}

/** A v2 chapter list as the desktop reader wants it. */
export function shapeChapters(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const id = str(item.id);
    if (!id) continue;
    const created = stamp(item);
    out.push({
      id,
      number: str(item.number),
      name: str(item.name),
      at: date(created),
      created,
    });
  }
  return out;
}

/** v2 answers `meta.has_more`; the old `lastPage` is read if ever sent. */
export function hasMore(meta, page) {
  if (!meta || typeof meta !== 'object') return false;
  if ('has_more' in meta) return Boolean(meta.has_more);
  if ('hasMore' in meta) return Boolean(meta.hasMore);
  return page < Number(meta.lastPage ?? page);
}

/** A v2 chapter answer's image URLs, in reading order. */
export function pageUrls(body) {
  const data = body?.data ?? body ?? {};
  const pages = data.pages;
  const items = Array.isArray(pages) ? pages : (Array.isArray(pages?.items) ? pages.items : []);
  const out = [];
  for (const page of items) {
    const url = str(page?.url);
    if (url) out.push(url);
  }
  return out;
}

/** Raw page URLs as absolute loopback URLs through this server's image proxy. */
export function proxiedPages(urls, origin) {
  const base = String(origin || '').replace(/\/+$/, '');
  return urls.map((url) => ({ u: `${base}/api/manga/page?u=${encodeURIComponent(url)}` }));
}

// -------------------------------------------------------------------- signer

let signer = null;
let signerLoadedFrom = '';
let signerLoad = null;
let repairing = null;

async function importSigner(file) {
  try {
    const mod = await loadSigner(file);
    if (mod && typeof mod.a === 'function' && typeof mod.r === 'function') return mod;
  } catch (e) {
    console.warn(`manga: signer at ${file} did not load (${e?.message ?? e})`);
  }
  return null;
}

async function ensureSigner() {
  if (signer) return signer;
  if (signerLoad) return signerLoad;
  signerLoad = (async () => {
    // A repaired copy in data/ wins while it is at least as new as the
    // vendored file; a newer repository copy (a release with a re-vendored
    // signer) wins over an older stored one.
    let preferred = VENDOR_FILE;
    try {
      if (fs.existsSync(SIGNER_FILE) && fs.statSync(SIGNER_FILE).mtimeMs >= fs.statSync(VENDOR_FILE).mtimeMs) {
        preferred = SIGNER_FILE;
      }
    } catch {
      preferred = VENDOR_FILE;
    }
    let mod = await importSigner(preferred);
    if (!mod && preferred !== VENDOR_FILE) mod = await importSigner(VENDOR_FILE);
    if (!mod) throw Object.assign(new Error('the MangaFire signer could not be loaded'), { status: 502 });
    signer = mod;
    signerLoadedFrom = preferred;
    return mod;
  })();
  try {
    return await signerLoad;
  } finally {
    signerLoad = null;
  }
}

/** Fetch the live signer chunks, build and verify a new signer, store it. */
export function repairSigner({ log = () => {} } = {}) {
  if (repairing) return repairing;
  repairing = (async () => {
    const sources = await fetchSignerSources({ log });
    const chunk = sources.polyfillUrl.split('/').pop();
    const built = buildVendored(sources.runtimeSource, sources.polyfillSource, sources.build, chunk);
    const candidate = await validateCandidate(built.text);
    if (!candidate.ok) throw new Error(`new signer candidate failed: ${candidate.reason}`);
    fs.mkdirSync(path.dirname(SIGNER_FILE), { recursive: true });
    const tmp = `${SIGNER_FILE}.tmp`;
    fs.writeFileSync(tmp, built.text);
    fs.renameSync(tmp, SIGNER_FILE);
    const mod = await importSigner(SIGNER_FILE);
    if (!mod) throw new Error('the repaired signer did not load');
    signer = mod;
    signerLoadedFrom = SIGNER_FILE;
    log(`signer repaired from site build ${sources.build ?? 'unknown'} (${chunk})`);
    return true;
  })()
    .catch((e) => {
      console.warn(`manga: signer repair failed (${e?.message ?? e})`);
      return false;
    })
    .finally(() => {
      repairing = null;
    });
  return repairing;
}

/** True when a refusal is the "retired key" kind another signer could mend. */
function repairable(error) {
  if (!error) return false;
  if (error.repairable) return true;
  const status = error.status ?? 0;
  return status === 401 || status === 403 || status === 404;
}

async function mfRequest(s, apiPath, params = {}, fetchImpl = fetch) {
  const q = cleanParams(params);
  let signedCfg = null;
  let signedUrl = '';
  try {
    signedCfg = await s.a(
      {
        url: apiPath,
        method: 'get',
        params: q,
        headers: { Accept: 'application/json' },
        baseURL: API_PATH,
      },
      getUri,
    );
    signedUrl = absoluteUrl(signedCfg && signedCfg.url);
  } catch {
    signedUrl = '';
  }
  const qs = encodeParams(q);
  const url = signedUrl || ORIGIN + API_PATH + apiPath + (qs ? '?' + qs : '');

  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'user-agent': UA },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const buf = await res.arrayBuffer();
  if (!res.ok) {
    let detail = '';
    try {
      detail = new TextDecoder().decode(buf).replace(/\s+/g, ' ').trim().slice(0, 300);
    } catch {
      detail = '';
    }
    const error = new Error(`upstream HTTP ${res.status}${detail ? ': ' + detail : ''}`);
    error.status = 502;
    error.upstreamStatus = res.status;
    error.repairable =
      res.status === 401 || res.status === 403 || res.status === 404 || /key_retired|out of date/i.test(detail);
    throw error;
  }

  const headers = {};
  for (const name of ['content-type', 'x-enc', 'x-build']) {
    const value = res.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  const protectedAnswer =
    headers['x-enc'] === '1' || (headers['content-type'] || '').toLowerCase().includes('octet-stream');
  if (protectedAnswer) {
    if (!headers['x-enc']) headers['x-enc'] = '1';
    const decoded = await s.r({
      data: buf,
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
      const error = new Error('empty decrypted answer from mangafire.to');
      error.status = 502;
      throw error;
    }
    return decoded.data;
  }
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    const error = new Error('mangafire.to did not answer JSON');
    error.status = 502;
    throw error;
  }
}

/**
 * One signed GET of mangafire.to's v2 API: sign, fetch, decrypt, and when the
 * signer belongs to a retired site build, repair it from the live chunks and
 * ask once more.
 */
export async function mfGet(apiPath, params = {}, { fetchImpl = fetch, log = () => {} } = {}) {
  const s = await ensureSigner();
  try {
    return await mfRequest(s, apiPath, params, fetchImpl);
  } catch (error) {
    if (!repairable(error)) throw error;
    if (signer === s && !fetchImpl.__noRepair) {
      const ok = await repairSigner({ log });
      if (ok && signer !== s) return await mfRequest(signer, apiPath, params, fetchImpl);
    }
    throw error;
  }
}

// ------------------------------------------------------------- catalogue API

export async function mangaTrending(limit = 30, deps = {}) {
  const body = await (deps.get ?? mfGet)('/titles/top', { page: 1, limit });
  return shapeList(body?.data ?? body?.items ?? []);
}

export async function mangaSearch({ q = '', page = 1, limit = 24, type = '', status = '', genre = '' } = {}, deps = {}) {
  const params = { page, limit };
  if (q) params.keyword = q;
  else params.order = { chapter_updated_at: 'desc' };
  if (type) params.types = [type];
  if (status) params.statuses = [status];
  if (genre) params.genres_in = [genre];
  const body = await (deps.get ?? mfGet)('/titles', params);
  return {
    items: shapeList(body?.data ?? body?.items ?? []),
    page,
    hasNext: hasMore(body?.meta, page),
  };
}

export async function mangaDetail(hid, deps = {}) {
  const body = await (deps.get ?? mfGet)(`/titles/${encodeURIComponent(hid)}`, {});
  const item = body?.data ?? body ?? {};
  return shapeCard(item);
}

export async function mangaChapters(hid, deps = {}) {
  const get = deps.get ?? mfGet;
  const base = `/titles/${encodeURIComponent(hid)}/chapters`;
  const items = [];
  let page = 1;
  let more = true;
  while (more && page <= 5) {
    const body = await get(base, { sort: 'number', order: 'desc', page, limit: 200, language: 'en' });
    items.push(...(Array.isArray(body?.data) ? body.data : Array.isArray(body?.items) ? body.items : []));
    more = hasMore(body?.meta, page);
    page += 1;
  }
  if (!items.length) {
    const body = await get(base, { sort: 'number', order: 'desc', page: 1, limit: 200 });
    items.push(...(Array.isArray(body?.data) ? body.data : Array.isArray(body?.items) ? body.items : []));
  }
  return shapeChapters(items);
}

export async function mangaPages(chapterId, origin, deps = {}) {
  const body = await (deps.get ?? mfGet)(`/chapters/${encodeURIComponent(chapterId)}`, {});
  return proxiedPages(pageUrls(body), origin);
}

export async function mangaFilters(deps = {}) {
  const body = await (deps.get ?? mfGet)('/filter-options', {});
  const data = body?.data ?? body ?? {};
  const options = (list) =>
    (Array.isArray(list) ? list : []).map((entry) => ({
      value: str(entry?.value ?? entry?.id),
      label: str(entry?.label ?? entry?.name),
    }));
  return {
    types: options(data.types),
    statuses: options(data.statuses),
    genres: (Array.isArray(data.genres) ? data.genres : [])
      .map((g) => ({ value: str(g?.id), label: str(g?.name) }))
      .filter((g) => g.value && g.value !== '0' && g.label),
  };
}

// -------------------------------------------------------------------- store

function publicRow(row) {
  return {
    id: str(row.id),
    title: str(row.title),
    poster: str(row.poster),
    chapter: str(row.chapter),
    number: str(row.number),
    page: Number(row.page) || 0,
    pages: Number(row.pages) || 0,
    at: Number(row.at) || 0,
    chapters: Number(row.chapters) || 0,
    read: Number(row.read) || 0,
  };
}

/** The desktop reader's own shelf: titles, reading positions and read marks. */
export class MangaStore {
  constructor(file = DATA_FILE) {
    this.file = file;
    this.data = null;
  }

  load() {
    if (this.data) return this.data;
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      raw = null;
    }
    const titles = raw && typeof raw.titles === 'object' && raw.titles ? raw.titles : {};
    const read = raw && typeof raw.read === 'object' && raw.read ? raw.read : {};
    this.data = { titles, read };
    return this.data;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  row(id) {
    const { titles } = this.load();
    if (!id) return null;
    if (!titles[id]) titles[id] = { id, saved: false, title: '', poster: '', chapter: '', number: '', page: 0, pages: 0, at: 0, chapters: 0, read: 0 };
    return titles[id];
  }

  /** Titles the reader put on the shelf, most recently read first. */
  shelf() {
    const { titles } = this.load();
    return Object.values(titles)
      .filter((row) => row.saved)
      .map(publicRow)
      .sort((a, b) => (b.read - a.read) || (b.at - a.at));
  }

  /** Every title with a reading position, most recently read first. */
  positions() {
    const { titles } = this.load();
    return Object.values(titles)
      .filter((row) => row.chapter)
      .map(publicRow)
      .sort((a, b) => (b.read - a.read) || (b.at - a.at));
  }

  addToLibrary({ id, title = '', poster = '', at = 0, chapters = 0 } = {}) {
    if (!id) return;
    const row = this.row(id);
    row.saved = true;
    if (title) row.title = title;
    if (poster) row.poster = poster;
    const count = Number(chapters) || 0;
    if (count > 0) row.chapters = count;
    if (!row.at) row.at = Number(at) > 0 ? Number(at) : Date.now();
    this.save();
  }

  removeFromLibrary(id) {
    const { titles } = this.load();
    if (!titles[id]) return;
    titles[id].saved = false;
    this.save();
  }

  savePosition({ id, title = '', poster = '', chapter = '', number = '', page = 0, pages = 0, at = 0, quiet = false } = {}) {
    if (!id || !chapter) return;
    const row = this.row(id);
    if (title) row.title = title;
    if (poster) row.poster = poster;
    row.chapter = chapter;
    row.number = str(number);
    row.page = Math.max(0, Number(page) || 0);
    row.pages = Math.max(0, Number(pages) || 0);
    if (!quiet) row.read = Number(at) > 0 ? Number(at) : Date.now();
    this.save();
  }

  /** Remember a title's length on its row; a title not stored yet is not added. */
  setSize(id, chapters) {
    const { titles } = this.load();
    const count = Number(chapters) || 0;
    if (!id || count <= 0 || !titles[id]) return;
    titles[id].chapters = count;
    this.save();
  }

  readMarks(id) {
    const { read } = this.load();
    const list = Array.isArray(read[id]) ? read[id] : [];
    return list.map((n) => str(n).trim()).filter(Boolean);
  }

  markRead(id, numbers, { onlyIfEmpty = false } = {}) {
    if (!id) return [];
    const incoming = (Array.isArray(numbers) ? numbers : [numbers])
      .map((n) => str(n).trim())
      .filter(Boolean);
    const current = this.readMarks(id);
    if (onlyIfEmpty && current.length) return current;
    const merged = new Set(current);
    for (const number of incoming) merged.add(number);
    const list = [...merged].slice(-2000);
    this.load().read[id] = list;
    this.save();
    return list;
  }
}

let defaultStore = null;
function getStore() {
  if (!defaultStore) defaultStore = new MangaStore(DATA_FILE);
  return defaultStore;
}

// ------------------------------------------------------------------ routes

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(text);
}

/**
 * Answer `/api/manga/*` (except `/api/manga/page`, which is the image proxy in
 * server.mjs). Returns true when the request belonged to this module.
 */
export async function handleManga(url, req, res, { base = '', store = null, log = () => {} } = {}) {
  const path = url.pathname.replace(/\.json$/, '');
  if (!path.startsWith('/api/manga/') || path === '/api/manga/page') return false;

  const q = url.searchParams;
  const shelf = store ?? getStore();

  try {
    switch (path) {
      case '/api/manga/trending': {
        const limit = Math.min(60, Math.max(1, Number(q.get('limit') ?? 30) || 30));
        sendJson(res, 200, { items: await mangaTrending(limit, { log }) });
        return true;
      }
      case '/api/manga/search': {
        const limit = Math.min(100, Math.max(1, Number(q.get('limit') ?? 24) || 24));
        const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
        const result = await mangaSearch({
          q: (q.get('q') ?? '').trim(),
          page,
          limit,
          type: (q.get('type') ?? '').trim(),
          status: (q.get('status') ?? '').trim(),
          genre: (q.get('genre') ?? '').trim(),
        });
        sendJson(res, 200, result);
        return true;
      }
      case '/api/manga/title': {
        const hid = (q.get('hid') ?? '').trim();
        if (!hid) {
          sendJson(res, 400, { error: 'hid_required', message: 'hid is required' });
          return true;
        }
        sendJson(res, 200, { title: await mangaDetail(hid) });
        return true;
      }
      case '/api/manga/chapters': {
        const hid = (q.get('hid') ?? '').trim();
        if (!hid) {
          sendJson(res, 400, { error: 'hid_required', message: 'hid is required' });
          return true;
        }
        sendJson(res, 200, { chapters: await mangaChapters(hid) });
        return true;
      }
      case '/api/manga/pages': {
        const chapter = (q.get('chapter') ?? '').trim();
        if (!chapter) {
          sendJson(res, 400, { error: 'chapter_required', message: 'chapter is required' });
          return true;
        }
        sendJson(res, 200, { pages: await mangaPages(chapter, base) });
        return true;
      }
      case '/api/manga/filters': {
        sendJson(res, 200, await mangaFilters());
        return true;
      }
      case '/api/manga/library': {
        const hid = (q.get('hid') ?? '').trim();
        if (hid) {
          if (q.get('remove') === '1') shelf.removeFromLibrary(hid);
          else shelf.addToLibrary({
            id: hid,
            title: q.get('title') ?? '',
            poster: q.get('poster') ?? '',
            at: Number(q.get('at')) || 0,
            chapters: Number(q.get('chapters')) || 0,
          });
        }
        sendJson(res, 200, { items: shelf.shelf() });
        return true;
      }
      case '/api/manga/pos': {
        const hid = (q.get('hid') ?? '').trim();
        if (hid) {
          shelf.savePosition({
            id: hid,
            title: q.get('title') ?? '',
            poster: q.get('poster') ?? '',
            chapter: q.get('chapter') ?? '',
            number: q.get('number') ?? '',
            page: Number(q.get('page')) || 0,
            pages: Number(q.get('pages')) || 0,
            at: Number(q.get('at')) || 0,
            quiet: q.get('quiet') === '1',
          });
        }
        sendJson(res, 200, { items: shelf.positions() });
        return true;
      }
      case '/api/manga/size': {
        shelf.setSize((q.get('hid') ?? '').trim(), Number(q.get('chapters')) || 0);
        sendJson(res, 200, { ok: true });
        return true;
      }
      case '/api/manga/read': {
        const hid = (q.get('hid') ?? '').trim();
        if (!hid) {
          sendJson(res, 400, { error: 'hid_required', message: 'hid is required' });
          return true;
        }
        const chapter = q.get('chapter');
        const chapters = q.get('chapters');
        if (chapter !== null && chapter !== undefined) {
          shelf.markRead(hid, [chapter]);
        } else if (chapters !== null && chapters !== undefined) {
          shelf.markRead(hid, String(chapters).split(','), { onlyIfEmpty: q.get('seed') === '1' });
        }
        sendJson(res, 200, { chapters: shelf.readMarks(hid) });
        return true;
      }
      default:
        sendJson(res, 404, { error: 'not_found', pathname: url.pathname });
        return true;
    }
  } catch (error) {
    const status = Number(error?.status) || 502;
    if (status >= 500) console.warn(`manga ${path}: ${error?.message ?? error}`);
    sendJson(res, status, { error: 'upstream', message: String(error?.message ?? error) });
    return true;
  }
}
