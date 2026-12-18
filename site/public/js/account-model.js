// account-model.js — the shapes the website and the SEKAI account agree on.
//
// Pure functions only: no storage, no network, no DOM. They translate this
// site's records (keys like `anime:21`, `tv:breaking-bad-1396`,
// `movie:the-wild-robot-1184918`) into the rows the account's `sync_*` RPCs
// speak, and back. The wire contract is the desktop app's own (accounts/sql):
//
//   * ids: `ha:an:<anilist id>`, `ha:ft:<slug>` (series), `ha:fm:<slug>` (film).
//     Manga is not in the library RPCs; its shelf rides the profile settings
//     blob as `manga_library`, the same field the phone writes.
//   * progress: a film is keyed by its id, an episode is
//     `<content_id>_s<season>e<episode>`. An embed player cannot report a
//     second, so the website writes the opening (1000 ms, no duration) — the
//     same row the phone writes for its embed areas. A real position from the
//     desktop is read back but never overwritten by an opening.
//   * history: its own dataset (`sync_*_history`), keyed by content id.

export const STARTED_POSITION_MS = 1000;

/** The account's id and type for a site record, or null (manga has none). */
export function contentFor(entry) {
  const kind = entry && entry.kind;
  if (kind === 'anime') {
    const id = Number(entry.id);
    if (!Number.isFinite(id) || id <= 0) return null;
    return { kind, id, contentId: `ha:an:${id}`, contentType: 'series' };
  }
  if (kind === 'tv' || kind === 'movie') {
    const slug = String(entry.slug || entry.id || '').trim();
    if (!slug) return null;
    return {
      kind,
      slug,
      contentId: `${kind === 'tv' ? 'ha:ft' : 'ha:fm'}:${slug}`,
      contentType: kind === 'tv' ? 'series' : 'movie',
    };
  }
  return null;
}

/** A wire content id back into what the website needs to draw a card. */
export function parseContentId(contentId) {
  const value = String(contentId || '');
  if (value.startsWith('ha:an:')) {
    const id = Number(value.slice(6).split(':')[0]);
    if (!Number.isFinite(id) || id <= 0) return null;
    return { kind: 'anime', id, href: `/anime/${id}`, key: `anime:${id}` };
  }
  if (value.startsWith('ha:ft:')) {
    const slug = value.slice(6).split(':')[0];
    if (!slug) return null;
    return { kind: 'tv', slug, href: `/movies/tv/${encodeURIComponent(slug)}`, key: `tv:${slug}` };
  }
  if (value.startsWith('ha:fm:')) {
    const slug = value.slice(6).split(':')[0];
    if (!slug) return null;
    return { kind: 'movie', slug, href: `/movies/movie/${encodeURIComponent(slug)}`, key: `movie:${slug}` };
  }
  return null;
}

/** One saved title as a library row. */
export function libraryRow(entry) {
  const c = contentFor(entry);
  if (!c) return null;
  const at = Number(entry.at);
  return {
    content_id: c.contentId,
    content_type: c.contentType,
    name: String(entry.title ?? c.slug ?? c.id ?? ''),
    poster: entry.cover ? String(entry.cover) : null,
    poster_shape: 'POSTER',
    added_at: Number.isFinite(at) && at > 0 ? Math.round(at) : Date.now(),
  };
}

/** A delete key for the library: the pair the RPC matches on. */
export function libraryKey(entry) {
  const c = contentFor(entry);
  return c ? { content_id: c.contentId, content_type: c.contentType } : null;
}

/** The progress key (and row identity) of a watching record. */
export function progressIdentity(entry) {
  const c = contentFor(entry);
  if (!c) return null;
  const at = Number(entry.at) > 0 ? Math.round(Number(entry.at)) : Date.now();
  if (c.kind === 'movie') {
    return {
      contentId: c.contentId, contentType: 'movie', progressKey: c.contentId, videoId: c.contentId,
      season: null, episode: null, lastWatched: at,
    };
  }
  const ep = Math.max(1, Number(entry.ep) || 1);
  const season = c.kind === 'anime' ? 1 : Math.max(1, Number(entry.season) || 1);
  return {
    contentId: c.contentId, contentType: 'series',
    progressKey: `${c.contentId}_s${season}e${ep}`,
    videoId: `${c.contentId}:${season}:${ep}`,
    season, episode: ep, lastWatched: at,
  };
}

/** One watching record as a watch-progress row (the "opened" write). */
export function progressRow(entry) {
  const id = progressIdentity(entry);
  if (!id) return null;
  return {
    progress_key: id.progressKey,
    content_id: id.contentId,
    content_type: id.contentType,
    video_id: id.videoId,
    season: id.season,
    episode: id.episode,
    position: STARTED_POSITION_MS,
    duration: 0,
    last_watched: id.lastWatched,
  };
}

