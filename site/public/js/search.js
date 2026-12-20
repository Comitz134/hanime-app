// search.js — the Search screen: a sticky search field over the "Discover"
// grid (browse by type and, for anime, by sort) and grouped result shelves.

import * as api from './api.js';
import {
  esc, icon, shelf, shelfNote, shelfSkeleton, gridSkeleton, emptyCard,
  animeCard, movieCard, mangaCard,
} from './ui.js';
import { addSearch, getSearches } from './store.js';
import {
  enabledSources, extPopular, extSearch, defaultSource, defaultSourceId,
} from './manga-sources.js';

const LANGS = { all: 'Multi', en: 'English', id: 'Indonesian' };
function langLabel(lang) {
  const code = String(lang || 'all');
  return LANGS[code] || code.toUpperCase();
}

const TYPES = [
  { id: 'all', label: 'All' },
  { id: 'anime', label: 'Anime' },
  { id: 'movie', label: 'Movies' },
  { id: 'tv', label: 'TV Series' },
  { id: 'manga', label: 'Manga' },
];

const CATALOGS = [
  { id: 'trending', label: 'Trending', sort: 'TRENDING_DESC' },
  { id: 'popular', label: 'Popular', sort: 'POPULARITY_DESC' },
  { id: 'top', label: 'Top Rated', sort: 'SCORE_DESC' },
];

