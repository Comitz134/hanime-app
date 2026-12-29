// store.js — what the website remembers in this browser.
//
// The desktop app keeps its library and watch progress on disk. The website
// keeps the same ideas in localStorage: saved titles, the last episode played
// for each title, watched episode marks, history, the chosen theme and recent
// searches. When a reader signs in, account-sync.js copies the same records to
// and from the SEKAI account (one library per profile).
//
// Storage is per profile: profile 1 uses the original key, profile N>1 gets its
// own key beside it. A signed-out reader stays on profile 1 and sees the same
// local data as before.

const LIB_KEY = 'sekai:web:library:v1';
const SETTINGS_KEY = 'sekai:web:settings:v1';
const SEARCH_KEY = 'sekai:web:searches:v1';
const PROFILE_KEY = 'sekai:web:profile:v1';
const READER_KEY = 'sekai:web:reader:v1';
const READ_KEY = 'sekai:web:manga-read:v1';

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : fallback;
  } catch (e) {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // Private mode or a full quota: the page keeps working from memory.
  }
}

function emit(name, detail) {
  try {
    window.dispatchEvent(new CustomEvent(name, detail === undefined ? undefined : { detail }));
  } catch (e) {
    // no window (tests): nothing to announce
  }
}

/* ------------------------------------------------------------------ profile */

export function getProfileId() {
  const p = read(PROFILE_KEY, {});
  const id = Number(p.id);
  return Number.isInteger(id) && id > 0 ? id : 1;
}

/** Switch the local profile; its own saved titles and progress load with it. */
export function setProfileId(id) {
  const next = Math.max(1, Math.floor(Number(id) || 1));
  // Always reload: the caller may already have written the stored id (account.js does).
  write(PROFILE_KEY, { id: next });
  library = loadLibrary();
  emit('sekai:profile');
  emit('sekai:lib');
}

/* ------------------------------------------------------------------ library */

function libKey(profileId = getProfileId()) {
  return Number(profileId) > 1 ? `${LIB_KEY}:p${Number(profileId)}` : LIB_KEY;
}

function emptyLibrary() {
  return { saved: [], progress: {}, watched: {}, history: [] };
}

function loadLibrary() {
  const raw = read(libKey(), null) || emptyLibrary();
  return {
    saved: Array.isArray(raw.saved) ? raw.saved.filter((e) => e && e.key && e.kind) : [],
    progress: raw.progress && typeof raw.progress === 'object' ? raw.progress : {},
    watched: raw.watched && typeof raw.watched === 'object' ? raw.watched : {},
    history: Array.isArray(raw.history) ? raw.history.filter((e) => e && e.kind) : [],
  };
}

let library = loadLibrary();

function persist() {
  write(libKey(), library);
  emit('sekai:lib');
}

function saveLibrary(change) {
  write(libKey(), library);
  emit('sekai:lib');
  if (change) emit('sekai:lib-change', change);
}

/** The stable key of a title across library, progress and watched marks. */
export function itemKey(kind, id) {
  return `${kind}:${id}`;
}

/* ------------------------------------------------------------------ saved */

export function isSaved(key) {
  return library.saved.some((e) => e.key === key);
}

export function savedItems() {
  return library.saved.slice();
}

export function toggleSaved(item) {
  const at = library.saved.findIndex((e) => e.key === item.key);
  let on;
  if (at >= 0) {
    const entry = library.saved[at];
    library.saved.splice(at, 1);
    on = false;
    saveLibrary({ type: 'saved-remove', entry });
  } else {
    const entry = { ...item, at: Date.now() };
    library.saved.unshift(entry);
    on = true;
    saveLibrary({ type: 'saved-add', entry });
  }
  return on;
}

/** Patch one saved record (manga keeps its last chapter on the shelf row). */
export function updateSaved(key, patch) {
  const at = library.saved.findIndex((e) => e.key === key);
  if (at < 0) return;
  library.saved[at] = { ...library.saved[at], ...patch };
  persist();
}

/* ------------------------------------------------------- watch progress */

