// anime.js — the anime title page: desktop-style hero, Play pill with icon
// actions, episode rail, seasons strip and recommendations. Streams open in
// the shared stream picker and embed player (player.js).

import * as api from './api.js';
import {
  esc, icon, animeCard, detailSkeleton, errorPage, toast,
} from './ui.js';
import * as store from './store.js';
import { openStreamPicker, openPlayer } from './player.js';
import { formatLabel } from './home.js';

// The provider that played last time: it leads the source list, so auto-play
// lands on the embed that worked instead of whichever one LunarX listed first.
const LAST_PROVIDER_KEY = 'sekai:web:anime-provider:v1';

function lastProvider() {
  try { return localStorage.getItem(LAST_PROVIDER_KEY) || ''; } catch { return ''; }
}

function rememberProvider(label) {
  if (!label) return;
  try { localStorage.setItem(LAST_PROVIDER_KEY, label); } catch { /* private mode */ }
}

function metaBits(details) {
  const bits = [];
  if (details.year) bits.push(`<span>${esc(details.year)}</span>`);
  if (details.format) bits.push(`<span>${esc(formatLabel(details.format))}</span>`);
  if (details.eps) bits.push(`<span>${Number(details.eps)} eps</span>`);
  if (details.score) bits.push(`<span class="score">★ ${(details.score / 10).toFixed(1)}</span>`);
  return bits.map((b, i) => `${i ? '<span class="dot"></span>' : ''}${b}`).join('');
}

function epCard(e, watched) {
  const n = Number(e.number);
  const title = e.title || '';
  const sub = title || e.description || '';
  return `<button class="ep-card${watched ? ' watched' : ''}" type="button" data-ep="${n}" aria-label="Play episode ${n}">
    <span class="ep-thumb">
      ${e.img ? `<img src="${esc(e.img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">` : ''}
      <span class="ep-num">EP ${n}</span>
      ${watched ? `<span class="ep-watched">${icon('check')}</span>` : ''}
      <span class="ep-play"><span>${icon('play')}</span></span>
    </span>
    <span class="ep-info">
      <span class="ep-name">Episode ${n}</span>
      <span class="ep-sub">${esc(sub)}</span>
    </span>
  </button>`;
}

