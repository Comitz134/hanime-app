// account-sync.js — what signing in keeps in step on the website.
//
// The account holds, per profile: saved titles (`sync_*_library`), watching
// records (`sync_*_watch_progress`), history (`sync_*_history`) and the profile
// settings blob, whose `manga_library` field is the same manga shelf the phone
// reads and writes. Signing in pulls all four, merges them into this browser's
// records (account-model.js has the rules) and pushes what only this browser
// knows. After that, each change is pushed as it happens.
//
// Deliberately not synced: watched episode marks (the phone and the old web
// client keep them local too; MyAnimeList is the account's watched list), and
// manga openings in history (the phone owns the account's manga history).

import * as store from './store.js';
import * as api from './api.js';
import * as account from './account.js';
import {
  contentFor, parseContentId, libraryRow, libraryKey, progressRow, progressIdentity,
  historyRow, reconcileLibrary, mergeProgress, reconcileHistory,
} from './account-model.js';
import { sourceSetup, applySourceSetup } from './manga-sources.js';

const PAGE = 500;
const MAX_PAGES = 20;
const PLATFORM = 'mobile'; // the blob the phone keeps its manga shelf in

let chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.then(() => undefined, () => undefined);
  return next;
}

function isMissingFunction(e) {
  return /could not find the function|PGRST202|HTTP 404/i.test(String((e && e.message) || e || ''));
}

function say(syncing, note) {
  try {
    window.dispatchEvent(new CustomEvent('sekai:account-status', { detail: { syncing, note: note || '' } }));
  } catch (e) { /* no window */ }
}

/* ------------------------------------------------------------------- pulls */

async function pullLibrary(profileId) {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const chunk = await account.accountRpc('sync_pull_library', {
      p_profile_id: profileId, p_limit: PAGE, p_offset: page * PAGE,
    });
    const list = Array.isArray(chunk) ? chunk : [];
    rows.push(...list);
    if (list.length < PAGE) break;
  }
  return rows;
}

async function pullProgress(profileId) {
  const rows = await account.accountRpc('sync_pull_watch_progress', { p_profile_id: profileId });
  return Array.isArray(rows) ? rows : [];
}

async function pullHistory(profileId) {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const chunk = await account.accountRpc('sync_pull_history', {
      p_profile_id: profileId, p_limit: PAGE, p_offset: page * PAGE,
    });
    const list = Array.isArray(chunk) ? chunk : [];
    rows.push(...list);
    if (list.length < PAGE) break;
  }
  return rows;
}

async function pullBlob(profileId) {
  const res = await account.accountRpc('sync_pull_profile_settings_blob', {
    p_profile_id: profileId, p_platform: PLATFORM,
  });
  const row = Array.isArray(res) ? res[0] : res;
  return row && row.settings_json && typeof row.settings_json === 'object' ? row.settings_json : null;
}

/* --------------------------------------------- resolving titles for rails */

async function resolveInfo(c) {
  if (c.kind === 'anime') {
    const d = await api.animeDetails(c.id);
    return { title: d.title || '', cover: d.cover || '', backdrop: d.banner || '', eps: Number(d.eps) || 0 };
  }
  const d = await api.movieDetails(c.kind, c.slug);
  return {
    title: d.title || '', cover: d.poster || '', backdrop: d.backdrop || '',
    eps: Number(d.numberOfEpisodes) || 0,
  };
}

