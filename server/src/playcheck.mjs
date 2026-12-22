// Does a resolved stream actually play, and which provider played last?
//
// A provider can resolve — hand over a master playlist URL — and still fail in
// the player: the playlist answers 403 to this network, the variant is gone, or
// the first segment is dead. The picker walked that source first and the reader
// saw a black frame. probePlayback follows the chain a player would — master,
// first variant (when it is a master), first segment — and reads only the first
// bytes of the segment.
//
// lastGood/rememberGood keep the label of the provider that last passed that
// check, in server/data/last-good.json (the phone keeps its own copy in
// SharedPreferences).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchUpstream, decodePlainPlaylist } from './hls.mjs';
import { decodePlaylist } from './flixcloud.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAST_GOOD_FILE = process.env.HANIME_LAST_GOOD ?? path.resolve(HERE, '../data/last-good.json');

/** A playlist body in whichever wrapper the chain uses; null when it is not one. */
function playlistText(bytes, key) {
  const raw = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (key) {
    const decoded = decodePlaylist(raw, key);
    if (decoded) return decoded;
  }
  const text = raw.toString('latin1');
  if (text.trimStart().startsWith('#EXTM3U')) return text;
  return decodePlainPlaylist(raw);
}

/** The first variant playlist a master names, or null for a media playlist. */
export function firstVariant(text, baseUrl) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('#EXT-X-STREAM-INF')) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const uri = lines[j].trim();
      if (!uri || uri.startsWith('#')) continue;
      try {
        return new URL(uri, baseUrl).toString();
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The first media segment a playlist names (keys and map tags are skipped). */
export function firstSegment(text, baseUrl) {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch {
      // Not a URL: keep looking.
    }
  }
  return null;
}

async function segmentAnswers(url, profile) {
  const res = await fetchUpstream(url, { headers: { range: 'bytes=0-1023' } }, profile);
  if (!res.ok) {
    try { await res.body?.cancel(); } catch { /* nothing to release */ }
    return { ok: false, code: `segment_http_${res.status}` };
  }
  const reader = res.body?.getReader();
  if (!reader) return { ok: false, code: 'segment_empty' };
  try {
    const first = await reader.read();
    if (!first || first.done || !first.value || first.value.length === 0) {
      return { ok: false, code: 'segment_empty' };
    }
    return { ok: true };
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
}

/**
 * Follow a resolved media URL the way the player will: master playlist, first
 * variant, first segment. Returns `{ ok: true }` or `{ ok: false, code }`.
 */
export async function probePlayback(mediaUrl, { referer = null, key = null } = {}) {
  const profile = { referer };
  try {
    const masterRes = await fetchUpstream(mediaUrl, {}, profile);
    if (!masterRes.ok) return { ok: false, code: `master_http_${masterRes.status}` };
    const master = playlistText(Buffer.from(await masterRes.arrayBuffer()), key);
    if (!master) return { ok: false, code: 'master_not_playlist' };

    let media = master;
    let base = mediaUrl;
    const variant = firstVariant(master, mediaUrl);
    if (variant) {
      const res = await fetchUpstream(variant, {}, profile);
      if (!res.ok) return { ok: false, code: `variant_http_${res.status}` };
      media = playlistText(Buffer.from(await res.arrayBuffer()), key);
      if (!media) return { ok: false, code: 'variant_not_playlist' };
      base = variant;
    }

    const segment = firstSegment(media, base);
    if (!segment) return { ok: false, code: 'no_segment' };
    return await segmentAnswers(segment, profile);
  } catch (e) {
    return { ok: false, code: 'unreachable', error: e?.message ?? String(e) };
  }
}

// ------------------------------------------------------------ last good provider

let good = null;

function goodMap() {
  if (!good) {
    try {
      const disk = JSON.parse(fs.readFileSync(LAST_GOOD_FILE, 'utf8'));
      good = disk && typeof disk === 'object' ? disk : {};
    } catch {
      good = {};
    }
  }
  return good;
}

/** The label or id of the provider that last played on this channel, or ''. */
export function lastGood(channel) {
  const value = goodMap()[channel];
  return typeof value === 'string' ? value : '';
}

/** Remember the provider that just played on this channel. Best effort. */
export function rememberGood(channel, label) {
  if (!channel || !label) return;
  const map = goodMap();
  if (map[channel] === label) return;
  map[channel] = label;
  try {
    fs.mkdirSync(path.dirname(LAST_GOOD_FILE), { recursive: true });
    fs.writeFileSync(LAST_GOOD_FILE, JSON.stringify(map));
  } catch {
    // A read-only data directory: memory is enough for this run.
  }
}
