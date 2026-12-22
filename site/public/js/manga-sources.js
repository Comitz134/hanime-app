// manga-sources.js — Keiyoushi manga sources for the website.
//
// Keiyoushi's repository holds Android extensions (APKs/JARs), which a browser
// cannot run. The site uses the Keiyoushi web port (Tsuyoushi), a repository
// of the same extensions compiled to browser JavaScript bundles. Each bundle
// exports `__tsuyoushi.create(host, meta)` and asks the host for fetch, cheerio
// and optional image composition. The host here sends every source request
// through the Worker (/api/manga/proxy), keeps cookies per source and turns
// chapters into the same shapes the MangaFire reader already uses.
//
// Repositories use the `mangareader-kei/1` index format:
//   { format, name, extensions: [{ id, pkg, name, lang, baseUrl, bundle, ... }] }

import { load as cheerioLoad } from './cheerio.js';

export const MANGA_REPO_FORMAT = 'mangareader-kei/1';

/** The repository every browser gets without adding anything. */
export const SEED_MANGA_REPO = {
  url: 'https://kirielios.github.io/tsuyoushi/index.json',
  name: 'Keiyoushi (web port)',
};

const REPOS_KEY = 'sekai:web:manga-repos:v1';
const ENABLED_KEY = 'sekai:web:manga-sources:v1';
const DEFAULT_KEY = 'sekai:web:manga-default:v1';
const ONBOARDING_KEY = 'sekai:web:manga-onboarding:v1';
const SOURCES_AT_KEY = 'sekai:web:manga-sources-at:v1';
const PREFS_PREFIX = 'sekai:web:manga-prefs:v1:';

/** The sentinel id for MangaFire, the catalogue that needs no web source. */
export const MANGAFIRE_SOURCE_ID = 'mangafire';
// MangaDex and MangaPill work without any account or extra setup, so the site
// starts with two sources that can load pages on a first visit. Everything
// else stays off until the reader picks it in Settings -> Manga sources.
const DEFAULT_ENABLED = ['kei:all.mangadex:en', 'kei:en.mangapill:en'];

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
// What a browser sends for a page load. Extension bundles often set only
// origin, referer and user-agent; some sites (Asura Scans) answer a missing or
// `*/*` Accept with a Cloudflare challenge instead of the page.
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
const CALL_TIMEOUT_MS = 35_000;

/* ------------------------------------------------------------------ storage */

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw);
    return value === null || value === undefined ? fallback : value;
  } catch (e) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // Private mode or a full quota: the page keeps working from memory.
  }
}

function emitChange() {
  try {
    window.dispatchEvent(new CustomEvent('sekai:manga-sources'));
  } catch (e) {
    // no window (tests): nothing to announce
  }
}

function apiUrl(path) {
  const origin = typeof location !== 'undefined' && location.origin && location.origin !== 'null'
    ? location.origin
    : '';
  return origin ? origin + path : path;
}

/* ------------------------------------------------------------------ base64 */

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function utf8ToBase64(text) {
  return bytesToBase64(new TextEncoder().encode(String(text)));
}