export function renderSearch(root, params, ctx) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());

  const state = {
    query: (params.get('q') || '').trim(),
    type: TYPES.some((t) => t.id === params.get('type')) ? params.get('type') : 'all',
    catalog: CATALOGS.some((c) => c.id === params.get('catalog')) ? params.get('catalog') : 'trending',
    page: 1,
    hasNext: false,
    items: [],
    loading: false,
    token: 0,
    focused: false,
    rendered: false,
  };
  let debounce = null;

  root.innerHTML = `
    <div class="search-head">
      <h1 class="page-title">Search</h1>
      <div class="field">
        ${icon('search')}
        <input id="search-input" type="search" autocomplete="off" spellcheck="false" placeholder="Search anime, movies, series and manga…" aria-label="Search" value="${esc(state.query)}">
        <button class="clear" id="search-clear" type="button" aria-label="Clear search"${state.query ? '' : ' hidden'}>${icon('close')}</button>
      </div>
    </div>
    <div class="search-body" id="search-body"></div>`;

  const input = root.querySelector('#search-input');
  const clearBtn = root.querySelector('#search-clear');
  const body = root.querySelector('#search-body');

  const syncUrl = () => {
    const p = new URLSearchParams();
    if (state.query) p.set('q', state.query);
    if (state.type !== 'all') p.set('type', state.type);
    if (state.type === 'anime' && state.catalog !== 'trending') p.set('catalog', state.catalog);
    const qs = p.toString();
    try {
      history.replaceState({ sekai: true }, '', `/search${qs ? `?${qs}` : ''}`);
    } catch (e) { /* history blocked: the view still works */ }
  };

  /* ------------------------------------------------------------- discover */

  function renderGrid(slot, loadingMore) {
    if (!state.items.length) {
      slot.innerHTML = emptyCard({
        iconName: 'search',
        title: 'Nothing here right now',
        text: 'Try another type or come back in a moment.',
      });
      return;
    }
    slot.innerHTML = `<div class="poster-grid">${state.items.join('')}</div>
      ${state.hasNext
    ? `<div class="load-more-wrap"><button class="btn btn-soft" type="button" data-load-more>${loadingMore ? 'Loading…' : 'Load more'}</button></div>`
    : ''}`;
    const more = slot.querySelector('[data-load-more]');
    if (more) {
      more.addEventListener('click', () => {
        if (state.loading) return;
        loadDiscover(slot, state.token, false);
      });
    }
  }

  async function loadDiscover(slot, token, reset) {
    if (state.loading && !reset) return;
    state.loading = true;
    if (reset) {
      state.page = 1;
      state.items = [];
      if (slot.isConnected) slot.innerHTML = gridSkeleton(12);
    } else {
      const more = slot.querySelector('[data-load-more]');
      if (more) more.textContent = 'Loading…';
    }

    const page = reset ? 1 : state.page;
    try {
      let items = [];
      let hasNext = false;
      if (state.type === 'anime') {
        const catalog = CATALOGS.find((c) => c.id === state.catalog) || CATALOGS[0];
        const d = await api.animeCatalog({ page, sort: catalog.sort, perPage: 24 });
        items = d.items.map(animeCard);
        hasNext = d.hasNext;
      } else if (state.type === 'movie' || state.type === 'tv') {
        const d = await api.moviesSearch({ type: state.type, page });
        items = d.items.map(movieCard);
        hasNext = d.hasNext;
      } else if (state.type === 'manga') {
        const entry = await defaultSource();
        if (entry) {
          const d = await extPopular(entry, page);
          items = d.items.map(mangaCard);
          hasNext = !!d.hasNext;
        } else {
          const d = await api.mangaSearch({ page, limit: 24 });
          items = d.items.map(mangaCard);
          hasNext = !!d.hasNext;
        }
      }
      if (token !== state.token || !current() || !slot.isConnected) return;
      state.items = state.items.concat(items);
      state.hasNext = hasNext;
      state.page = page + 1;
      state.loading = false;
      renderGrid(slot, false);
    } catch (e) {
      if (token !== state.token || !current() || !slot.isConnected) return;
      state.loading = false;
      slot.innerHTML = emptyCard({
        iconName: 'cloud_off',
        title: 'Could not load this list',
        text: `${(e && e.message) || 'network error'}. Check the connection and try again.`,
      });
    }
  }

  async function defaultPopularCards(limit = 20) {
    const entry = await defaultSource();
    if (entry) {
      const d = await extPopular(entry, 1);
      return { title: `Manga · ${entry.name}`, cards: d.items.map(mangaCard) };
    }
    const d = await api.mangaTrending(limit);
    return { title: 'Manga', cards: d.items.map(mangaCard) };
  }

  function paintDiscoverAll(slot, token) {
    const shelves = [
      { id: 'anime', title: 'Trending Anime', more: '/search?type=anime', load: () => api.animeCatalog({ perPage: 20 }).then((d) => d.items.map(animeCard)) },
      { id: 'movies', title: 'Movies', more: '/search?type=movie', load: () => api.moviesSearch({ type: 'movie' }).then((d) => d.items.map(movieCard)) },
      { id: 'tv', title: 'TV Series', more: '/search?type=tv', load: () => api.moviesSearch({ type: 'tv' }).then((d) => d.items.map(movieCard)) },
      { id: 'manga', title: 'Manga', more: '/search?type=manga', load: () => defaultPopularCards(20) },
    ];
    slot.innerHTML = shelves.map((s) => `<div data-ds="${s.id}">${shelfSkeleton(s.title)}</div>`).join('');
    shelves.forEach((s) => {
      s.load()
        .then((out) => {
          if (token !== state.token || !current() || !slot.isConnected) return;
          const cards = Array.isArray(out) ? out : (out && out.cards) || [];
          const title = (!Array.isArray(out) && out && out.title) || s.title;
          const el = slot.querySelector(`[data-ds="${s.id}"]`);
          if (el) el.innerHTML = cards.length ? shelf(title, cards, s.more) : shelfNote(title, 'Nothing here right now.');
        })
        .catch((e) => {
          if (token !== state.token || !current() || !slot.isConnected) return;
          const el = slot.querySelector(`[data-ds="${s.id}"]`);
          if (el) el.innerHTML = shelfNote(s.title, `Could not load this shelf (${(e && e.message) || 'network error'}).`);
        });
    });
  }

  function paintMangaShelves(container, token) {
    container.innerHTML = '';
    const note = body.querySelector('#manga-default-note');
    enabledSources().then((entries) => {
      if (token !== state.token || !current() || !container.isConnected) return;
      const wanted = defaultSourceId();
      const primary = entries.find((entry) => entry.id === wanted) || null;
      if (note) {
        note.innerHTML = `Default source: <strong>${esc(primary ? primary.name : 'MangaFire')}</strong>${primary ? ` · ${esc(langLabel(primary.lang))}` : ''} · <a href="/settings" data-link>Change</a>`;
      }
      const extras = entries.filter((entry) => !primary || entry.id !== primary.id);
      const shelves = [];
      if (primary) {
        shelves.push({
          heading: 'MangaFire',
          load: () => api.mangaSearch({ page: 1, limit: 24 }).then((d) => d.items.map(mangaCard)),
        });
      }
      extras.forEach((entry) => shelves.push({
        heading: `${entry.name} · ${langLabel(entry.lang)}`,
        load: () => extPopular(entry, 1).then((result) => result.items.map(mangaCard)),
      }));
      if (!shelves.length) return;
      container.innerHTML = shelves.map((s, i) => `<div data-ms="${i}">${shelfSkeleton(s.heading)}</div>`).join('');
      shelves.forEach((s, i) => {
        s.load().then((cards) => {
          if (token !== state.token || !current() || !container.isConnected) return;
          const el = container.querySelector(`[data-ms="${i}"]`);
          if (!el) return;
          el.innerHTML = cards.length ? shelf(s.heading, cards) : shelfNote(s.heading, 'Nothing here right now.');
        }).catch((e) => {
          if (token !== state.token || !current() || !container.isConnected) return;
          const el = container.querySelector(`[data-ms="${i}"]`);
          if (el) el.innerHTML = shelfNote(s.heading, `Could not load this source (${(e && e.message) || 'network error'}).`);
        });
      });
    }).catch(() => {});
  }

  function paintDiscover() {
    const token = ++state.token;
    const recent = getSearches();
    const showRecent = state.focused && recent.length > 0;
    body.innerHTML = `
      ${showRecent ? `<div class="recent">
        <h2 class="recent-title">Recent searches</h2>
        <div class="recent-chips">${recent.map((q) => `<button class="chip" type="button" data-recent="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      </div>` : ''}
      <div class="chips" role="tablist" aria-label="Browse by type">
        ${TYPES.map((t) => `<button class="chip${state.type === t.id ? ' active' : ''}" type="button" role="tab" aria-selected="${state.type === t.id}" data-type="${t.id}">${t.label}</button>`).join('')}
      </div>
      ${state.type === 'anime' ? `<div class="chips" role="tablist" aria-label="Anime sort" style="margin-top:-8px">
        ${CATALOGS.map((c) => `<button class="chip${state.catalog === c.id ? ' active' : ''}" type="button" role="tab" aria-selected="${state.catalog === c.id}" data-catalog="${c.id}">${c.label}</button>`).join('')}
      </div>` : ''}
      ${state.type === 'manga' ? '<div id="manga-default-note" class="manga-default-note"></div>' : ''}
      <div id="discover-slot"></div>
      ${state.type === 'manga' ? '<div id="manga-source-shelves"></div>' : ''}`;

    body.querySelectorAll('[data-recent]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (debounce) clearTimeout(debounce);
        input.value = btn.dataset.recent;
        state.query = btn.dataset.recent;
        clearBtn.hidden = false;
        syncUrl();
        paint();
      });
    });
    body.querySelectorAll('[data-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.type = btn.dataset.type;
        state.catalog = 'trending';
        state.page = 1;
        state.items = [];
        state.loading = false;
        syncUrl();
        paint();
      });
    });
    body.querySelectorAll('[data-catalog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.catalog = btn.dataset.catalog;
        state.page = 1;
        state.items = [];
        state.loading = false;
        syncUrl();
        paint();
      });
    });

    const slot = body.querySelector('#discover-slot');
    if (state.type === 'all') {
      paintDiscoverAll(slot, token);
    } else {
      loadDiscover(slot, token, true);
    }
    if (state.type === 'manga') {
      const extra = body.querySelector('#manga-source-shelves');
      if (extra) paintMangaShelves(extra, token);
    }
  }

  /* -------------------------------------------------------------- results */

  function paintResults() {
    const token = ++state.token;
    const q = state.query;
    body.innerHTML = `<div id="search-core">${shelfSkeleton('Anime')}${shelfSkeleton('Movies & Series')}${shelfSkeleton('Manga')}</div>
      <div id="search-source-shelves"></div>
      <div id="search-notes"></div>`;

    let coreDone = false;
    let sourcesDone = false;
    let coreSections = [];
    let sourceCount = 0;
    const failed = [];
    const sourceFailed = [];

    const stillHere = () => token === state.token && current() && body.isConnected;

    const finish = () => {
      if (!coreDone || !sourcesDone) return;
      if (!stillHere()) return;
      const notes = [];
      if (failed.length) notes.push(`Some sources could not be reached (${esc(failed.join(', '))}).`);
      if (sourceFailed.length) {
        notes.push(`Could not search ${esc(sourceFailed.slice(0, 4).join(', '))}${sourceFailed.length > 4 ? ` and ${sourceFailed.length - 4} more` : ''}.`);
      }
      if (coreSections.length || sourceCount) {
        addSearch(q);
        const holder = body.querySelector('#search-notes');
        if (holder) holder.innerHTML = notes.map((note) => `<p class="note error">${note}</p>`).join('');
      } else if (failed.length === 3) {
        body.innerHTML = emptyCard({
          iconName: 'cloud_off',
          title: 'Search is not reachable right now',
          text: 'Check the connection and try again.',
        });
      } else {
        body.innerHTML = emptyCard({
          iconName: 'search',
          title: `No results for “${q}”`,
          text: 'Try another spelling, a shorter title, or browse a category instead.',
        });
      }
    };

    enabledSources().catch(() => []).then((entries) => {
      const wanted = defaultSourceId();
      const primary = entries.find((entry) => entry.id === wanted) || null;
      const extras = entries.filter((entry) => !primary || entry.id !== primary.id);
      const shelfPlans = [];
      if (primary) {
        shelfPlans.push({
          heading: 'MangaFire',
          sourceName: 'MangaFire',
          load: () => api.mangaSearch({ q, limit: 24 }).then((d) => d.items.map(mangaCard)),
        });
      }
      extras.forEach((entry) => shelfPlans.push({
        heading: `${entry.name} · ${langLabel(entry.lang)}`,
        sourceName: entry.name,
        load: () => extSearch(entry, q, 1).then((result) => result.items.map(mangaCard)),
      }));

      const wrap = body.querySelector('#search-source-shelves');
      if (wrap && shelfPlans.length) {
        wrap.innerHTML = shelfPlans.map((s, i) => `<div data-ss="${i}">${shelfSkeleton(s.heading)}</div>`).join('');
      }
      Promise.all((wrap ? shelfPlans : []).map(async (s, i) => {
        try {
          const cards = await s.load();
          if (cards.length) sourceCount += 1;
          if (stillHere() && wrap && body.contains(wrap)) {
            const slot = wrap.querySelector(`[data-ss="${i}"]`);
            if (slot) slot.innerHTML = cards.length ? shelf(s.heading, cards) : '';
          }
        } catch (e) {
          sourceFailed.push(s.sourceName);
          if (stillHere() && wrap && body.contains(wrap)) {
            const slot = wrap.querySelector(`[data-ss="${i}"]`);
            if (slot) slot.innerHTML = shelfNote(s.heading, `Could not search this source (${(e && e.message) || 'network error'}).`);
          }
        }
      })).then(() => {
        sourcesDone = true;
        finish();
      });

      const mangaCore = primary
        ? extSearch(primary, q, 1).then((result) => ({ heading: `Manga · ${primary.name}`, cards: result.items || [] }))
        : api.mangaSearch({ q, limit: 24 }).then((d) => ({ heading: 'Manga', cards: d.items || [] }));
      Promise.allSettled([
        api.animeCatalog({ q, perPage: 24 }),
        api.moviesSearch({ q, page: 1 }),
        mangaCore,
      ]).then((results) => {
        if (!stillHere()) return;
        const anime = results[0].status === 'fulfilled' ? results[0].value : null;
        const movies = results[1].status === 'fulfilled' ? results[1].value : null;
        const manga = results[2].status === 'fulfilled' ? results[2].value : null;
        const sections = [];
        if (anime) {
          if (anime.items.length) sections.push(shelf('Anime', anime.items.map(animeCard)));
        } else failed.push('anime');
        if (movies) {
          if (movies.items.length) sections.push(shelf('Movies & Series', movies.items.map(movieCard)));
        } else failed.push('movies');
        if (manga) {
          if (manga.cards.length) {
            sourceCount += 1;
            sections.push(shelf(manga.heading, manga.cards.map(mangaCard)));
          }
        } else if (primary) {
          sourceFailed.push(primary.name);
        } else {
          failed.push('manga');
        }
        coreSections = sections;
        const holder = body.querySelector('#search-core');
        if (holder) holder.innerHTML = sections.join('');
        coreDone = true;
        finish();
      });
    }).catch(() => {
      sourcesDone = true;
      coreDone = true;
      finish();
    });
  }

  function paint() {
    if (!body.isConnected || !current()) return;
    if (!state.query) paintDiscover();
    else paintResults();
  }

  /* ---------------------------------------------------------------- events */

  input.addEventListener('input', () => {
    state.query = input.value.trim();
    clearBtn.hidden = !input.value;
    syncUrl();
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => { debounce = null; paint(); }, 360);
  });
  input.addEventListener('focus', () => {
    const was = state.focused;
    state.focused = true;
    if (!was && state.rendered && !state.query) paint();
  });
  input.addEventListener('blur', () => { state.focused = false; });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (debounce) { clearTimeout(debounce); debounce = null; }
    paint();
    input.blur();
  });
  clearBtn.addEventListener('click', () => {
    if (debounce) { clearTimeout(debounce); debounce = null; }
    input.value = '';
    state.query = '';
    clearBtn.hidden = true;
    syncUrl();
    input.focus();
    paint();
  });

  if (ctx) {
    ctx.onCleanup(() => {
      alive = false;
      if (debounce) clearTimeout(debounce);
    });
  }

  paint();
  state.rendered = true;
  if (window.matchMedia && window.matchMedia('(min-width: 761px)').matches) {
    input.focus({ preventScroll: true });
  }
}