export async function renderAnime(root, { id, params, ctx }) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());
  if (ctx) ctx.onCleanup(() => { alive = false; });

  root.innerHTML = detailSkeleton();

  let details;
  let episodes = [];
  try {
    const [d, e] = await Promise.all([
      api.animeDetails(id),
      api.animeEpisodes(id).catch(() => []),
    ]);
    details = d;
    episodes = (Array.isArray(e) ? e : []).filter((ep) => Number.isFinite(Number(ep && ep.number)));
  } catch (e) {
    if (current()) root.innerHTML = errorPage('Could not load this title', (e && e.message) || 'Network error');
    return;
  }
  if (!current()) return;

  const key = store.itemKey('anime', details.id);
  const epNumbers = episodes.map((e) => Number(e.number));
  const maxEp = epNumbers.length ? Math.max(...epNumbers) : 0;
  const totalEps = Math.max(1, Number(details.eps) || episodes.length || 1);

  let expandedDesc = false;
  let showAllEps = false;
  let seasons = [];

  function paintSeasons() {
    const slot = root.querySelector('#season-slot');
    if (!slot) return;
    if (seasons.length < 2) { slot.innerHTML = ''; return; }
    let at = seasons.findIndex((s) => Number(s.id) === Number(details.id));
    if (at < 0) at = 0;
    slot.innerHTML = `<div class="chips" role="tablist" aria-label="Seasons" style="padding:0;margin:0 0 4px">
      ${seasons.map((s, i) => `<a class="chip${i === at ? ' active' : ''}" href="/anime/${Number(s.id)}" data-link aria-label="Season ${i + 1}: ${esc(s.title)}">S${i + 1}${s.year ? ` · ${s.year}` : ''}</a>`).join('')}
    </div>`;
  }

  function savedEntry() {
    const meta = [
      details.year,
      details.format ? formatLabel(details.format) : '',
      details.eps ? `${details.eps} eps` : '',
      details.score ? `★ ${(details.score / 10).toFixed(1)}` : '',
    ].filter(Boolean).join(' · ');
    return {
      key,
      kind: 'anime',
      id: Number(details.id),
      href: `/anime/${Number(details.id)}`,
      title: details.title,
      cover: details.cover,
      meta,
      // Episode count when saved: the Library compares it with the latest
      // episode to mark a new one (library.js).
      total: Math.max(Number(details.eps) || 0, maxEp),
    };
  }

  function pickEpisode(ep, { auto = false } = {}) {
    const n = Math.max(1, Number(ep) || 1);
    const epObj = episodes.find((e) => Number(e.number) === n);
    const epTitle = epObj && epObj.title ? epObj.title : '';
    const sub = `${details.title} · S1 · E${n}${epTitle ? ` · ${epTitle}` : ''}`;
    const openPicker = () => openStreamPicker({
      heading: 'Select a stream',
      sub,
      load: () => api.animeSources(details.id, n, lastProvider()),
      onPick: (source) => playEpisode(n, source),
      onClose: () => { if (current()) paint(); },
    });
    if (!auto) { openPicker(); return; }
    api.animeSources(details.id, n, lastProvider())
      .then((sources) => {
        if (!current()) return;
        if (sources.length) playEpisode(n, sources[0]);
        else openPicker();
      })
      .catch(() => { if (current()) openPicker(); });
  }

  function playEpisode(ep, source) {
    const n = Math.max(1, Number(ep) || 1);
    rememberProvider(source && source.label);
    const epObj = episodes.find((e) => Number(e.number) === n);
    const epTitle = epObj && epObj.title ? epObj.title : '';
    store.recordPlayback({
      key,
      kind: 'anime',
      id: Number(details.id),
      title: details.title,
      cover: details.cover,
      backdrop: details.banner || details.cover,
      season: 1,
      ep: n,
      epTitle,
      total: totalEps,
      sub: `E${n}${epTitle ? ` · ${epTitle}` : ''}`,
    });
    if (current()) paint();
    const last = Math.max(totalEps, maxEp);
    openPlayer({
      title: details.title,
      sub: `S1 · E${n}${epTitle ? ` · ${epTitle}` : ''} · ${source.label || 'Source'}`,
      url: source.url,
      onSources: () => pickEpisode(n),
      onNext: n < last ? () => pickEpisode(n + 1) : null,
      nextLabel: 'Next episode',
      onClose: () => { if (current()) paint(); },
    });
  }

  function paint() {
    if (!current()) return;
    const progress = store.getProgress(key);
    const saved = store.isSaved(key);
    const allSeen = epNumbers.length > 0 && store.allWatched(key, epNumbers, 'anime', 1);
    const resumeEp = progress && epNumbers.includes(Number(progress.ep)) ? Number(progress.ep) : (epNumbers.includes(1) ? 1 : (epNumbers[0] || 1));
    const playLabel = progress ? `Resume E${Number(progress.ep) || 1}` : (episodes.length ? `Play E${resumeEp}` : 'Play');
    const desc = details.description || '';
    const genres = (details.genres || []).slice(0, 5).join(' • ');
    const recs = details.recommendations || [];
    const shownEps = showAllEps ? episodes : episodes.slice(0, 60);
    const backdrop = details.banner || details.cover || '';

    root.innerHTML = `
      <section class="detail-hero">
        <img class="detail-hero-bg" src="${esc(backdrop)}" alt="" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">
        <div class="detail-hero-fade top"></div>
        <div class="detail-hero-fade horizontal"></div>
        <div class="detail-hero-fade bottom"></div>
        <button class="detail-back" type="button" data-back aria-label="Go back">${icon('arrow_back')}</button>
        <div class="detail-hero-inner">
          <h1 class="detail-title">${esc(details.title)}</h1>
          <div class="detail-meta">${metaBits(details)}</div>
          ${genres ? `<div class="detail-genres">${esc(genres)}</div>` : ''}
          ${desc ? `<p class="detail-desc${expandedDesc ? '' : ' clamped'}" id="detail-desc">${esc(desc)}</p>
            ${desc.length > 260 ? `<button class="detail-more" type="button" data-more-desc>${expandedDesc ? 'Less' : 'More'}</button>` : ''}` : ''}
          <div class="detail-actions">
            <button class="play-btn" type="button" data-play>${icon('play')}<span>${esc(playLabel)}</span></button>
            <button class="icon-btn${saved ? ' active' : ''}" type="button" data-save title="${saved ? 'Remove from library' : 'Add to library'}" aria-label="${saved ? 'Remove from library' : 'Add to library'}" aria-pressed="${saved}">${icon(saved ? 'bookmark' : 'bookmark_border')}</button>
            <button class="icon-btn${allSeen ? ' active' : ''}" type="button" data-watched title="${allSeen ? 'Mark as unwatched' : 'Mark as watched'}" aria-label="${allSeen ? 'Mark as unwatched' : 'Mark as watched'}" aria-pressed="${allSeen}">${icon(allSeen ? 'check_circle' : 'check_circle_outline')}</button>
            ${episodes.length > 1 ? `<button class="icon-btn" type="button" data-shuffle title="Random episode" aria-label="Random episode">${icon('shuffle')}</button>` : ''}
          </div>
        </div>
      </section>
      <div class="detail-body">
        <div id="season-slot"></div>
        <section class="section">
          <div class="section-head">
            <h2 class="section-title">Episodes</h2>
            ${episodes.length ? `<span class="section-note">${episodes.length} episode${episodes.length === 1 ? '' : 's'}</span>` : ''}
          </div>
          ${episodes.length
    ? `<div class="ep-row">${shownEps.map((e) => epCard(e, store.isWatched(key, Number(e.number), 'anime', 1))).join('')}</div>
       ${episodes.length > shownEps.length ? `<div class="load-more-wrap" style="padding-top:10px"><button class="btn btn-soft" type="button" data-all-eps>Show all ${episodes.length} episodes</button></div>` : ''}`
    : '<p class="shelf-note" style="padding:0">No episodes are listed for this title yet.</p>'}
        </section>
        ${recs.length ? `<section class="section">
          <div class="section-head"><h2 class="section-title">Recommended</h2></div>
          <div class="shelf-row" style="padding-left:0;padding-right:0">${recs.map(animeCard).join('')}</div>
        </section>` : ''}
      </div>`;

    paintSeasons();

    const back = root.querySelector('[data-back]');
    if (back) back.addEventListener('click', () => { if (history.state && history.state.sekai) history.back(); else window.location.assign('/'); });

    root.querySelector('[data-play]')?.addEventListener('click', () => {
      if (!episodes.length) { toast('No episodes are listed for this title yet.'); return; }
      pickEpisode(resumeEp);
    });

    root.querySelector('[data-save]')?.addEventListener('click', () => {
      const on = store.toggleSaved(savedEntry());
      toast(on ? 'Added to library' : 'Removed from library');
      paint();
    });

    root.querySelector('[data-watched]')?.addEventListener('click', () => {
      if (!epNumbers.length) { toast('No episodes are listed for this title yet.'); return; }
      store.setAllWatched(key, epNumbers, 'anime', 1, !allSeen);
      paint();
    });

    root.querySelector('[data-shuffle]')?.addEventListener('click', () => {
      if (!episodes.length) return;
      const pick = episodes[Math.floor(Math.random() * episodes.length)];
      pickEpisode(Number(pick.number));
    });

    root.querySelector('[data-more-desc]')?.addEventListener('click', () => {
      expandedDesc = !expandedDesc;
      paint();
    });
    root.querySelector('[data-all-eps]')?.addEventListener('click', () => {
      showAllEps = true;
      paint();
    });
    root.querySelectorAll('[data-ep]').forEach((btn) => {
      btn.addEventListener('click', () => pickEpisode(Number(btn.dataset.ep)));
    });
  }

  paint();

  api.animeSeasons(details.id)
    .then((body) => {
      if (!current()) return;
      const chain = body && Array.isArray(body.data) ? body.data : [];
      if (chain.length < 2) return;
      seasons = chain;
      paintSeasons();
    })
    .catch(() => { /* the seasons strip is optional */ });

  if (params && params.get('play') === '1') {
    const wantEp = Math.max(1, Number(params.get('ep')) || 1);
    try { history.replaceState({ sekai: true }, '', `/anime/${Number(details.id)}`); } catch (e) { /* ignore */ }
    if (!episodes.length) {
      toast('No episodes are listed for this title yet.');
    } else {
      const target = epNumbers.includes(wantEp) ? wantEp : (epNumbers.includes(1) ? 1 : epNumbers[0]);
      pickEpisode(target, { auto: true });
    }
  }
}