function base64UrlEncode(text) {
  return bytesToBase64(new TextEncoder().encode(String(text)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(value) {
  let b = String(value).replace(/-/g, '+').replace(/_/g, '/');
  while (b.length % 4) b += '=';
  const binary = atob(b);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* ------------------------------------------------------------- source ids */

/** A source-aware title id: `ext.<base64url(sourceId)>.<base64url(mangaUrl)>`. */
export function encodeExtMangaId(sourceId, mangaUrl) {
  return `ext.${base64UrlEncode(sourceId)}.${base64UrlEncode(mangaUrl)}`;
}

export function parseExtMangaId(id) {
  const value = String(id || '');
  const m = /^ext\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(value);
  if (!m) return null;
  try {
    const sourceId = base64UrlDecode(m[1]);
    const mangaUrl = base64UrlDecode(m[2]);
    return sourceId && mangaUrl ? { sourceId, mangaUrl } : null;
  } catch (e) {
    return null;
  }
}

export function isExtMangaId(id) {
  return parseExtMangaId(id) !== null;
}

/* ------------------------------------------------------------ repositories */

function normalizeRepoUrl(input) {
  let value = String(input || '').trim();
  if (!value) throw new Error('Enter a repository URL.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  let parsed;
  try {
    parsed = new URL(value);
  } catch (e) {
    throw new Error('That does not look like a valid URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('The repository URL must start with https://');
  }
  return parsed.href;
}

function formatError(url) {
  if (/keiyoushi|\.pb(\?|$)|index\.min\.json/i.test(String(url))) {
    return new Error(
      "Keiyoushi's own repository lists Android extensions, which cannot run on a website. "
      + 'Use the Keiyoushi web port (Tsuyoushi) that is already in the list.',
    );
  }
  return new Error(
    `This is not a browser manga repository (${MANGA_REPO_FORMAT}). `
    + 'Add an index.json in the mangareader-kei/1 format.',
  );
}

function readAddedRepos() {
  const list = readJson(REPOS_KEY, []);
  return Array.isArray(list) ? list.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)) : [];
}

const repoCache = new Map();
const sourceIndex = new Map();
const sourceCache = new Map();

/** Load and validate one mangareader-kei/1 index. */
export async function loadMangaRepo(url, { refresh = false } = {}) {
  const clean = normalizeRepoUrl(url);
  if (!refresh && repoCache.has(clean)) return repoCache.get(clean);
  const pending = (async () => {
    const res = await fetch(apiUrl(`/api/manga/file?u=${encodeURIComponent(clean)}`), {
      headers: { Accept: 'application/json, text/plain, */*' },
    });
    if (!res.ok) {
      throw new Error(res.status === 404
        ? 'Repository index was not found.'
        : `Repository index failed (HTTP ${res.status}).`);
    }
    let data;
    try {
      data = await res.json();
    } catch (e) {
      throw formatError(clean);
    }
    if (!data || data.format !== MANGA_REPO_FORMAT || !Array.isArray(data.extensions)) {
      throw formatError(clean);
    }
    const base = new URL(clean);
    const extensions = data.extensions
      .filter((e) => e && e.id && e.pkg && e.name && e.bundle && e.kind !== 'anime')
      .map((e) => ({
        ...e,
        lang: e.lang || 'all',
        repository: clean,
        bundleUrl: new URL(e.bundle, base).href,
        iconUrl: e.icon ? new URL(e.icon, base).href : '',
      }));
    return {
      url: clean,
      name: typeof data.name === 'string' && data.name ? data.name : base.hostname,
      format: data.format,
      extensions,
    };
  })();
  repoCache.set(clean, pending);
  pending.catch(() => {
    if (repoCache.get(clean) === pending) repoCache.delete(clean);
  });
  return pending;
}

function indexRepo(repo) {
  for (const entry of repo.extensions) sourceIndex.set(entry.id, entry);
}

/** Every seeded or added repository with its extensions and enabled count. */
export async function mangaRepositories() {
  const added = readAddedRepos();
  const urls = [SEED_MANGA_REPO.url, ...added.filter((u) => u !== SEED_MANGA_REPO.url)];
  return Promise.all(urls.map(async (url) => {
    const seeded = url === SEED_MANGA_REPO.url;
    try {
      const repo = await loadMangaRepo(url);
      indexRepo(repo);
      const enabled = repo.extensions.filter((e) => enabledSourceIds().includes(e.id)).length;
      return {
        url,
        name: seeded ? SEED_MANGA_REPO.name : repo.name,
        seeded,
        count: repo.extensions.length,
        enabled,
        extensions: repo.extensions,
        error: '',
      };
    } catch (e) {
      return {
        url,
        name: seeded ? SEED_MANGA_REPO.name : url,
        seeded,
        count: 0,
        enabled: 0,
        extensions: [],
        error: (e && e.message) || 'Could not load this repository.',
      };
    }
  }));
}

async function ensureIndexes() {
  const added = readAddedRepos();
  const urls = [SEED_MANGA_REPO.url, ...added.filter((u) => u !== SEED_MANGA_REPO.url)];
  await Promise.all(urls.map(async (url) => {
    try {
      indexRepo(await loadMangaRepo(url));
    } catch (e) {
      // A broken optional repository must not take the seeded one down.
    }
  }));
}

/** Add a repository after checking that its index is readable. */
export async function addMangaRepo(input) {
  const url = normalizeRepoUrl(input);
  if (url === SEED_MANGA_REPO.url) return loadMangaRepo(url);
  const repo = await loadMangaRepo(url, { refresh: true });
  indexRepo(repo);
  const list = readAddedRepos();
  if (!list.includes(url)) list.push(url);
  writeJson(REPOS_KEY, list);
  emitChange();
  return repo;
}

/** Remove an added repository and switch off the sources it provided. */
export function removeMangaRepo(url) {
  const clean = normalizeRepoUrl(url);
  const list = readAddedRepos();
  const added = list.filter((u) => u !== clean);
  writeJson(REPOS_KEY, added);
  const repoPromise = repoCache.get(clean);
  if (repoPromise) {
    repoPromise.then((repo) => {
      const drop = new Set(repo.extensions.map((e) => e.id));
      const kept = enabledSourceIds().filter((id) => !drop.has(id));
      writeJson(ENABLED_KEY, kept);
      if (drop.has(defaultSourceId())) writeJson(DEFAULT_KEY, '');
      for (const id of drop) {
        sourceIndex.delete(id);
        sourceCache.delete(id);
      }
      emitChange();
    }).catch(() => {});
    repoCache.delete(clean);
  }
  emitChange();
}

/* --------------------------------------------------------------- enablement */

export function enabledSourceIds() {
  const stored = readJson(ENABLED_KEY, null);
  if (Array.isArray(stored)) return stored.filter((id) => typeof id === 'string');
  return DEFAULT_ENABLED.slice();
}

export function isSourceEnabled(id) {
  return enabledSourceIds().includes(id);
}

export function setSourceEnabled(id, on) {
  const current = enabledSourceIds();
  const has = current.includes(id);
  if (on && !has) current.push(id);
  if (!on && has) {
    const at = current.indexOf(id);
    current.splice(at, 1);
    if (defaultSourceId() === id) writeJson(DEFAULT_KEY, '');
  }
  writeJson(ENABLED_KEY, current);
  touchSourceSetup();
  emitChange();
}

/** The source id the reader picked as default, or MANGAFIRE_SOURCE_ID. */
export function defaultSourceId() {
  const stored = readJson(DEFAULT_KEY, '');
  return typeof stored === 'string' && stored ? stored : MANGAFIRE_SOURCE_ID;
}

/** Set the default catalogue. MangaFire is stored as the absence of a web source. */
export function setDefaultSource(id) {
  const value = String(id || '').trim();
  writeJson(DEFAULT_KEY, value && value !== MANGAFIRE_SOURCE_ID ? value : '');
  touchSourceSetup();
  emitChange();
}

/** Stamp a setup change made in this browser, so the account keeps the newer one. */
function touchSourceSetup() {
  writeJson(SOURCES_AT_KEY, Date.now());
}

/**
 * The manga source setup for the account blob: which sources are on, the
 * default, and when it last changed here. Same shape and ids as the phone's
 * (MangaSourcesSync.kt): "mangafire" or "kei:<package>:<lang>".
 */
export function sourceSetup() {
  const at = Number(readJson(SOURCES_AT_KEY, 0)) || 0;
  return { default: defaultSourceId(), enabled: enabledSourceIds(), at };
}

/**
 * Take the account's setup: the listed sources on, every other one off, the
 * default when it is known. `at` comes from the account so the next push
 * sees the same setup and leaves it alone.
 */
export function applySourceSetup(setup) {
  if (!setup || typeof setup !== 'object') return;
  const enabled = Array.isArray(setup.enabled)
    ? setup.enabled.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())
    : [];
  const picked = typeof setup.default === 'string' ? setup.default.trim() : '';
  const def = picked && picked !== MANGAFIRE_SOURCE_ID && enabled.includes(picked) ? picked : '';
  writeJson(ENABLED_KEY, enabled);
  writeJson(DEFAULT_KEY, def);
  writeJson(SOURCES_AT_KEY, Number(setup.at) || Date.now());
  markMangaOnboardingSeen();
  emitChange();
}

/** True until the first-run manga setup popup has been shown in this browser. */
export function mangaOnboardingSeen() {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch (e) {
    // Storage blocked: do not show the popup on every page load.
    return true;
  }
}

/** Mark the first-run manga setup popup as seen, so it shows only once. */
export function markMangaOnboardingSeen() {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1');
  } catch (e) {
    // Storage blocked: the popup ran once for this page load.
  }
}

/**
 * The enabled web source that is the default, or null when MangaFire is the
 * default (or the chosen source has been turned off since).
 */
export async function defaultSource() {
  const id = defaultSourceId();
  if (id === MANGAFIRE_SOURCE_ID) return null;
  const entries = await enabledSources();
  return entries.find((entry) => entry.id === id) || null;
}

/** The entry behind a source id, if any loaded repository has it. */
export async function sourceById(id) {
  await ensureIndexes();
  return sourceIndex.get(String(id || '')) || null;
}

/** Every switched-on source, in the order they were enabled. */
export async function enabledSources() {
  await ensureIndexes();
  return enabledSourceIds().map((id) => sourceIndex.get(id)).filter(Boolean);
}

/* --------------------------------------------------------------------- host */

function resolveEntry(entryOrId) {
  if (entryOrId && typeof entryOrId === 'object' && entryOrId.id) return Promise.resolve(entryOrId);
  return sourceById(entryOrId).then((entry) => {
    if (!entry) throw new Error('This manga source is not in your repositories. Add or enable it in Settings -> Manga sources.');
    return entry;
  });
}

function cookieJarAdd(jar, host, setCookies) {
  for (const raw of Array.isArray(setCookies) ? setCookies : []) {
    const pair = String(raw || '').split(';')[0];
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    if (!jar.has(host)) jar.set(host, new Map());
    jar.get(host).set(name, value);
  }
}

function makeHostImage() {
  async function bitmap(bytes) {
    if (typeof createImageBitmap !== 'function') throw new Error('Image decoding is not available in this browser.');
    return createImageBitmap(new Blob([bytes]));
  }
  return {
    async size(bytes) {
      const bmp = await bitmap(bytes);
      const out = { width: bmp.width, height: bmp.height };
      if (typeof bmp.close === 'function') bmp.close();
      return out;
    },
    async compose({ width, height, format = 'jpeg', quality = 90, layers = [] }) {
      let canvas;
      if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(width, height);
      else {
        canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
      if (format === 'jpeg') {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);
      }
      for (const layer of layers) {
        const bmp = await bitmap(layer.bytes);
        const sw = Number(layer.sw) || bmp.width;
        const sh = Number(layer.sh) || bmp.height;
        const sx = Number(layer.sx) || 0;
        const sy = Number(layer.sy) || 0;
        const dx = Number(layer.dx) || 0;
        const dy = Number(layer.dy) || 0;
        const turns = (((Number(layer.rotate) || 0) % 4) + 4) % 4;
        const fw = turns % 2 ? sh : sw;
        const fh = turns % 2 ? sw : sh;
        ctx.save();
        ctx.translate(dx + fw / 2, dy + fh / 2);
        if (layer.flip) ctx.scale(-1, 1);
        ctx.rotate(-turns * Math.PI / 2);
        ctx.drawImage(bmp, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
        ctx.restore();
        if (typeof bmp.close === 'function') bmp.close();
      }
      const type = format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
      let blob;
      if (typeof canvas.convertToBlob === 'function') {
        blob = await canvas.convertToBlob({ type, quality: Math.min(1, Math.max(0.1, Number(quality) / 100 || 0.9)) });
      } else {
        blob = await new Promise((resolve, reject) => {
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image.'))), type, quality / 100);
        });
      }
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}

function makeHost(entry) {
  const cookieJar = new Map();
  const prefsKey = PREFS_PREFIX + entry.id;
  let prefs = readJson(prefsKey, {});
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) prefs = {};

  return {
    userAgent: USER_AGENT,
    load: cheerioLoad,
    image: makeHostImage(),
    prefs: {
      get(key) {
        return prefs[key];
      },
      set(key, value) {
        prefs = { ...prefs, [key]: value };
        writeJson(prefsKey, prefs);
      },
    },
    async fetch(url, init = {}) {
      let target;
      try {
        target = new URL(String(url), entry.baseUrl);
      } catch (e) {
        throw new Error(`Bad source URL: ${url}`);
      }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        throw new Error(`Blocked source URL: ${target.protocol}`);
      }
      const method = String(init.method || 'GET').toUpperCase();
      const headers = {};
      for (const [name, value] of Object.entries(init.headers || {})) {
        if (value !== undefined && value !== null) headers[String(name)] = String(value);
      }
      const hasAccept = Object.keys(headers).some((name) => name.toLowerCase() === 'accept');
      const hostName = target.hostname;
      const jar = cookieJar.get(hostName);
      const hasCookieHeader = Object.keys(headers).some((name) => name.toLowerCase() === 'cookie');
      const jarCookie = () => (jar && jar.size ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : '');
      if (jar && jar.size && !hasCookieHeader) headers.cookie = jarCookie();
      let body = '';
      if (init.body !== undefined && init.body !== null && method !== 'GET' && method !== 'HEAD') {
        if (typeof init.body === 'string') body = utf8ToBase64(init.body);
        else if (init.body instanceof Uint8Array) body = bytesToBase64(init.body);
        else if (init.body instanceof ArrayBuffer) body = bytesToBase64(new Uint8Array(init.body));
        else body = utf8ToBase64(String(init.body));
      }
      const post = async (sendHeaders) => {
        const res = await fetch(apiUrl('/api/manga/proxy'), {
          method: 'POST',
          headers: { 'content-type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ url: target.href, method, headers: sendHeaders, body }),
        });
        let data = null;
        try {
          data = await res.json();
        } catch (e) {
          data = null;
        }
        if (!res.ok || !data || typeof data.status !== 'number') {
          throw new Error((data && data.message) || `Source request failed (HTTP ${res.status}).`);
        }
        return data;
      };
      const finalUrlOf = (data) => data.url || target.href;
      const finalHostOf = (data) => {
        try {
          return new URL(finalUrlOf(data)).hostname;
        } catch (e) {
          return hostName;
        }
      };
      let data = await post(headers);
      let bytes = base64ToBytes(data.body);
      if (method === 'GET' && !hasAccept && isChallengeAnswer(data, bytes)) {
        // Cloudflare challenges a page request that has no browser Accept
        // header (Asura Scans does). Retry once as a browser page load; the
        // challenge's cookies (__cf_bm and friends) go with the retry.
        cookieJarAdd(cookieJar, finalHostOf(data), data.setCookies);
        const retryHeaders = { ...headers, accept: BROWSER_ACCEPT };
        if (!hasCookieHeader && jarCookie()) retryHeaders.cookie = jarCookie();
        data = await post(retryHeaders);
        bytes = base64ToBytes(data.body);
      }
      const finalUrl = finalUrlOf(data);
      cookieJarAdd(cookieJar, finalHostOf(data), data.setCookies);
      const outHeaders = {};
      for (const [name, value] of Object.entries(data.headers || {})) outHeaders[String(name).toLowerCase()] = value;
      return {
        status: data.status,
        url: finalUrl,
        headers: outHeaders,
        setCookies: Array.isArray(data.setCookies) ? data.setCookies : [],
        body: bytes,
      };
    },
  };
}

/** True when an answer is Cloudflare's bot challenge page, not the site's own page. */
function isChallengeAnswer(data, bytes) {
  const status = Number(data && data.status) || 0;
  if (status !== 403 && status !== 503) return false;
  const type = String((data && data.headers && data.headers['content-type']) || '').toLowerCase();
  if (type && !type.includes('text/html')) return false;
  let head = '';
  try {
    head = new TextDecoder().decode(bytes.subarray(0, 4096));
  } catch (e) {
    head = '';
  }
  return /Just a moment|challenge-platform|cf-chl|Attention Required/i.test(head);
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Load, start and cache one source bundle. */
export async function getMangaSource(entryOrId) {
  const entry = await resolveEntry(entryOrId);
  if (sourceCache.has(entry.id)) return sourceCache.get(entry.id);
  const pending = (async () => {
    const res = await fetch(apiUrl(`/api/manga/file?u=${encodeURIComponent(entry.bundleUrl)}`), {
      headers: { Accept: 'text/javascript, application/javascript, */*' },
    });
    if (!res.ok) throw new Error(`Could not load ${entry.name} (HTTP ${res.status}).`);
    const code = await res.text();
    let mod;
    try {
      mod = new Function(`${code}\nreturn __tsuyoushi;`)();
    } catch (e) {
      throw new Error(`${entry.name} could not start: ${(e && e.message) || 'bad bundle'}`);
    }
    if (!mod || typeof mod.create !== 'function') throw new Error(`${entry.name} is not a valid web extension.`);
    return mod.create(makeHost(entry), entry);
  })();
  sourceCache.set(entry.id, pending);
  pending.catch(() => {
    if (sourceCache.get(entry.id) === pending) sourceCache.delete(entry.id);
  });
  return pending;
}

/* ------------------------------------------------------------------- shapes */

function absolute(url, base) {
  try {
    return new URL(String(url || ''), base).href;
  } catch (e) {
    return String(url || base || '');
  }
}

/** Image link through the Worker, with the source site as Referer. */
export function proxiedMangaImage(url, ref = '') {
  const value = String(url || '');
  if (!value) return '';
  if (/^(data|blob):/i.test(value)) return value;
  let out = `/api/manga/img?u=${encodeURIComponent(value)}`;
  if (ref) out += `&ref=${encodeURIComponent(ref)}`;
  const origin = typeof location !== 'undefined' && location.origin && location.origin !== 'null'
    ? location.origin
    : '';
  return origin ? origin + out : out;
}

const STATUS_TEXT = {
  0: '',
  1: 'Ongoing',
  2: 'Completed',
  3: 'Licensed',
  4: 'Publishing finished',
  5: 'Cancelled',
  6: 'On hiatus',
};

function splitList(value) {
  return String(value || '')
    .split(/\s*,\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function shapeCard(entry, manga) {
  const id = encodeExtMangaId(entry.id, manga.url);
  const coverRaw = manga.thumbnail_url ? absolute(manga.thumbnail_url, entry.baseUrl) : '';
  const cover = coverRaw ? proxiedMangaImage(coverRaw, entry.baseUrl) : '';
  return {
    hid: id,
    id,
    title: manga.title || 'Untitled',
    type: '',
    year: '',
    latestChapter: '',
    poster: cover ? { medium: cover, large: cover, small: cover } : {},
    sourceId: entry.id,
    sourceName: entry.name,
    sourceLang: entry.lang,
    rawUrl: manga.url,
  };
}

function chapterNumber(ch) {
  if (Number.isFinite(ch.chapter_number) && ch.chapter_number > -1) return String(ch.chapter_number);
  const text = [ch.name, ch.url].filter(Boolean).join(' ');
  let m = /(?:chapter|ch\.?)\s*#?\s*([0-9]+(?:\.[0-9]+)?)/i.exec(text);
  if (!m) m = /([0-9]+(?:\.[0-9]+)?)\s*$/.exec(String(ch.name || '').trim());
  return m ? m[1] : '';
}

/* --------------------------------------------------------------- operations */

/** Popular titles of one source, shaped as manga cards. */
export async function extPopular(entryOrId, page = 1) {
  const entry = await resolveEntry(entryOrId);
  const source = await getMangaSource(entry);
  const n = Math.max(1, Number(page) | 0 || 1);
  const result = await withTimeout(
    source.getPopularManga(n),
    CALL_TIMEOUT_MS,
    `${entry.name} popular`,
  );
  const items = (result && result.mangas ? result.mangas : [])
    .filter((m) => m && m.url)
    .map((m) => shapeCard(entry, m));
  return { items, hasNext: !!(result && result.hasNext) };
}

/** Keyword search on one source, shaped as manga cards. */
export async function extSearch(entryOrId, query, page = 1) {
  const entry = await resolveEntry(entryOrId);
  const source = await getMangaSource(entry);
  const n = Math.max(1, Number(page) | 0 || 1);
  let filters = [];
  if (typeof source.getFilterList === 'function') {
    try {
      filters = source.getFilterList(null);
    } catch (e) {
      filters = [];
    }
  }
  const result = await withTimeout(
    source.getSearchManga(n, String(query || ''), filters || []),
    CALL_TIMEOUT_MS,
    `${entry.name} search`,
  );
  const items = (result && result.mangas ? result.mangas : [])
    .filter((m) => m && m.url)
    .map((m) => shapeCard(entry, m));
  return { items, hasNext: !!(result && result.hasNext) };
}

/**
 * A manga reference shaped like an extension's own SManga. Sources keep data
 * in `memo` (Asura Scans reads `memo.slug` first), so it must be an object even
 * when empty; an omitted `memo` throws inside the bundle.
 */
function smangaRef(url, title = '') {
  return {
    url: String(url || ''),
    title: String(title || ''),
    status: 0,
    initialized: false,
    memo: {},
  };
}

/** Details and chapter list for one title, in the website's manga shapes. */
export async function extMangaTitle(entryOrId, mangaUrl, titleHint = '') {
  const entry = await resolveEntry(entryOrId);
  const source = await getMangaSource(entry);
  const hint = String(titleHint || '').trim();
  const result = await withTimeout(
    source.fetchMangaUpdate(smangaRef(mangaUrl, hint), [], true, true),
    CALL_TIMEOUT_MS,
    `${entry.name} title`,
  );
  const manga = (result && result.manga) || {};
  const title = manga.title || hint || 'Untitled';
  const coverRaw = manga.thumbnail_url ? absolute(manga.thumbnail_url, entry.baseUrl) : '';
  const cover = coverRaw ? proxiedMangaImage(coverRaw, entry.baseUrl) : '';
  const chapters = ((result && result.chapters) || [])
    .filter((ch) => ch && (ch.url || ch.name))
    .map((ch, i) => ({
      id: String(ch.url || ch.name || i),
      number: chapterNumber(ch),
      name: ch.name || '',
      createdAt: Math.floor((Number(ch.date_upload) || 0) / 1000),
      raw: ch,
    }));
  const id = encodeExtMangaId(entry.id, mangaUrl);
  const details = {
    hid: id,
    id,
    title,
    description: manga.description || '',
    synopsisHtml: manga.description || '',
    genres: splitList(manga.genre).map((name) => ({ name })),
    authors: splitList(manga.author),
    artists: splitList(manga.artist),
    status: STATUS_TEXT[manga.status] || '',
    type: '',
    year: '',
    rating: null,
    latestChapter: '',
    poster: cover ? { medium: cover, large: cover } : {},
    sourceId: entry.id,
    sourceName: entry.name,
    sourceLang: entry.lang,
    sourceBaseUrl: entry.baseUrl,
    mangaUrl,
    sourceHref: absolute(mangaUrl, entry.baseUrl),
  };
  return { details, chapters, entry };
}

/** Page list of one chapter. */
export async function extPages(entryOrId, chapter) {
  const entry = await resolveEntry(entryOrId);
  const source = await getMangaSource(entry);
  const raw = chapter && chapter.raw ? chapter.raw : chapter;
  const list = await withTimeout(
    source.getPageList(raw || {}),
    CALL_TIMEOUT_MS,
    `${entry.name} pages`,
  );
  return (Array.isArray(list) ? list : []).filter((p) => p && (p.imageUrl || p.url));
}

/** Decoded bytes and content type of one page, with the source's headers. */
export async function extPageImage(entryOrId, page) {
  const entry = await resolveEntry(entryOrId);
  const source = await getMangaSource(entry);
  let target = page;
  if (!target.imageUrl && typeof source.getImageUrl === 'function') {
    target = { ...target, imageUrl: await withTimeout(source.getImageUrl(target), CALL_TIMEOUT_MS, `${entry.name} image link`) };
  }
  const res = await withTimeout(source.getImage(target), CALL_TIMEOUT_MS, `${entry.name} page`);
  if (!res || Number(res.code) !== 200) throw new Error(`Page request failed (HTTP ${res && res.code ? res.code : 'error'}).`);
  const bytes = await res.bytes();
  if (!bytes || !bytes.length) throw new Error('The source returned an empty page.');
  const type = String(res.header('content-type') || '').split(';')[0].trim().toLowerCase() || 'image/jpeg';
  return { bytes, type };
}

/** Link to a chapter on the source's own site, when its URL is known. */
export function extChapterSourceHref(entry, chapter) {
  if (!entry) return '';
  const raw = chapter && chapter.raw ? chapter.raw : chapter;
  const link = raw && (raw.url || raw.id);
  if (!link) return entry.baseUrl || '';
  const value = String(link);
  if (/^https?:\/\//i.test(value)) return value;
  return absolute(value, entry.baseUrl);
}

/* ------------------------------------------------- MangaFire -> other source */

function normTitle(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function titleScore(query, title) {
  if (!query || !title) return 0;
  if (query === title) return 3;
  if (title.startsWith(query) || query.startsWith(title)) {
    return Math.min(query.length, title.length) >= 4 ? 2 : 0;
  }
  if (query.length >= 4 && (title.includes(query) || query.includes(title))) return 1.5;
  const words = query.split(' ').filter((w) => w.length > 2);
  if (words.length >= 2) {
    const have = new Set(title.split(' '));
    const hits = words.filter((w) => have.has(w)).length;
    if (hits / words.length >= 0.75) return 1;
  }
  return 0;
}

/**
 * Find a title on the other enabled sources (used when MangaFire's own pages
 * cannot load). Returns the best matches, exact or close titles first.
 */
export async function findMangaOnSources(title) {
  const query = String(title || '').trim();
  if (!query) return [];
  const sources = await enabledSources();
  if (!sources.length) return [];
  const needle = normTitle(query);
  const groups = await Promise.all(sources.map(async (entry) => {
    try {
      const result = await extSearch(entry, query, 1);
      return result.items
        .map((item) => ({ entry, item, score: titleScore(needle, normTitle(item.title)) }))
        .filter((row) => row.score > 0);
    } catch (e) {
      return [];
    }
  }));
  return groups
    .flat()
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ entry, item }) => ({
      sourceId: entry.id,
      sourceName: entry.name,
      title: item.title,
      id: item.hid,
      href: `/manga/${encodeURIComponent(item.hid)}?title=${encodeURIComponent(item.title)}`,
    }));
}