export function progressItems() {
  return Object.values(library.progress)
    .filter((p) => p && p.key)
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** Anime and series still being watched (a finished film is not "continue"). */
export function continueItems() {
  return progressItems().filter((p) => p.kind === 'anime' || p.kind === 'tv');
}

/** Manga the reader has opened; the shelf's own Continue Reading rail. */
export function mangaProgressItems() {
  return progressItems().filter((p) => p.kind === 'manga');
}

export function getProgress(key) {
  return library.progress[key] || null;
}

function pushHistoryEntry(entry) {
  const key = `${entry.kind}:${entry.slug || entry.id}`;
  library.history = library.history.filter((e) => `${e.kind}:${e.slug || e.id}` !== key);
  library.history.unshift({ ...entry, key });
  if (library.history.length > 120) library.history.length = 120;
}

/**
 * Remember that an episode (or film) was started. Series keep the latest
 * episode as the resume point; anime and TV also mark that episode watched.
 */
export function recordPlayback(entry) {
  const key = entry.key;
  if (!key) return;
  const prev = library.progress[key] || {};
  const kind = entry.kind;
  const ep = Math.max(1, Number(entry.ep) || 1);
  const season = Math.max(1, Number(entry.season) || 1);
  const total = Math.max(1, Number(entry.total) || 1);
  const ratio = kind === 'movie' ? 1 : Math.min(1, Math.max(0.04, ep / total));
  const at = Date.now();

  const merged = { ...prev, ...entry, kind, ep, season, total, ratio, at };
  delete merged.from;
  library.progress[key] = merged;
  const keys = Object.keys(library.progress);
  if (keys.length > 30) {
    keys.sort((a, b) => (library.progress[a].at || 0) - (library.progress[b].at || 0));
    while (keys.length > 30) delete library.progress[keys.shift()];
  }

  if (kind === 'anime' || kind === 'tv') {
    const tag = watchedTag(kind, ep, season);
    const list = Array.isArray(library.watched[key]) ? library.watched[key] : [];
    if (!list.includes(tag)) {
      list.push(tag);
      library.watched[key] = list;
    }
  }

  if (kind === 'anime' || kind === 'tv' || kind === 'movie') {
    const slug = entry.slug || entry.id;
    const href = kind === 'anime'
      ? `/anime/${Number(entry.id)}`
      : `/movies/${kind}/${encodeURIComponent(slug)}`;
    pushHistoryEntry({
      kind, id: entry.id, slug: entry.slug, href,
      title: entry.title || '', cover: entry.cover || '', at,
    });
  }
  saveLibrary({ type: 'progress', entry: library.progress[key] });
}

export function removeProgress(key) {
  if (library.progress[key]) {
    const entry = library.progress[key];
    delete library.progress[key];
    saveLibrary({ type: 'progress-remove', entry });
  }
}

/**
 * A chapter opened in the manga reader. Keeps where the reader is on the
 * shelf row, in Continue Reading and in history.
 */
export function recordMangaRead({ hid, title, cover, href, chapterId, number, name, total, chapters }) {
  const id = String(hid || '');
  if (!id || !chapterId) return;
  const key = itemKey('manga', id);
  const at = Date.now();
  const num = Number(number) || 0;
  const shelfLength = Math.max(Number(total) || 0, Number(chapters) || 0) || 1;
  const prev = library.progress[key] || {};
  const ratio = Math.min(1, Math.max(0.02, num / shelfLength));

  library.progress[key] = {
    ...prev,
    key, kind: 'manga', id, title: title || '', cover: cover || '', href: href || `/manga/${encodeURIComponent(id)}`,
    chapterId: String(chapterId), ep: num, season: 1, total: shelfLength,
    sub: `Ch. ${number || num}${name ? ` · ${name}` : ''}`, ratio, at,
  };

  const at2 = library.saved.findIndex((e) => e.key === key);
  if (at2 >= 0) {
    library.saved[at2] = {
      ...library.saved[at2],
      chapter: String(chapterId),
      number: String(number || ''),
      read: at,
      chapters: Math.max(Number(library.saved[at2].chapters) || 0, Number(total) || 0, Number(chapters) || 0),
    };
  }

  pushHistoryEntry({
    kind: 'manga', id, href: href || `/manga/${encodeURIComponent(id)}`,
    title: title || '', cover: cover || '', at, sub: `Ch. ${number || num}`,
  });
  saveLibrary({ type: 'manga', entry: library.progress[key] });
}

/* --------------------------------------------------------- watched marks */

function watchedTag(kind, ep, season = 1) {
  return kind === 'tv' ? `s${season}e${ep}` : String(ep);
}

export function isWatched(key, ep, kind = 'anime', season = 1) {
  const list = library.watched[key];
  return Array.isArray(list) && list.includes(watchedTag(kind, ep, season));
}

export function watchedCount(key) {
  return Array.isArray(library.watched[key]) ? library.watched[key].length : 0;
}

/** True when every listed episode is marked watched. */
export function allWatched(key, episodes, kind = 'anime', season = 1) {
  if (!episodes.length) return false;
  const list = Array.isArray(library.watched[key]) ? library.watched[key] : [];
  return episodes.every((n) => list.includes(watchedTag(kind, n, season)));
}

/** Mark or unmark every listed episode (the title-level "watched" button). */
export function setAllWatched(key, episodes, kind = 'anime', season = 1, on = true) {
  const tags = episodes.map((n) => watchedTag(kind, n, season));
  if (on) {
    const list = Array.isArray(library.watched[key]) ? library.watched[key] : [];
    for (const tag of tags) if (!list.includes(tag)) list.push(tag);
    library.watched[key] = list;
  } else {
    const drop = new Set(tags);
    library.watched[key] = (library.watched[key] || []).filter((tag) => !drop.has(tag));
  }
  saveLibrary({ type: 'watched' });
}

/* ------------------------------------------------------------- history */

export function historyItems() {
  return library.history.slice();
}

export function clearHistory() {
  library.history = [];
  saveLibrary({ type: 'history-clear' });
}

/* ------------------------------------------------ account merge (account-sync) */

/**
 * Replace the local records with the merged result of a pull. No
 * `sekai:lib-change` event is sent: the account is the source of this write,
 * and sending it back would push what was just pulled.
 */
export function applyAccountData({ saved, progress, history }) {
  if (Array.isArray(saved)) library.saved = saved;
  if (progress && typeof progress === 'object') library.progress = progress;
  if (Array.isArray(history)) library.history = history;
  persist();
}

/** Mark records that the account now holds, so the next pull owns them. */
export function markSynced({ savedKeys = [], historyKeys = [], progressKeys = [] } = {}) {
  const savedSet = new Set(savedKeys);
  const histSet = new Set(historyKeys);
  const progSet = new Set(progressKeys);
  let changed = false;
  for (const entry of library.saved) {
    if (savedSet.has(entry.key) && entry.from !== 'account') {
      entry.from = 'account';
      changed = true;
    }
  }
  for (const entry of library.history) {
    if (histSet.has(entry.key) && entry.from !== 'account') {
      entry.from = 'account';
      changed = true;
    }
  }
  for (const key of progSet) {
    const p = library.progress[key];
    if (p && p.from !== 'account') {
      p.from = 'account';
      changed = true;
    }
  }
  if (changed) persist();
}

/** The manga shelf in the shape the phone stores in the account's settings blob. */
export function mangaLibraryRows() {
  return library.saved
    .filter((e) => e.kind === 'manga')
    .map((e) => ({
      id: String(e.id),
      title: String(e.title || ''),
      poster: String(e.cover || ''),
      chapter: String(e.chapter || ''),
      number: String(e.number || ''),
      page: 0,
      at: Number(e.at) || 0,
      read: Number(e.read) || 0,
      mal: 0,
      chapters: Number(e.chapters) || 0,
    }))
    .sort((a, b) => b.at - a.at);
}

/**
 * Union the account's manga shelf into this browser's: titles missing here are
 * added, and a title read further away moves its position here.
 */
export function mergeMangaRows(rows) {
  let changed = false;
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = String(row && row.id ? row.id : '').trim();
    if (!id) continue;
    const key = itemKey('manga', id);
    const here = library.saved.find((e) => e.key === key);
    const remoteRead = Number(row.read) || 0;
    const remoteAt = Number(row.at) || 0;
    const title = String(row.title || (here && here.title) || id);
    const cover = String(row.poster || (here && here.cover) || '');
    if (!here) {
      library.saved.push({
        key, kind: 'manga', id, href: `/manga/${encodeURIComponent(id)}`, title, cover,
        meta: row.chapters ? `${Number(row.chapters)} chapters` : '',
        at: remoteAt || Date.now(),
        chapter: String(row.chapter || ''), number: String(row.number || ''),
        read: remoteRead, chapters: Number(row.chapters) || 0,
      });
      changed = true;
    } else if (remoteRead > (Number(here.read) || 0) && row.chapter) {
      here.chapter = String(row.chapter);
      here.number = String(row.number || '');
      here.read = remoteRead;
      here.chapters = Math.max(Number(here.chapters) || 0, Number(row.chapters) || 0);
      changed = true;
    }

    // Continue Reading follows the shelf position that won.
    const saved = library.saved.find((e) => e.key === key);
    const prog = library.progress[key];
    if (saved && saved.chapter && (!prog || (Number(saved.read) || 0) > (Number(prog.at) || 0))) {
      const n = Number(saved.number) || 0;
      const shelfLength = Math.max(1, Number(saved.chapters) || 0);
      library.progress[key] = {
        ...(prog || {}),
        key, kind: 'manga', id, title: saved.title, cover: saved.cover, href: saved.href,
        chapterId: saved.chapter, ep: n, season: 1, total: shelfLength,
        sub: `Ch. ${saved.number || n}`, ratio: Math.min(1, Math.max(0.02, n / shelfLength)),
        at: Number(saved.read) || Date.now(),
      };
      changed = true;
    }
  }
  if (changed) {
    library.saved.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
    persist();
  }
  return changed;
}

