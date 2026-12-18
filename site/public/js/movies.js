// movies.js — film and series title pages. Details, seasons and episodes come
// from TMDB through the Worker's /api/fmovies routes; streams are the six
// embed doors the Worker probes (unavailable ones are disabled in the picker).

import * as api from './api.js';
import {
  esc, icon, detailSkeleton, errorPage, skeletonCards, toast,
} from './ui.js';
import * as store from './store.js';
import { openStreamPicker, openPlayer } from './player.js';

function metaBits(details, isTv) {
  const bits = [];
  if (details.year) bits.push(`<span>${esc(details.year)}</span>`);
  bits.push(`<span>${isTv ? 'Series' : 'Movie'}</span>`);
  if (isTv && details.numberOfSeasons) bits.push(`<span>${Number(details.numberOfSeasons)} season${Number(details.numberOfSeasons) === 1 ? '' : 's'}</span>`);
  if (isTv && details.numberOfEpisodes) bits.push(`<span>${Number(details.numberOfEpisodes)} episodes</span>`);
  if (details.score) bits.push(`<span class="score">★ ${Number(details.score).toFixed(1)}</span>`);
  return bits.map((b, i) => `${i ? '<span class="dot"></span>' : ''}${b}`).join('');
}

function episodeCard(ep, watched) {
  const n = Number(ep.n);
  const title = ep.title || `Episode ${n}`;
  return `<button class="ep-card simple" type="button" data-ep="${n}" aria-label="Play episode ${n}: ${esc(title)}">
    <span class="ep-simple">
      <span class="num">${n}</span>
      <span class="name">${esc(title)}</span>
      ${watched ? `<span class="ep-watched">${icon('check')}</span>` : ''}
    </span>
  </button>`;
}