/** One opening as a history row. */
export function historyRow(entry) {
  const c = contentFor(entry);
  if (!c) return null;
  const at = Number(entry.at);
  return {
    content_id: c.contentId,
    content_type: c.contentType,
    name: String(entry.title ?? c.slug ?? c.id ?? ''),
    poster: entry.cover ? String(entry.cover) : null,
    brand: null,
    opened_at: Number.isFinite(at) && at > 0 ? Math.round(at) : 0,
  };
}

/**
 * This browser's saved titles against the account's.
 *
 * A saved title the account never heard of is pushed. A title that is on the
 * account (`from: 'account'`) and gone from the account was removed on another
 * client and is dropped here. Manga records are kept as they are: they belong
 * to the settings blob, not to `sync_*_library`.
 */
export function reconcileLibrary(localSaved, remoteRows) {
  const remote = new Map();
  for (const row of Array.isArray(remoteRows) ? remoteRows : []) {
    const c = parseContentId(row && row.content_id);
    if (!c) continue;
    const addedAt = Number(row.added_at) || 0;
    const held = remote.get(c.key);
    if (!held || addedAt > held.at) remote.set(c.key, { c, row, at: addedAt });
  }

  const manga = (Array.isArray(localSaved) ? localSaved : []).filter((e) => e && e.kind === 'manga');
  const merged = [];
  const push = [];
  const seen = new Set();

  for (const entry of Array.isArray(localSaved) ? localSaved : []) {
    if (!entry || entry.kind === 'manga' || seen.has(entry.key)) continue;
    const c = contentFor(entry);
    if (!c) continue;
    const key = `${c.kind}:${c.slug || c.id}`;
    seen.add(key);
    const remoteRow = remote.get(key);
    if (!remoteRow) {
      if (entry.from === 'account') continue;
      merged.push(entry);
      push.push(entry);
      continue;
    }
    merged.push({
      ...entry,
      at: Math.max(Number(entry.at) || 0, remoteRow.at),
      from: 'account',
    });
  }

  for (const [key, { c, row, at }] of remote) {
    if (seen.has(key)) continue;
    merged.push({
      key,
      kind: c.kind,
      id: c.kind === 'anime' ? c.id : c.slug,
      ...(c.kind === 'anime' ? {} : { slug: c.slug }),
      href: c.href,
      title: String(row.name || key),
      cover: row.poster ? String(row.poster) : '',
      meta: c.kind === 'movie' ? 'Movie' : (c.kind === 'tv' ? 'Series' : ''),
      at,
      from: 'account',
    });
  }

  merged.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  return { saved: [...merged, ...manga], push };
}

/**
 * Watching records against the account's progress rows.
 *
 * `infoFor(kind, c)` supplies a title (and cover/episode count) for a title
 * only the account knows about; when it has none the row is passed over rather
 * than drawn as an id. Local records marked `from: 'account'` that the account
 * no longer has are dropped; local-only records stay and are returned in
 * `push`. A row from the desktop that carries a real position is never queued
 * back (it is marked `from: 'account'`).
 */
export function mergeProgress(localProgress, remoteRows, infoFor) {
  const local = {};
  for (const key of Object.keys(localProgress && typeof localProgress === 'object' ? localProgress : {})) {
    const p = localProgress[key];
    if (p && p.key && p.kind !== 'manga') local[key] = { ...p };
  }
  const manga = {};
  for (const key of Object.keys(localProgress && typeof localProgress === 'object' ? localProgress : {})) {
    const p = localProgress[key];
    if (p && p.kind === 'manga') manga[key] = p;
  }

  // Newest row per title.
  const groups = new Map();
  for (const row of Array.isArray(remoteRows) ? remoteRows : []) {
    const c = parseContentId(row && (row.content_id || String(row.progress_key || '').replace(/_s\d+e\d+$/, '')));
    if (!c) continue;
    const at = Number(row.last_watched) || 0;
    const held = groups.get(c.key);
    if (held && held.rows.length) {
      held.rows.push(row);
      held.newest = at > held.newest ? at : held.newest;
    } else {
      groups.set(c.key, { c, rows: [row], newest: at });
    }
  }

  const out = { ...manga };
  const push = [];
  const seen = new Set();

  for (const [key, entry] of Object.entries(local)) {
    seen.add(key);
    const group = groups.get(key);
    const localAt = Number(entry.at) || 0;
    if (!group) {
      if (entry.from === 'account') continue;
      out[key] = entry;
      if (progressRow(entry)) push.push(entry);
      continue;
    }
    const row = group.rows.reduce((best, r) => ((Number(r.last_watched) || 0) >= (Number(best.last_watched) || 0) ? r : best), group.rows[0]);
    const remoteAt = Number(row.last_watched) || 0;
    if (localAt === remoteAt) {
      out[key] = entry;
      continue;
    }
    if (localAt > remoteAt) {
      const next = { ...entry };
      delete next.from;
      out[key] = next;
      if (progressRow(next)) push.push(next);
      continue;
    }
    const built = progressEntryFromRow(row, group.c, infoFor, entry);
    if (built) out[key] = built;
  }

  for (const [key, group] of groups) {
    if (seen.has(key)) continue;
    const row = group.rows.reduce((best, r) => ((Number(r.last_watched) || 0) >= (Number(best.last_watched) || 0) ? r : best), group.rows[0]);
    const built = progressEntryFromRow(row, group.c, infoFor, null);
    if (built) {
      out[key] = built;
      seen.add(key);
    }
  }

  return { progress: out, push };
}

