// library.js — the Library tab: Continue Watching, Continue Reading, History,
// recently watched films, and everything saved with the bookmark button,
// filterable by type.

import { shelf, landscapeCard, posterCard, emptyCard } from './ui.js';
import { savedItems, continueItems, progressItems, mangaProgressItems, historyItems } from './store.js';
import { continueCardData } from './home.js';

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

    const savedHtml = saved.length
      ? `<div class="chips wrap">${filterChips}</div>
         ${filtered.length
    ? `<div class="poster-grid">${filtered.map((e) => posterCard({
      href: e.href,
      title: e.title,
      cover: e.cover,
      meta: e.meta,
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
  };

  const onLib = () => paint();
  window.addEventListener('sekai:lib', onLib);
  if (ctx) ctx.onCleanup(() => { alive = false; window.removeEventListener('sekai:lib', onLib); });
  paint();
}