/* ------------------------------------------------- manga reader positions */
// Where each chapter was left (0-based page index), kept on this device only.

export function getReaderPos(hid, chapterId) {
  const all = read(READER_KEY, {});
  const item = all[`${String(hid)}|${String(chapterId)}`];
  return item && Number.isFinite(Number(item.page)) ? item : null;
}

export function setReaderPos(hid, chapterId, page, pages) {
  const key = `${String(hid)}|${String(chapterId)}`;
  const all = read(READER_KEY, {});
  all[key] = {
    page: Math.max(0, Math.floor(Number(page) || 0)),
    pages: Math.max(0, Math.floor(Number(pages) || 0)),
    at: Date.now(),
  };
  const keys = Object.keys(all);
  if (keys.length > 300) {
    keys.sort((a, b) => (Number(all[a] && all[a].at) || 0) - (Number(all[b] && all[b].at) || 0));
    while (keys.length > 300) delete all[keys.shift()];
  }
  write(READER_KEY, all);
}

/* ---------------------------------------------------- manga read chapters */
// Which chapters of a title were opened here. Kept on this device; the shelf
// and the last-read chapter stay the only manga marks the account carries.

export function readChapters(titleId) {
  const all = read(READ_KEY, {});
  const ids = all[String(titleId)];
  return new Set(Array.isArray(ids) ? ids.map(String) : []);
}