async function resolveMissing(list, map) {
  const queue = list.slice();
  const worker = async () => {
    while (queue.length) {
      const c = queue.shift();
      try {
        const info = await resolveInfo(c);
        if (info && info.title) map.set(`${c.kind}:${c.slug || c.id}`, info);
      } catch (e) { /* a title that cannot be looked up is passed over */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
}

/* --------------------------------------------------------- manga blob push */

function canonManga(rows) {
  return JSON.stringify((Array.isArray(rows) ? rows : [])
    .filter((r) => r && r.id)
    .map((r) => [
      String(r.id), String(r.title || ''), String(r.chapter || ''), String(r.number || ''),
      Number(r.at) || 0, Number(r.read) || 0, Number(r.chapters) || 0,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}

function parseSourceSetup(text) {
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch (e) {
    return null;
  }
}

/** What makes two source setups the same choice: the default and the enabled ids. */
function canonSources(setup) {
  if (!setup || typeof setup !== 'object') return '';
  const enabled = (Array.isArray(setup.enabled) ? setup.enabled : [])
    .filter((id) => typeof id === 'string' && id.trim())
    .map((id) => id.trim())
    .sort();
  return JSON.stringify([String(setup.default || ''), enabled]);
}

async function pushMangaBlob(profileId, blob, remoteStr, remoteSourcesStr = '') {
  const localRows = store.mangaLibraryRows();
  const setup = sourceSetup();
  const remoteSetup = parseSourceSetup(remoteSourcesStr);
  const remoteAt = Number(remoteSetup && remoteSetup.at) || 0;
  // The setup travels only when this browser's changed more recently than the
  // account's copy (or the account has none and it was changed here).
  const pushSetup = canonSources(setup) !== canonSources(remoteSetup)
    && Number(setup.at) > remoteAt;
  if (!localRows.length && !remoteStr && !pushSetup) return;
  let sameShelf = false;
  if (remoteStr) {
    try {
      sameShelf = canonManga(JSON.parse(remoteStr)) === canonManga(localRows);
    } catch (e) { /* unreadable remote shelf: this one replaces it */ }
  }
  // A browser with no manga saved has nothing to say about an empty shelf.
  const pushShelf = !sameShelf && (localRows.length > 0 || !!remoteStr);
  if (!pushShelf && !pushSetup) return;
  const base = blob && typeof blob === 'object' ? blob : {};
  const features = base.features && typeof base.features === 'object' ? base.features : {};
  const nextFeatures = { ...features };
  if (pushShelf) nextFeatures.manga_library = JSON.stringify(localRows);
  if (pushSetup) nextFeatures.manga_sources = JSON.stringify(setup);
  const next = {
    ...base,
    version: Number(base.version) || 5,
    features: nextFeatures,
  };
  // The three-argument form is the one this project answers; the newer
  // four-argument form is rejected with PGRST202 (see ProfileSettingsSync.kt).
  await account.accountRpc('sync_push_profile_settings_blob', {
    p_profile_id: profileId, p_platform: PLATFORM, p_settings_json: next,
  });
}

/* ------------------------------------------------------------------- sync */

export function syncNow() {
  return serial(async () => {
    if (!account.signedIn()) throw new Error('not signed in');
    await account.ensureFresh().catch(() => {});
    if (!account.signedIn()) throw new Error('not signed in');
    say(true, 'Syncing…');

    const profileId = store.getProfileId();
    let histMissing = false;
    const [libRows, progRows, histRows, blob] = await Promise.all([
      pullLibrary(profileId),
      pullProgress(profileId),
      pullHistory(profileId).catch((e) => {
        if (isMissingFunction(e)) { histMissing = true; return []; }
        throw e;
      }),
      pullBlob(profileId).catch((e) => {
        if (isMissingFunction(e)) return null;
        throw e;
      }),
    ]);
    let blobMissing = false;
    void blobMissing;

    const localProgress = {};
    for (const p of store.progressItems()) localProgress[p.key] = p;
    const localHistory = store.historyItems();
    const known = new Map();
    for (const e of store.savedItems()) {
      const c = contentFor(e);
      if (c) known.set(`${c.kind}:${c.slug || c.id}`, { title: e.title, cover: e.cover });
    }
    for (const e of localHistory) {
      if (e.kind !== 'manga') known.set(`${e.kind}:${e.slug || e.id}`, { title: e.title, cover: e.cover });
    }
    for (const p of Object.values(localProgress)) {
      if (p.kind !== 'manga') known.set(p.key, { title: p.title, cover: p.cover });
    }

    // Titles only the account knows about (watched in the desktop window):
    // ask the catalogues what they are so the rail can draw a real card.
    const need = new Map();
    for (const row of progRows) {
      const raw = row && (row.content_id || String(row.progress_key || '').replace(/_s\d+e\d+$/, ''));
      const c = parseContentId(raw);
      if (!c) continue;
      if (!localProgress[c.key] && !known.has(c.key)) need.set(c.key, c);
    }
    const infoMap = new Map();
    if (need.size) await resolveMissing([...need.values()], infoMap);
    const infoFor = (kind, c) => infoMap.get(`${c.kind}:${c.slug || c.id}`) || null;

    const mergedLib = reconcileLibrary(store.savedItems(), libRows);
    const mergedProg = mergeProgress(localProgress, progRows, infoFor);
    const mergedHist = reconcileHistory(localHistory, histRows);

    store.applyAccountData({
      saved: mergedLib.saved,
      progress: mergedProg.progress,
      history: mergedHist.history,
    });

    // The manga shelf lives in the account's settings blob.
    const remoteMangaStr = blob && blob.features && typeof blob.features.manga_library === 'string'
      ? blob.features.manga_library : '';
    if (remoteMangaStr) {
      try { store.mergeMangaRows(JSON.parse(remoteMangaStr)); } catch (e) { /* unreadable shelf */ }
    }

    // The manga source setup (which sources are on, the default) rides in the
    // same blob as `manga_sources`. The account's copy is taken when it was
    // changed more recently than this browser's setup.
    const remoteSourcesStr = blob && blob.features && typeof blob.features.manga_sources === 'string'
      ? blob.features.manga_sources : '';
    if (remoteSourcesStr) {
      try {
        const remoteSetup = parseSourceSetup(remoteSourcesStr);
        const localSetup = sourceSetup();
        if (remoteSetup && (Number(remoteSetup.at) || 0) > (Number(localSetup.at) || 0)) {
          applySourceSetup(remoteSetup);
        }
      } catch (e) { /* unreadable setup: this browser's stays */ }
    }

    const profile = store.getProfileId();
    const client = account.clientId();

    const libPush = mergedLib.push.map(libraryRow).filter(Boolean);
    if (libPush.length) {
      await account.accountRpc('sync_push_library_items', {
        p_profile_id: profile, p_items: libPush, p_origin_client_id: client,
      });
      store.markSynced({ savedKeys: mergedLib.push.map((e) => e.key) });
    }

    const progPush = mergedProg.push.map(progressRow).filter(Boolean);
    if (progPush.length) {
      await account.accountRpc('sync_push_watch_progress', {
        p_profile_id: profile, p_entries: progPush, p_origin_client_id: client,
      });
      store.markSynced({ progressKeys: mergedProg.push.map((e) => e.key) });
    }

    if (!histMissing) {
      const histPush = mergedHist.push.map(historyRow).filter(Boolean);
      if (histPush.length) {
        try {
          await account.accountRpc('sync_push_history', {
            p_profile_id: profile, p_entries: histPush, p_origin_client_id: client,
          });
          store.markSynced({ historyKeys: mergedHist.push.map((e) => e.key) });
        } catch (e) {
          if (!isMissingFunction(e)) throw e;
          histMissing = true;
        }
      }
    }

    await pushMangaBlob(profile, blob, remoteMangaStr, remoteSourcesStr);

    const note = histMissing
      ? 'Synced, except history: the account project has not run accounts/sql/0007_history.sql yet.'
      : 'Library, watching, history and manga shelf are up to date.';
    say(false, note);
    return { note };
  });
}

/* ------------------------------------------------- pushing local changes */

async function pushMangaNow() {
  if (!account.signedIn()) return;
  await account.ensureFresh().catch(() => {});
  if (!account.signedIn()) return;
  const profile = store.getProfileId();
  let blob = null;
  try { blob = await pullBlob(profile); } catch (e) { blob = null; }
  const remoteStr = blob && blob.features && typeof blob.features.manga_library === 'string'
    ? blob.features.manga_library : '';
  const remoteSourcesStr = blob && blob.features && typeof blob.features.manga_sources === 'string'
    ? blob.features.manga_sources : '';
  await pushMangaBlob(profile, blob, remoteStr, remoteSourcesStr);
}

/** A manga source switched on or off, or a new default: push the setup. */
function onSourcesChanged() {
  if (!account.signedIn()) return;
  scheduleMangaPush();
}

let mangaTimer = null;
function scheduleMangaPush() {
  clearTimeout(mangaTimer);
  mangaTimer = setTimeout(() => {
    serial(() => pushMangaNow()).catch(() => { /* next sync retries */ });
  }, 1200);
}

async function handleChange(change) {
  if (!change || !account.signedIn()) return;
  await account.ensureFresh().catch(() => {});
  if (!account.signedIn()) return;
  const profile = store.getProfileId();
  const client = account.clientId();
  const kind = change.entry && change.entry.kind;

  if (kind === 'manga') {
    scheduleMangaPush();
    return;
  }

  if (change.type === 'saved-add') {
    const row = libraryRow(change.entry);
    if (!row) return;
    await account.accountRpc('sync_push_library_items', {
      p_profile_id: profile, p_items: [row], p_origin_client_id: client,
    });
    store.markSynced({ savedKeys: [change.entry.key] });
    return;
  }

  if (change.type === 'saved-remove') {
    const key = libraryKey(change.entry);
    if (!key) return;
    await account.accountRpc('sync_delete_library_items', {
      p_profile_id: profile, p_keys: [key], p_origin_client_id: client,
    });
    return;
  }

  if (change.type === 'progress') {
    const row = progressRow(change.entry);
    if (row) {
      await account.accountRpc('sync_push_watch_progress', {
        p_profile_id: profile, p_entries: [row], p_origin_client_id: client,
      });
    }
    // recordPlayback also files the opening under history; push that too.
    const opened = historyRow(change.entry);
    if (opened) {
      try {
        await account.accountRpc('sync_push_history', {
          p_profile_id: profile, p_entries: [opened], p_origin_client_id: client,
        });
        store.markSynced({ historyKeys: [change.entry.key] });
      } catch (e) {
        if (!isMissingFunction(e)) throw e;
      }
    }
    return;
  }

  if (change.type === 'progress-remove') {
    const id = progressIdentity(change.entry);
    if (!id) return;
    await account.accountRpc('sync_delete_watch_progress', {
      p_profile_id: profile, p_keys: [id.progressKey], p_origin_client_id: client,
    });
    return;
  }

  if (change.type === 'history-clear') {
    try {
      await account.accountRpc('sync_clear_history', { p_profile_id: profile, p_origin_client_id: client });
    } catch (e) {
      if (!isMissingFunction(e)) throw e;
    }
    return;
  }

  if (change.type === 'library-clear') {
    const keys = (change.saved || []).map(libraryKey).filter(Boolean);
    if (keys.length) {
      await account.accountRpc('sync_delete_library_items', {
        p_profile_id: profile, p_keys: keys, p_origin_client_id: client,
      });
    }
    const pkeys = (change.progress || []).filter((p) => p && p.kind !== 'manga')
      .map(progressIdentity).filter(Boolean).map((id) => id.progressKey);
    if (pkeys.length) {
      await account.accountRpc('sync_delete_watch_progress', {
        p_profile_id: profile, p_keys: pkeys, p_origin_client_id: client,
      });
    }
    try {
      await account.accountRpc('sync_clear_history', { p_profile_id: profile, p_origin_client_id: client });
    } catch (e) {
      if (!isMissingFunction(e)) throw e;
    }
    scheduleMangaPush();
  }
}

/* -------------------------------------------------------------- lifecycle */

async function afterSignIn() {
  await account.loadProfiles().catch(() => {});
  const active = account.activeProfile();
  if (active && store.getProfileId() !== active.profile_index) store.setProfileId(active.profile_index);
  return syncNow();
}

account.onAccountEvent('signedIn', () => afterSignIn().catch((e) => {
  say(false, `Signed in, but the sync failed — ${account.plainReason(e && e.message)}`);
}));

account.onAccountEvent('signedOut', () => {
  clearTimeout(mangaTimer);
});

window.addEventListener('sekai:lib-change', (e) => {
  if (!account.signedIn()) return;
  serial(() => handleChange(e.detail)).catch(() => { /* next syncNow pushes local-only records */ });
});

window.addEventListener('sekai:manga-sources', onSourcesChanged);

window.addEventListener('sekai:profile-switch', (e) => {
  const index = Number(e && e.detail && e.detail.index) || 1;
  store.setProfileId(index);
  if (!account.signedIn()) return;
  // syncNow() already queues itself on the chain: do not wrap it in serial().
  syncNow().catch(() => { /* shown on the Settings card */ });
});

/** Run on page load: refresh the session and sync when signed in. */
export function initAccountSync() {
  if (!account.configured() || !account.signedIn()) return;
  account.loadProfiles().catch(() => {}).then(() => {
    const active = account.activeProfile();
    if (active && store.getProfileId() !== active.profile_index) store.setProfileId(active.profile_index);
    return syncNow();
  }).catch((e) => {
    if (account.signedIn()) say(false, `Sync failed — ${account.plainReason(e && e.message)}`);
  });
}