function progressEntryFromRow(row, c, infoFor, local) {
  const at = Number(row.last_watched) || 0;
  if (!at) return null;
  const position = Number(row.position);
  if (!Number.isFinite(position) || position <= 0) return null;

  let season = 1;
  let ep = 1;
  if (c.kind !== 'movie') {
    const keyMatch = /_s(\d+)e(\d+)$/.exec(String(row.progress_key || ''));
    const rowSeason = Number(row.season) || (keyMatch ? Number(keyMatch[1]) : 0);
    const rowEp = Number(row.episode) || (keyMatch ? Number(keyMatch[2]) : 0);
    season = c.kind === 'anime' ? 1 : Math.max(1, rowSeason || 1);
    ep = Math.max(0, rowEp || 0);
    if (!ep) return null;
  }

  const info = typeof infoFor === 'function' ? infoFor(c.kind, c) : null;
  const title = (local && local.title) || (info && info.title) || '';
  if (!local && !title) return null;
  const total = Math.max(1, Number(local && local.total) || Number(info && info.eps) || 1);
  if (local && Number(local.at) === at && Number(local.ep) === ep) return local;

  return {
    ...(local || {}),
    key: c.key,
    kind: c.kind,
    id: c.kind === 'anime' ? c.id : c.slug,
    ...(c.kind === 'anime' ? {} : { slug: c.slug }),
    title,
    cover: (local && local.cover) || (info && info.cover) || '',
    backdrop: (local && local.backdrop) || (info && info.backdrop) || '',
    season, ep, total,
    sub: c.kind === 'movie' ? 'Movie' : `S${season} · E${ep}`,
    ratio: c.kind === 'movie' ? 1 : Math.min(1, Math.max(0.04, ep / total)),
    at,
    from: 'account',
  };
}

/**
 * The history list against the account's: newest opening wins, a row the
 * account owns that disappeared was cleared elsewhere (or on another client)
 * and is dropped here, and local openings are pushed. Manga openings stay
 * local (the phone owns the account's manga history).
 */
export function reconcileHistory(localHistory, remoteRows) {
  const remote = new Map();
  for (const row of Array.isArray(remoteRows) ? remoteRows : []) {
    const c = parseContentId(row && row.content_id);
    if (!c) continue;
    const openedAt = Number(row.opened_at) || 0;
    const held = remote.get(c.key);
    if (held && held.at >= openedAt) continue;
    remote.set(c.key, { c, row, at: openedAt });
  }

  const local = Array.isArray(localHistory) ? localHistory : [];
  const merged = [];
  const push = [];
  const seen = new Set();
  const manga = [];

  for (const entry of local) {
    if (!entry || entry.kind === 'manga') { if (entry) manga.push(entry); continue; }
    const c = contentFor(entry);
    const key = c ? `${c.kind}:${c.slug || c.id}` : entry.key;
    if (seen.has(key)) continue;
    seen.add(key);
    const remoteRow = remote.get(key);
    const at = Number(entry.at) || 0;
    if (!remoteRow) {
      if (entry.from === 'account') continue;
      merged.push(entry);
      push.push(entry);
      continue;
    }
    const fresh = remoteRow.at > at;
    merged.push({
      ...entry,
      at: Math.max(at, remoteRow.at),
      ...(fresh && remoteRow.row.name ? { title: String(remoteRow.row.name) } : {}),
      ...(fresh && remoteRow.row.poster ? { cover: String(remoteRow.row.poster) } : {}),
      from: 'account',
    });
  }

  for (const [key, { c, row, at }] of remote) {
    if (seen.has(key)) continue;
    merged.push({
      key,
      kind: c.kind,
      id: c.kind === 'anime' ? c.id : c.slug,
      ...(c.kind === 'anime' ? {} : { slug: c.slug }),
      href: c.href,
      title: String(row.name || key),
      cover: row.poster ? String(row.poster) : '',
      at,
      from: 'account',
    });
  }

  const all = [...merged, ...manga];
  all.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  return { history: all.slice(0, 120), push };
}