export function markChapterRead(titleId, chapterId) {
  return markChaptersRead(titleId, [chapterId]);
}

export function markChaptersRead(titleId, chapterIds) {
  const id = String(titleId || '');
  const ids = (Array.isArray(chapterIds) ? chapterIds : [chapterIds])
    .map((c) => String(c && typeof c === 'object' ? (c.id || '') : c))
    .filter(Boolean);
  if (!id || !ids.length) return 0;
  const all = read(READ_KEY, {});
  const have = new Set(Array.isArray(all[id]) ? all[id].map(String) : []);
  let added = 0;
  for (const cid of ids) {
    if (!have.has(cid)) { have.add(cid); added += 1; }
  }
  if (added) {
    all[id] = Array.from(have).slice(-4000);
    write(READ_KEY, all);
  }
  return added;
}

export function clearReadMarks() {
  write(READ_KEY, {});
}

/* ---------------------------------------------------------- settings */

export function getSettings() {
  const s = read(SETTINGS_KEY, {});
  return {
    theme: typeof s.theme === 'string' ? s.theme : 'white',
    readerMode: ['strip', 'single', 'double'].includes(s.readerMode) ? s.readerMode : 'strip',
    readerDir: s.readerDir === 'ltr' ? 'ltr' : 'rtl',
    readerWide: s.readerWide === true,
  };
}

export function setSetting(key, value) {
  const s = { ...read(SETTINGS_KEY, {}), [key]: value };
  write(SETTINGS_KEY, s);
}

/* ---------------------------------------------------- recent searches */

export function getSearches() {
  const list = read(SEARCH_KEY, []);
  return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, 8) : [];
}

export function addSearch(query) {
  const needle = String(query || '').trim();
  if (needle.length < 2) return;
  const list = getSearches().filter((x) => x.toLowerCase() !== needle.toLowerCase());
  list.unshift(needle);
  write(SEARCH_KEY, list.slice(0, 8));
}

export function clearSearches() {
  write(SEARCH_KEY, []);
}

export function clearLibrary() {
  const change = {
    type: 'library-clear',
    saved: library.saved.slice(),
    progress: Object.values(library.progress),
  };
  library = emptyLibrary();
  saveLibrary(change);
}
