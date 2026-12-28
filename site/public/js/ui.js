// ui.js — small view helpers shared by every page: escaping, icons, poster
// cards, shelves, empty states, toasts and the one modal slot.

import { posterFor } from './api.js';

/* ------------------------------------------------------------------ escaping */

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* --------------------------------------------------------------------- icons */

const ICONS = {
  home: '<path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>',
  search: '<path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>',
  library: '<path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z"/>',
  settings: '<path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  add: '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>',
  check: '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>',
  bookmark: '<path d="M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z"/>',
  bookmark_border: '<path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15-5-2.18L7 18V5h10v13z"/>',
  check_circle: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>',
  check_circle_outline: '<path d="M16.59 7.58 10 14.17l-3.59-3.58L5 12l5 5 8-8zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z"/>',
  chevron: '<path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z"/>',
  chevron_left: '<path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/>',
  chevron_right: '<path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z"/>',
  arrow_back: '<path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/>',
  close: '<path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>',
  shuffle: '<path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/>',
  skip_next: '<path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/>',
  list: '<path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/>',
  open_in_new: '<path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/>',
  book: '<path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z"/>',
  error: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>',
  cloud_off: '<path d="M19.35 10.04A7.49 7.49 0 0 0 12 4c-1.48 0-2.85.43-4.01 1.17l1.46 1.46A5.497 5.497 0 0 1 17.5 10H19c1.66 0 3 1.34 3 3 0 1.13-.64 2.11-1.56 2.62l1.45 1.45C23.16 16.16 24 14.68 24 13c0-2.64-2.05-4.78-4.65-4.96zM3 5.27l2.75 2.74C2.56 8.15 0 10.77 0 14c0 3.31 2.69 6 6 6h11.73l2 2L21 20.73 4.27 4 3 5.27zM7.73 10l8 8H6c-2.21 0-4-1.79-4-4s1.79-4 4-4h1.73z"/>',
  star: '<path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>',
  person: '<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

/* --------------------------------------------------------------------- theme */

export function applyTheme(id) {
  const known = ['white', 'gold', 'jade', 'rose_gold', 'arctic_blue', 'graphite', 'crimson', 'ocean', 'violet', 'emerald', 'amber', 'rose'];
  document.documentElement.dataset.theme = known.includes(id) ? id : 'white';
}

/* --------------------------------------------------------------------- cards */

function joinMeta(parts) {
  return parts.filter((p) => p !== null && p !== undefined && p !== '').join(' · ');
}

export function posterCard(item) {
  const cover = item.cover
    ? `<img src="${esc(item.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">`
    : '';
  return `<a class="card" href="${esc(item.href)}" data-link title="${esc(item.title)}">
    <span class="card-poster"><span class="ph">${esc(item.title)}</span>${cover}${item.badge ? `<span class="card-badge">${icon(item.badge)}</span>` : ''}</span>
    <span class="card-title">${esc(item.title)}</span>
    ${item.meta ? `<span class="card-meta">${esc(item.meta)}</span>` : ''}
  </a>`;
}

export function landscapeCard(item) {
  const cover = item.cover
    ? `<img src="${esc(item.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">`
    : '';
  const pct = Math.round(Math.min(1, Math.max(0, Number(item.ratio) || 0)) * 100);
  return `<a class="card landscape" href="${esc(item.href)}" data-link title="${esc(item.title)}">
    <span class="card-poster">
      ${cover}
      <span class="card-scrim"></span>
      <span class="card-overlay">
        <span class="t">${esc(item.title)}</span>
        ${item.sub ? `<span class="s">${esc(item.sub)}</span>` : ''}
      </span>
      ${item.ratio ? `<span class="card-progress"><span style="width:${pct}%"></span></span>` : ''}
    </span>
  </a>`;
}

export function animeCard(a) {
  return posterCard({
    href: `/anime/${Number(a.id)}`,
    title: a.title,
    cover: a.cover,
    meta: joinMeta([a.format, a.year, a.eps ? `${a.eps} eps` : null, a.score ? `★ ${(a.score / 10).toFixed(1)}` : null]),
    kind: 'anime',
  });
}

export function movieCard(m) {
  return posterCard({
    href: `/movies/${m.type === 'tv' ? 'tv' : 'movie'}/${encodeURIComponent(m.slug)}`,
    title: m.title,
    cover: m.poster,
    meta: joinMeta([
      m.type === 'tv' ? 'Series' : 'Movie',
      m.year,
      m.score ? `★ ${Number(m.score).toFixed(1)}` : null,
    ]),
    kind: m.type === 'tv' ? 'tv' : 'movie',
  });
}

export function mangaCard(g) {
  const id = String(g.hid || g.id || '');
  const fromSource = /^ext\./.test(id) && g.title;
  return posterCard({
    href: `/manga/${encodeURIComponent(id)}${fromSource ? `?title=${encodeURIComponent(g.title)}` : ''}`,
    title: g.title,
    cover: posterFor(g, 'medium'),
    meta: joinMeta([
      g.type ? String(g.type).charAt(0).toUpperCase() + String(g.type).slice(1) : null,
      g.year,
      g.latestChapter ? `Ch. ${g.latestChapter}` : null,
    ]),
    kind: 'manga',
  });
}

/* ------------------------------------------------------------------- shelves */

export function shelf(title, cards, moreHref) {
  return `<section class="shelf">
    <div class="shelf-head">
      <h2 class="shelf-title">${esc(title)}</h2>
      ${moreHref ? `<a class="shelf-more" href="${esc(moreHref)}" data-link aria-label="See all ${esc(title)}" title="See all">${icon('chevron')}</a>` : ''}
    </div>
    <div class="shelf-scroller">
      <button class="shelf-arrow prev" type="button" data-shelf-scroll="prev" aria-label="Scroll ${esc(title)} left">${icon('chevron_left')}</button>
      <div class="shelf-row">${cards.join('')}</div>
      <button class="shelf-arrow next" type="button" data-shelf-scroll="next" aria-label="Scroll ${esc(title)} right">${icon('chevron_right')}</button>
    </div>
  </section>`;
}

export function shelfNote(title, text) {
  return `<section class="shelf">
    <div class="shelf-head"><h2 class="shelf-title">${esc(title)}</h2></div>
    <p class="shelf-note">${esc(text)}</p>
  </section>`;
}

export function skeletonCards(count = 8) {
  let html = '';
  for (let i = 0; i < count; i += 1) {
    html += `<div class="skel-card" aria-hidden="true"><div class="skel-poster shimmer"></div><div class="skel-line shimmer"></div><div class="skel-line short shimmer"></div></div>`;
  }
  return html;
}

export function shelfSkeleton(title) {
  return `<section class="shelf">
    <div class="shelf-head"><h2 class="shelf-title">${esc(title)}</h2></div>
    <div class="shelf-row">${skeletonCards(8)}</div>
  </section>`;
}

export function gridSkeleton(count = 12) {
  let html = '';
  for (let i = 0; i < count; i += 1) {
    html += `<div class="skel-card" aria-hidden="true" style="width:100%"><div class="skel-poster shimmer" style="aspect-ratio:.675;border-radius:12px"></div><div class="skel-line shimmer"></div><div class="skel-line short shimmer"></div></div>`;
  }
  return `<div class="poster-grid" aria-hidden="true">${html}</div>`;
}

export function emptyCard({ iconName = 'search', title, text, actionHref, actionLabel }) {
  return `<div class="empty-card">
    <span class="ico">${icon(iconName)}</span>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${actionHref ? `<a class="btn btn-primary" href="${esc(actionHref)}" data-link>${esc(actionLabel)}</a>` : ''}
  </div>`;
}

export function errorPage(title, text) {
  return `<div class="page"><div class="empty-card" style="margin:24px 0">
    <span class="ico">${icon('error')}</span>
    <h3>${esc(title)}</h3>
    <p>${esc(text)}</p>
    <a class="btn btn-primary" href="/home" data-link>Back to Home</a>
  </div></div>`;
}

export function detailSkeleton() {
  return `<section class="detail-hero"><div class="hero-skeleton" style="z-index:0"></div></section>
    <div class="detail-body">
      <section class="shelf"><div class="shelf-head"><h2 class="shelf-title">Episodes</h2></div><div class="shelf-row">${skeletonCards(4)}</div></section>
    </div>`;
}

/* --------------------------------------------------------------------- dates */

export function formatDate(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return '';
  const date = new Date(n * 1000);
  try {
    return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch (e) {
    return date.toISOString().slice(0, 10);
  }
}

/* --------------------------------------------------------------------- toast */

let toastTimer = null;
export function toast(message) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = `<div class="toast">${esc(message)}</div>`;
  const el = root.firstElementChild;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => { if (el.isConnected) el.remove(); }, 260);
  }, 2200);
}

/* -------------------------------------------------------------------- modals */

let currentModal = null;
let keyHandler = null;

export function closeModal() {
  if (keyHandler) {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  if (currentModal) {
    const old = currentModal;
    currentModal = null;
    old.el.remove();
  }
}

/**
 * Put one modal on screen. Opening another replaces the current one. Escape
 * closes the top modal; clicking the dimmed backdrop closes it when allowed.
 */
export function openModal(html, opts = {}) {
  closeModal();
  const root = document.getElementById('modal-root');
  const wrap = document.createElement('div');
  wrap.className = `modal-backdrop${opts.backdropClass ? ` ${opts.backdropClass}` : ''}`;
  wrap.innerHTML = html;
  root.appendChild(wrap);

  const handle = {
    el: wrap,
    close() {
      if (currentModal === handle) {
        closeModal();
        if (typeof opts.onClose === 'function') opts.onClose();
      } else {
        wrap.remove();
      }
    },
  };
  currentModal = handle;

  keyHandler = (e) => {
    if (e.key !== 'Escape') return;
    if (currentModal !== handle) return;
    e.preventDefault();
    handle.close();
  };
  document.addEventListener('keydown', keyHandler);

  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap && opts.dismissible !== false) handle.close();
  });
  return handle;
}
