// library.js — the Library tab: Continue Watching, Continue Reading, History,
// recently watched films, and everything saved with the bookmark button,
// filterable by type.

import { shelf, landscapeCard, posterCard, emptyCard } from './ui.js';
import * as api from './api.js';
import { savedItems, continueItems, progressItems, mangaProgressItems, historyItems, getProgress } from './store.js';
import { continueCardData } from './home.js';
import { parseExtMangaId, sourceById, extMangaTitle } from './manga-sources.js';

/* ---------------------------------------------- new chapters / episodes */
// A saved title whose catalogue has moved past the count this browser last
// saw gets a line under its card: "2 new chapters" / "New episode". The
// counts are checked when the Library is opened, at most every half hour, and
// only for titles that carry a baseline (manga: chapters stored on the saved
// row; anime: the total stored when saved or last watched).
const NEW_TTL_MS = 30 * 60_000;
let newCache = { at: 0, byKey: new Map() };
let newChecking = false;

function newNote(entry) {
  const info = newCache.byKey.get(entry.key);
  if (!info) return entry.meta || '';
  return entry.meta ? `${entry.meta} · ${info.text}` : info.text;
}

/** The chapter list of a saved manga: a MangaFire id or an extension title. */
async function mangaChapterList(entry) {
  const ext = parseExtMangaId(String(entry.id || ''));
  if (ext) {
    const source = await sourceById(ext.sourceId);
    if (!source) return [];
    const out = await extMangaTitle(source, ext.mangaUrl, entry.title || '');
    return out.chapters || [];
  }
  return api.mangaChapters(entry.id);
}

async function refreshNew(saved) {
  if (newChecking || Date.now() - newCache.at < NEW_TTL_MS) return;
  const targets = saved
    .filter((e) => e && (e.kind === 'manga' || e.kind === 'anime') && e.id !== undefined)
    .slice(0, 30);
  if (!targets.length) {
    newCache = { at: Date.now(), byKey: new Map() };
    return;
  }
  newChecking = true;
  const byKey = new Map();
  await Promise.all(targets.map(async (entry) => {
    try {
      if (entry.kind === 'manga') {
        const base = Number(entry.chapters) || 0;
        if (!base) return;
        const list = await mangaChapterList(entry);
        const latest = (list || []).reduce((max, ch) => {
          const n = Number(String(ch && ch.number != null ? ch.number : '').trim());
          return Number.isFinite(n) ? Math.max(max, n) : max;
        }, 0);
        const fresh = latest - base;
        if (fresh > 0) byKey.set(entry.key, { kind: 'manga', text: `${fresh} new chapter${fresh === 1 ? '' : 's'}`, latest });
      } else {
        const base = Number((getProgress(entry.key) || {}).total || entry.total) || 0;
        if (!base) return;
        const eps = await api.animeEpisodes(entry.id);
        const latest = (eps || []).reduce((max, ep) => Math.max(max, Number(ep && ep.number) || 0), 0);
        const fresh = latest - base;
        if (fresh > 0) byKey.set(entry.key, { kind: 'anime', text: `${fresh} new episode${fresh === 1 ? '' : 's'}`, latest });
      }
    } catch (e) {
      // Offline or blocked: no marker this time, the next visit asks again.
    }
  }));
  newCache = { at: Date.now(), byKey };
  newChecking = false;
  window.dispatchEvent(new Event('sekai:lib'));
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'anime', label: 'Anime' },
  { id: 'video', label: 'Movies & TV' },
  { id: 'manga', label: 'Manga' },
];

function matchesFilter(entry, filter) {
  if (filter === 'all') return true;
  if (filter === 'video') return entry.kind === 'movie' || entry.kind === 'tv';
  return entry.kind === filter;
}

const KIND_LABEL = { anime: 'Anime', tv: 'Series', movie: 'Film', manga: 'Manga' };

function historyCard(e) {
  const sub = [KIND_LABEL[e.kind] || '', e.kind === 'manga' && e.sub ? e.sub : ''].filter(Boolean).join(' · ');
  return landscapeCard({ href: e.href, title: e.title || 'Untitled', cover: e.cover || '', sub, ratio: 0 });
}

export function renderLibrary(root, ctx) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());
  let filter = 'all';

  const paint = () => {
    if (!current()) return;
    const saved = savedItems();
    const cont = continueItems();
    const reading = mangaProgressItems();
    const history = historyItems();
    const films = progressItems().filter((p) => p.kind === 'movie');
    const filtered = saved.filter((e) => matchesFilter(e, filter));

    const filterChips = FILTERS.map((f) => {
      const count = saved.filter((e) => matchesFilter(e, f.id)).length;
      return `<button class="chip${filter === f.id ? ' active' : ''}" type="button" data-filter="${f.id}">${f.label}${count ? ` · ${count}` : ''}</button>`;
    }).join('');

    const freshManga = saved.filter((e) => e.kind === 'manga' && newCache.byKey.get(e.key));
    const freshAnime = saved.filter((e) => e.kind === 'anime' && newCache.byKey.get(e.key));

    const savedHtml = saved.length
      ? `<div class="chips wrap">${filterChips}</div>
         ${filtered.length
    ? `<div class="poster-grid">${filtered.map((e) => posterCard({
      href: e.href,
      title: e.title,
      cover: e.cover,
      meta: newNote(e),
    })).join('')}</div>`
    : '<p class="note">No saved titles match this filter.</p>'}`
      : emptyCard({
        iconName: 'bookmark_border',
        title: 'Nothing saved yet',
        text: 'Open a title and press the bookmark button. It will wait for you here.',
        actionHref: '/search',
        actionLabel: 'Browse titles',
      });

    const bits = [`${saved.length} saved`];
    if (cont.length) bits.push(`${cont.length} watching`);
    if (reading.length) bits.push(`${reading.length} reading`);

    root.innerHTML = `
      <header class="lib-head">
        <h1 class="page-title">Library</h1>
        <p class="page-sub">${bits.join(' · ')}</p>
      </header>
      ${cont.length ? shelf('Continue Watching', cont.slice(0, 12).map((p) => landscapeCard(continueCardData(p)))) : ''}
      ${reading.length ? shelf('Continue Reading', reading.slice(0, 12).map((p) => landscapeCard(continueCardData(p)))) : ''}
      ${freshManga.length ? shelf('New chapters', freshManga.slice(0, 12).map((e) => posterCard({
    href: e.href, title: e.title, cover: e.cover, meta: newCache.byKey.get(e.key).text,
  }))) : ''}
      ${freshAnime.length ? shelf('New episodes', freshAnime.slice(0, 12).map((e) => posterCard({
    href: e.href, title: e.title, cover: e.cover, meta: newCache.byKey.get(e.key).text,
  }))) : ''}
      ${history.length ? shelf('History', history.slice(0, 20).map(historyCard)) : ''}
      ${films.length ? shelf('Recently watched', films.slice(0, 12).map((p) => landscapeCard({ ...continueCardData(p), ratio: 0 }))) : ''}
      <div class="lib-saved-head">
        <h2 class="section-title">Saved</h2>
        <span class="section-note">${saved.length} title${saved.length === 1 ? '' : 's'}</span>
      </div>
      ${savedHtml}`;

    root.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filter = btn.dataset.filter;
        paint();
      });
    });

    // Drawn first with what was known, then the new-chapter check redraws.
    refreshNew(saved);
  };

  const onLib = () => paint();
  window.addEventListener('sekai:lib', onLib);
  if (ctx) ctx.onCleanup(() => { alive = false; window.removeEventListener('sekai:lib', onLib); });
  paint();
}
