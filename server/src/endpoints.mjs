// Live endpoints for the anime and film sources, kept in one small JSON file
// so the next host move needs an edit to that file, not an app build:
//
//   https://raw.githubusercontent.com/Comitz134/hanime-app/main/config/endpoints.json
//
// Every client ships the same values as its defaults (the ones below). The
// server fetches the remote copy when it starts and every six hours after,
// keeps the last good answer on disk, and merges it over the defaults: a field
// that is missing, is not an https URL, or a door without a usable template is
// ignored in favour of the default. A broken file can only leave the app as
// it was.
//
// The website Worker mirrors mergeEndpoints in site/worker.js, and the phone
// mirrors it in Endpoints.java; the three copies must agree on the shape.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const ENDPOINTS_URL = process.env.HANIME_ENDPOINTS_URL
  ?? 'https://raw.githubusercontent.com/Comitz134/hanime-app/main/config/endpoints.json';
export const ENDPOINTS_REFRESH_MS = 6 * 3600_000;

/** The same values as config/endpoints.json at the time of this release. */
export const DEFAULT_ENDPOINTS = {
  updated: '2026-12-22',
  lunarx: { api: 'https://api.lunarx.cz', referer: 'https://lunarx.lol/' },
  flixcloud: { origin: 'https://flixcloud.cc', referer: 'https://flixcloud.cc/' },
  vixsrc: { origin: 'https://vixsrc.to' },
  filmDoors: [
    {
      id: 'orion', label: 'Orion',
      movie: 'https://player.cinehd.tw/embed/movie/{id}?autoplay=1',
      tv: 'https://player.cinehd.tw/embed/tv/{id}/{season}/{episode}?autoplay=1',
    },
    {
      id: 'max', label: 'Max',
      movie: 'https://ythd.org/embed/{id}',
      tv: 'https://ythd.org/embed/{id}/{season}-{episode}',
    },
    {
      id: 'vidpro', label: 'Vidpro',
      movie: 'https://vixsrc.to/movie/{id}',
      tv: 'https://vixsrc.to/tv/{id}/{season}/{episode}',
    },
    {
      id: 'v2', label: 'V2',
      movie: 'https://player2.vidplus.pro/embed/movie/{id}?autoplay=true',
      tv: 'https://player2.vidplus.pro/embed/tv/{id}/{season}/{episode}',
    },
    {
      id: 'premium', label: 'Premium',
      movie: 'https://player.vidplus.pro/embed/movie/{id}?autoplay=true&download=true',
      tv: 'https://player.vidplus.pro/embed/tv/{id}/{season}/{episode}',
    },
    {
      id: '4k', label: '4K',
      movie: 'https://player.videasy.to/movie/{id}',
      tv: 'https://player.videasy.to/tv/{id}/{season}/{episode}',
    },
    {
      id: 'vidfast', label: 'Vidfast',
      movie: 'https://vidfast.vc/movie/{id}?autoplay=true',
      tv: 'https://vidfast.vc/tv/{id}/{season}/{episode}?autoplay=true',
    },
  ],
};

const HTTPS = /^https:\/\/[^\s"'<>]+$/;

function cleanUrl(value, stripSlash = false) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!HTTPS.test(text)) return null;
  try {
    new URL(text);
  } catch {
    return null;
  }
  return stripSlash ? text.replace(/\/+$/, '') : text;
}

function cleanDoor(door) {
  if (!door || typeof door !== 'object') return null;
  const id = typeof door.id === 'string' ? door.id.trim().toLowerCase() : '';
  const movie = cleanUrl(door.movie);
  const tv = cleanUrl(door.tv);
  if (!id || !movie || !tv) return null;
  if (!movie.includes('{id}') || !tv.includes('{id}')) return null;
  const label = typeof door.label === 'string' && door.label.trim() ? door.label.trim() : id;
  return { id, label, movie, tv };
}

/**
 * Merge a remote answer over the bundled defaults. Never throws: anything
 * unreadable keeps its default.
 */
export function mergeEndpoints(remote) {
  const out = {
    updated: DEFAULT_ENDPOINTS.updated,
    lunarx: { ...DEFAULT_ENDPOINTS.lunarx },
    flixcloud: { ...DEFAULT_ENDPOINTS.flixcloud },
    vixsrc: { ...DEFAULT_ENDPOINTS.vixsrc },
    filmDoors: DEFAULT_ENDPOINTS.filmDoors,
  };
  if (!remote || typeof remote !== 'object') return out;
  if (typeof remote.updated === 'string' && remote.updated.trim()) out.updated = remote.updated.trim();
  out.lunarx.api = cleanUrl(remote.lunarx?.api, true) ?? out.lunarx.api;
  out.lunarx.referer = cleanUrl(remote.lunarx?.referer) ?? out.lunarx.referer;
  out.flixcloud.origin = cleanUrl(remote.flixcloud?.origin, true) ?? out.flixcloud.origin;
  out.flixcloud.referer = cleanUrl(remote.flixcloud?.referer) ?? out.flixcloud.referer;
  out.vixsrc.origin = cleanUrl(remote.vixsrc?.origin, true) ?? out.vixsrc.origin;
  if (Array.isArray(remote.filmDoors)) {
    const doors = remote.filmDoors.map(cleanDoor).filter(Boolean);
    if (doors.length > 0) out.filmDoors = doors;
  }
  return out;
}

/** Where the last good remote answer is kept between runs. */
export const CACHE_FILE = process.env.HANIME_ENDPOINTS_CACHE
  ?? path.resolve(HERE, '../data/endpoints.json');

let current = null;

/** The endpoints in force: the cached remote answer, or the bundled defaults. */
export function endpoints() {
  if (!current) {
    let cached = null;
    try {
      cached = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))?.config ?? null;
    } catch {
      // No cache yet: the bundled values hold.
    }
    current = cached ? mergeEndpoints(cached) : DEFAULT_ENDPOINTS;
  }
  return current;
}

let pending = null;

/**
 * Fetch the remote file now. Single-flight; the answer is validated, kept in
 * memory and written to the cache file. Rejects (and changes nothing) when the
 * file cannot be read or the network is down.
 */
export function refreshEndpoints(url = ENDPOINTS_URL, cacheFile = CACHE_FILE) {
  if (pending) return pending;
  pending = (async () => {
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'hanime-app-endpoints' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`endpoints answered HTTP ${res.status}`);
      const merged = mergeEndpoints(await res.json());
      current = merged;
      try {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify({ fetchedAt: Date.now(), config: merged }));
      } catch {
        // A read-only data directory: memory is enough for this run.
      }
      return merged;
    } finally {
      pending = null;
    }
  })();
  return pending;
}