export async function renderMovies(root, { type, slug, params, ctx }) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());
  if (ctx) ctx.onCleanup(() => { alive = false; });

  root.innerHTML = detailSkeleton();

  let details;
  try {
    details = await api.movieDetails(type, slug);
  } catch (e) {
    if (current()) root.innerHTML = errorPage('Could not load this title', (e && e.message) || 'Network error');
    return;
  }
  if (!current()) return;

  const isTv = details.type === 'tv' || type === 'tv';
  const showSlug = details.slug || slug;
  const key = store.itemKey(isTv ? 'tv' : 'movie', showSlug);
  const seasonList = Array.isArray(details.seasons) ? details.seasons.filter((n) => Number.isFinite(Number(n))) : [];

  let season = Math.max(1, Number(params && params.get('season')) || (seasonList[0] ? Number(seasonList[0]) : 1));
  let episodes = [];
  let episodesError = '';
  let episodesLoading = isTv;
  let expandedDesc = false;

  if (isTv) {
    try {
      episodes = await api.tvEpisodes(showSlug, season);
      episodesError = '';
    } catch (e) {
      episodesError = (e && e.message) || 'network error';
    }
    episodesLoading = false;
  }
  if (!current()) return;

  function savedEntry() {
    const meta = [
      isTv ? 'Series' : 'Movie',
      details.year,
      details.score ? `★ ${Number(details.score).toFixed(1)}` : '',
    ].filter(Boolean).join(' · ');
    return {
      key,
      kind: isTv ? 'tv' : 'movie',
      id: showSlug,
      slug: showSlug,
      href: `/movies/${isTv ? 'tv' : 'movie'}/${encodeURIComponent(showSlug)}`,
      title: details.title,
      cover: details.poster,
      meta,
    };
  }

  function fetchSources(s, n) {
    return api.movieSources(isTv ? 'tv' : 'movie', showSlug, s, n);
  }

  function startEpisode(s, n, epTitle, source) {
    const seasonN = Math.max(1, Number(s) || 1);
    const epN = Math.max(1, Number(n) || 1);
    store.recordPlayback({
      key,
      kind: isTv ? 'tv' : 'movie',
      id: showSlug,
      slug: showSlug,
      title: details.title,
      cover: details.poster,
      backdrop: details.backdrop || details.poster,
      season: isTv ? seasonN : 1,
      ep: isTv ? epN : 1,
      epTitle: epTitle || '',
      total: isTv ? (Number(details.numberOfEpisodes) || 1) : 1,
      sub: isTv ? `S${seasonN} · E${epN}` : 'Movie',
    });
    if (current()) paint();
    const total = Number(details.numberOfEpisodes) || 0;
    openPlayer({
      title: details.title,
      sub: `${isTv ? `S${seasonN} · E${epN}${epTitle ? ` · ${epTitle}` : ''}` : 'Movie'} · ${source.label || 'Source'}`,
      url: source.url,
      onSources: () => pickEpisode(seasonN, epN, epTitle),
      onNext: isTv && (!total || epN < total) ? () => pickEpisode(seasonN, epN + 1, '') : null,
      nextLabel: 'Next episode',
      onClose: () => { if (current()) paint(); },
    });
  }

  function pickEpisode(s, n, epTitle, { auto = false } = {}) {
    const seasonN = Math.max(1, Number(s) || 1);
    const epN = Math.max(1, Number(n) || 1);
    const sub = `${details.title} · ${isTv ? `S${seasonN} · E${epN}${epTitle ? ` · ${epTitle}` : ''}` : 'Movie'}`;
    const openPicker = () => openStreamPicker({
      heading: 'Select a stream',
      sub,
      load: () => fetchSources(seasonN, epN),
      onPick: (source) => startEpisode(seasonN, epN, epTitle, source),
      onClose: () => { if (current()) paint(); },
    });
    if (!auto) { openPicker(); return; }
    fetchSources(seasonN, epN)
      .then((sources) => {
        if (!current()) return;
        const first = sources.find((x) => x.ok !== false);
        if (first) startEpisode(seasonN, epN, epTitle, first);
        else openPicker();
      })
      .catch(() => { if (current()) openPicker(); });
  }

  async function selectSeason(next) {
    const s = Math.max(1, Number(next) || 1);
    if (s === season && !episodesError) return;
    season = s;
    episodes = [];
    episodesError = '';
    episodesLoading = true;
    paint();
    try {
      episodes = await api.tvEpisodes(showSlug, season);
    } catch (e) {
      episodesError = (e && e.message) || 'network error';
    }
    episodesLoading = false;
    if (current()) paint();
  }

  function paint() {
    if (!current()) return;
    const progress = store.getProgress(key);
    const saved = store.isSaved(key);
    const movieWatched = !isTv && store.isWatched(key, 1, 'movie', 1);
    const playLabel = isTv
      ? (progress ? `Resume S${Number(progress.season) || 1} E${Number(progress.ep) || 1}` : `Play S${season} E1`)
      : (progress ? 'Play again' : 'Play');
    const desc = details.description || '';
    const genres = (details.genres || []).slice(0, 5).join(' • ');
    const backdrop = details.backdrop || details.poster || '';
    const cast = Array.isArray(details.cast) ? details.cast.slice(0, 16) : [];

    const infoCards = [];
    if (Array.isArray(details.creator) && details.creator.length) {
      infoCards.push({ k: isTv ? 'Created by' : 'Director', v: details.creator.join(', ') });
    }
    if (details.genres && details.genres.length) infoCards.push({ k: 'Genres', v: details.genres.join(', ') });
    if (details.year) infoCards.push({ k: 'Release year', v: String(details.year) });
    if (details.score) infoCards.push({ k: 'Score', v: `${Number(details.score).toFixed(1)} / 10` });
    if (isTv && details.numberOfSeasons) infoCards.push({ k: 'Seasons', v: String(details.numberOfSeasons) });
    if (isTv && details.numberOfEpisodes) infoCards.push({ k: 'Episodes', v: String(details.numberOfEpisodes) });

    root.innerHTML = `
      <section class="detail-hero">
        <img class="detail-hero-bg" src="${esc(backdrop)}" alt="" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">
        <div class="detail-hero-fade top"></div>
        <div class="detail-hero-fade horizontal"></div>
        <div class="detail-hero-fade bottom"></div>
        <button class="detail-back" type="button" data-back aria-label="Go back">${icon('arrow_back')}</button>
        <div class="detail-hero-inner">
          <h1 class="detail-title">${esc(details.title)}</h1>
          <div class="detail-meta">${metaBits(details, isTv)}</div>
          ${genres ? `<div class="detail-genres">${esc(genres)}</div>` : ''}
          ${desc ? `<p class="detail-desc${expandedDesc ? '' : ' clamped'}" id="detail-desc">${esc(desc)}</p>
            ${desc.length > 260 ? `<button class="detail-more" type="button" data-more-desc>${expandedDesc ? 'Less' : 'More'}</button>` : ''}` : ''}
          <div class="detail-actions">
            <button class="play-btn" type="button" data-play>${icon('play')}<span>${esc(playLabel)}</span></button>
            <button class="icon-btn${saved ? ' active' : ''}" type="button" data-save title="${saved ? 'Remove from library' : 'Add to library'}" aria-label="${saved ? 'Remove from library' : 'Add to library'}" aria-pressed="${saved}">${icon(saved ? 'bookmark' : 'bookmark_border')}</button>
            ${isTv ? '' : `<button class="icon-btn${movieWatched ? ' active' : ''}" type="button" data-watched title="${movieWatched ? 'Mark as unwatched' : 'Mark as watched'}" aria-label="${movieWatched ? 'Mark as unwatched' : 'Mark as watched'}" aria-pressed="${movieWatched}">${icon(movieWatched ? 'check_circle' : 'check_circle_outline')}</button>`}
          </div>
        </div>
      </section>
      <div class="detail-body">
        ${isTv ? `<section class="section">
          <div class="section-head">
            <h2 class="section-title">Episodes</h2>
            ${!episodesLoading && !episodesError && episodes.length ? `<span class="section-note">Season ${season} · ${episodes.length} episode${episodes.length === 1 ? '' : 's'}</span>` : ''}
          </div>
          ${seasonList.length > 1 ? `<div class="chips" role="tablist" aria-label="Seasons" style="padding:0;margin-bottom:12px">
            ${seasonList.map((s) => `<button class="chip${Number(s) === Number(season) ? ' active' : ''}" type="button" data-season="${Number(s)}">Season ${Number(s)}</button>`).join('')}
          </div>` : ''}
          ${episodesLoading
    ? `<div class="shelf-row" style="padding-left:0;padding-right:0">${skeletonCards(4)}</div>`
    : episodesError
      ? `<p class="shelf-note" style="padding:0">Could not load the episodes (${esc(episodesError)}). <button class="detail-more" type="button" data-retry-eps>Try again</button></p>`
      : episodes.length
        ? `<div class="ep-row">${episodes.map((ep) => episodeCard(ep, store.isWatched(key, Number(ep.n), 'tv', season))).join('')}</div>`
        : '<p class="shelf-note" style="padding:0">No episodes were listed for this season.</p>'}
        </section>` : ''}
        ${cast.length ? `<section class="section">
          <div class="section-head"><h2 class="section-title">Cast</h2></div>
          <div class="cast-row">${cast.map((name) => `<span class="person">${esc(name)}</span>`).join('')}</div>
        </section>` : ''}
        ${infoCards.length ? `<section class="section">
          <div class="section-head"><h2 class="section-title">Details</h2></div>
          <div class="info-grid">${infoCards.map((c) => `<div class="info-card"><div class="k">${esc(c.k)}</div><div class="v">${esc(c.v)}</div></div>`).join('')}</div>
        </section>` : ''}
      </div>`;

    root.querySelector('[data-back]')?.addEventListener('click', () => { if (history.state && history.state.sekai) history.back(); else window.location.assign('/'); });

    root.querySelector('[data-play]')?.addEventListener('click', () => {
      if (isTv) {
        const targetSeason = progress && progress.season ? Number(progress.season) : season;
        const targetEp = progress && progress.ep ? Number(progress.ep) : 1;
        pickEpisode(targetSeason, targetEp, progress && progress.epTitle ? progress.epTitle : '');
      } else {
        pickEpisode(1, 1, '');
      }
    });

    root.querySelector('[data-save]')?.addEventListener('click', () => {
      const on = store.toggleSaved(savedEntry());
      toast(on ? 'Added to library' : 'Removed from library');
      paint();
    });

    root.querySelector('[data-watched]')?.addEventListener('click', () => {
      store.setAllWatched(key, [1], 'movie', 1, !movieWatched);
      paint();
    });

    root.querySelector('[data-more-desc]')?.addEventListener('click', () => {
      expandedDesc = !expandedDesc;
      paint();
    });

    root.querySelector('[data-retry-eps]')?.addEventListener('click', () => {
      episodesError = '';
      episodesLoading = true;
      paint();
      api.tvEpisodes(showSlug, season)
        .then((list) => { episodes = list; episodesError = ''; })
        .catch((e) => { episodesError = (e && e.message) || 'network error'; })
        .finally(() => { episodesLoading = false; if (current()) paint(); });
    });

    root.querySelectorAll('[data-season]').forEach((btn) => {
      btn.addEventListener('click', () => selectSeason(Number(btn.dataset.season)));
    });
    root.querySelectorAll('[data-ep]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = Number(btn.dataset.ep);
        const ep = episodes.find((x) => Number(x.n) === n);
        pickEpisode(season, n, ep && ep.title ? ep.title : '');
      });
    });
  }

  paint();

  if (params && params.get('play') === '1') {
    const wantSeason = Math.max(1, Number(params.get('season')) || (isTv ? season : 1));
    const wantEp = Math.max(1, Number(params.get('ep')) || 1);
    try { history.replaceState({ sekai: true }, '', `/movies/${isTv ? 'tv' : 'movie'}/${encodeURIComponent(showSlug)}`); } catch (e) { /* ignore */ }
    pickEpisode(wantSeason, wantEp, '', { auto: true });
  }
}
