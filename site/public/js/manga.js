// manga.js — the manga title page and chapter reader.
//
// The catalogue, synopsis and chapter list come from MangaFire's own browser
// API. Reader pages go through the Worker's /api/manga/page proxy; Cloudflare
// Workers cannot fetch them (the CDN refuses any request carrying Cf-Worker),
// so when the first page fails the reader shows a note and a button that opens
// the same chapter on mangafire.to in a new tab.

import * as api from './api.js';
import {
  esc, icon, detailSkeleton, errorPage, toast, openModal, formatDate,
} from './ui.js';
import * as store from './store.js';

function cap(value) {
  const s = String(value || '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

function ratingText(value) {
  let n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n > 10) n /= 10;
  return `★ ${n.toFixed(1)}`;
}

function metaBits(details) {
  const bits = [];
  if (details.type) bits.push(`<span>${esc(cap(details.type))}</span>`);
  if (details.year) bits.push(`<span>${esc(details.year)}</span>`);
  if (details.status) bits.push(`<span>${esc(cap(details.status))}</span>`);
  const rating = ratingText(details.rating);
  if (rating) bits.push(`<span class="score">${esc(rating)}</span>`);
  return bits.map((b, i) => `${i ? '<span class="dot"></span>' : ''}${b}`).join('');
}

export async function renderManga(root, { hid, params, ctx }) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());
  if (ctx) ctx.onCleanup(() => { alive = false; });

  root.innerHTML = detailSkeleton();

  let details;
  let chapters = [];
  try {
    const [d, c] = await Promise.all([
      api.mangaDetail(hid),
      api.mangaChapters(hid).catch(() => []),
    ]);
    details = d;
    chapters = (Array.isArray(c) ? c : []).filter((ch) => ch && ch.id);
  } catch (e) {
    if (current()) root.innerHTML = errorPage('Could not load this title', (e && e.message) || 'Network error');
    return;
  }
  if (!current()) return;

  const titleId = details.hid || details.id || hid;
  const key = store.itemKey('manga', titleId);
  const href = `/manga/${encodeURIComponent(titleId)}`;
  let expandedDesc = false;
  let showAllCh = false;

  function shelfEntry() {
    return store.savedItems().find((e) => e.key === key) || null;
  }

  /** The chapter the account/device last opened for this title, if any. */
  function lastRead() {
    const saved = shelfEntry();
    const prog = store.getProgress(key);
    const chapterId = String((saved && saved.chapter) || (prog && prog.chapterId) || '');
    if (!chapterId) return null;
    const ch = chapters.find((c) => String(c.id) === chapterId) || null;
    const number = (saved && saved.number) || (ch && ch.number) || '';
    return { chapterId, chapter: ch, number };
  }

  function savedEntry() {
    const prev = shelfEntry() || {};
    return {
      key,
      kind: 'manga',
      id: titleId,
      href,
      title: details.title,
      cover: api.posterFor(details, 'medium'),
      meta: [cap(details.type), details.year, details.latestChapter ? `Ch. ${details.latestChapter}` : ''].filter(Boolean).join(' · '),
      ...(prev.chapter ? { chapter: prev.chapter, number: prev.number || '', read: prev.read || 0 } : {}),
      chapters: chapters.length || Number(prev.chapters) || 0,
    };
  }

  function markRead(ch) {
    const cover = api.posterFor(details, 'medium');
    store.recordMangaRead({
      hid: titleId,
      title: details.title,
      cover,
      href,
      chapterId: ch.id,
      number: ch.number,
      name: ch.name,
      total: chapters.length,
      chapters: chapters.length,
    });
  }

  function openReader(ch) {
    markRead(ch);
    if (current()) paint();
    const sourceHref = api.chapterSourceUrl(titleId, ch.id);
    const label = ch.number ? `Chapter ${ch.number}${ch.name ? ` · ${ch.name}` : ''}` : (ch.name || 'Chapter');
    let done = false;
    const modal = openModal(`
      <div class="reader-modal">
        <header class="reader-bar">
          <button class="pbtn round" type="button" data-reader-close aria-label="Close reader" title="Close reader">${icon('arrow_back')}</button>
          <div class="p-info">
            <div class="p-title">${esc(details.title)}</div>
            <div class="p-sub">${esc(label)}</div>
          </div>
          <div class="p-actions">
            <a class="pbtn" href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer" title="Open on mangafire.to">${icon('open_in_new')}<span class="long">mangafire.to</span></a>
          </div>
        </header>
        <div class="reader-state" id="rd-body"><span class="muted">Loading chapter…</span></div>
      </div>`, { backdropClass: 'reader-backdrop', dismissible: true });

    modal.el.querySelector('[data-reader-close]').addEventListener('click', () => modal.close());
    const body = modal.el.querySelector('#rd-body');
    const blockedText = "MangaFire's image server blocks Cloudflare-hosted sites, so this chapter's pages cannot load here. Open the same chapter on mangafire.to to read it.";

    const showBlocked = (text) => {
      if (done || !modal.el.isConnected) return;
      done = true;
      clearTimeout(guard);
      body.className = 'reader-state';
      body.innerHTML = `<div class="rd-blocked">
        <span class="ico">${icon('cloud_off')}</span>
        <h3>Pages cannot load on the website</h3>
        <p>${esc(text || blockedText)}</p>
        <a class="btn btn-primary" href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer">Read this chapter on mangafire.to ${icon('open_in_new')}</a>
      </div>`;
    };
    const guard = setTimeout(() => showBlocked(), 9000);

    api.mangaPages(ch.id)
      .then((pages) => {
        if (done || !modal.el.isConnected) return;
        const list = Array.isArray(pages) ? pages.filter((p) => p && p.url) : [];
        if (!list.length) {
          clearTimeout(guard);
          showBlocked('No pages were listed for this chapter. Open it on mangafire.to instead.');
          return;
        }
        body.className = 'reader-pages';
        body.innerHTML = '';
        list.forEach((p, i) => {
          const img = document.createElement('img');
          img.alt = `Page ${i + 1}`;
          img.loading = i > 1 ? 'lazy' : 'eager';
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          if (i === 0) {
            img.addEventListener('load', () => { clearTimeout(guard); });
            img.addEventListener('error', () => showBlocked());
          } else {
            img.addEventListener('error', () => { img.style.display = 'none'; });
          }
          img.src = api.proxied(p.url);
          body.appendChild(img);
        });
      })
      .catch(() => {
        clearTimeout(guard);
        showBlocked();
      });
    return modal;
  }

  function paint() {
    if (!current()) return;
    const saved = store.isSaved(key);
    const poster = api.posterFor(details, 'large') || api.posterFor(details, 'medium');
    const desc = api.stripHtml(details.synopsisHtml || details.description || '');
    const genreNames = (details.genres || []).map((g) => (g && typeof g === 'object' ? g.name : String(g))).filter(Boolean);
    const authors = Array.isArray(details.authors) ? details.authors.filter(Boolean) : [];
    const genresLine = [...genreNames.slice(0, 5), authors.length ? `by ${authors.join(', ')}` : ''].filter(Boolean).join(' • ');
    const sourceHref = api.sourceUrl(titleId);
    const shown = showAllCh ? chapters : chapters.slice(0, 120);
    const read = lastRead();
    const readId = read ? String(read.chapterId) : '';

    root.innerHTML = `
      <section class="detail-hero">
        <img class="detail-hero-bg blur" src="${esc(poster)}" alt="" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">
        <div class="detail-hero-fade top"></div>
        <div class="detail-hero-fade horizontal"></div>
        <div class="detail-hero-fade bottom"></div>
        <button class="detail-back" type="button" data-back aria-label="Go back">${icon('arrow_back')}</button>
        <div class="detail-hero-inner">
          <h1 class="detail-title">${esc(details.title)}</h1>
          <div class="detail-meta">${metaBits(details)}</div>
          ${genresLine ? `<div class="detail-genres">${esc(genresLine)}</div>` : ''}
          ${desc ? `<p class="detail-desc${expandedDesc ? '' : ' clamped'}">${esc(desc)}</p>
            ${desc.length > 260 ? `<button class="detail-more" type="button" data-more-desc>${expandedDesc ? 'Less' : 'More'}</button>` : ''}` : ''}
          <div class="detail-actions">
            ${read && read.chapter ? `<button class="play-btn" type="button" data-continue>${icon('book')}<span>Continue · Ch. ${esc(read.number || '')}</span></button>` : ''}
            <a class="play-btn${read && read.chapter ? ' ghost' : ''}" href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer" data-source><span>Read on mangafire.to</span>${icon('open_in_new')}</a>
            <button class="icon-btn${saved ? ' active' : ''}" type="button" data-save title="${saved ? 'Remove from library' : 'Add to library'}" aria-label="${saved ? 'Remove from library' : 'Add to library'}" aria-pressed="${saved}">${icon(saved ? 'bookmark' : 'bookmark_border')}</button>
          </div>
        </div>
      </section>
      <div class="detail-body">
        <section class="section">
          <div class="section-head">
            <h2 class="section-title">Chapters</h2>
            ${chapters.length ? `<span class="section-note">${chapters.length} chapter${chapters.length === 1 ? '' : 's'}</span>` : ''}
          </div>
          ${chapters.length
    ? `<div class="chapter-list">${shown.map((ch) => `<button class="chapter-row${readId && String(ch.id) === readId ? ' read' : ''}" type="button" data-chapter="${esc(ch.id)}">
              <span class="num">${ch.number ? `Ch. ${esc(ch.number)}` : 'Chapter'}</span>
              <span class="name">${esc(ch.name || '')}</span>
              <span class="date">${readId && String(ch.id) === readId ? 'Last read' : esc(formatDate(ch.createdAt))}</span>
              ${icon('chevron')}
            </button>`).join('')}</div>
            ${chapters.length > shown.length ? `<div class="load-more-wrap" style="padding-top:18px"><button class="btn btn-soft" type="button" data-all-ch>Show all ${chapters.length} chapters</button></div>` : ''}`
    : '<p class="shelf-note" style="padding:0">No chapters are listed for this title yet.</p>'}
        </section>
      </div>`;

    root.querySelector('[data-back]')?.addEventListener('click', () => { if (history.state && history.state.sekai) history.back(); else window.location.assign('/'); });

    root.querySelector('[data-save]')?.addEventListener('click', () => {
      const on = store.toggleSaved(savedEntry());
      toast(on ? 'Added to library' : 'Removed from library');
      paint();
    });
    root.querySelector('[data-more-desc]')?.addEventListener('click', () => {
      expandedDesc = !expandedDesc;
      paint();
    });
    root.querySelector('[data-all-ch]')?.addEventListener('click', () => {
      showAllCh = true;
      paint();
    });
    root.querySelector('[data-continue]')?.addEventListener('click', () => {
      const now = lastRead();
      if (now && now.chapter) openReader(now.chapter);
    });
    root.querySelectorAll('[data-chapter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = chapters.find((c) => String(c.id) === String(btn.dataset.chapter));
        if (ch) openReader(ch);
      });
    });
  }

  paint();

  // Continue Reading cards link back with ?read=<chapter id>: open that chapter.
  const readParam = params && typeof params.get === 'function' ? params.get('read') : '';
  if (readParam && chapters.length) {
    const ch = chapters.find((c) => String(c.id) === String(readParam));
    if (ch) {
      const modal = openReader(ch);
      if (ctx) ctx.onCleanup(() => { modal.close(); });
    }
  }
}
