// manga.js — the manga title page and chapter reader.
//
// Two kinds of titles open here:
//   - MangaFire titles (ids without a prefix): catalogue, synopsis and chapter
//     list come from MangaFire's browser API. Their image CDN refuses hotlinks
//     without a mangafire.to Referer and refuses Cloudflare Worker requests
//     (Cf-Worker), so on the public Worker a chapter opens in MangaFire's own
//     reader inside the reader window (an iframe), with links to the same
//     title on the other enabled manga sources. A local Node server still
//     shows the pages directly.
//   - Keiyoushi (web port) titles (ids encoded by manga-sources.js): the
//     extension bundle runs in this browser, its requests cross the Worker,
//     and reader pages are fetched with the source's own headers.

import * as api from './api.js';
import {
  esc, icon, detailSkeleton, errorPage, toast, openModal, formatDate,
} from './ui.js';
import * as store from './store.js';
import {
  parseExtMangaId, sourceById, extMangaTitle, extPages, extPageImage,
  extChapterSourceHref, findMangaOnSources,
} from './manga-sources.js';

// Whether this deployment's /api/manga/page can serve MangaFire pages: the
// local Node server can, the public Cloudflare Worker cannot (mfcdn 403s
// Worker subrequests). Probed once per page load; false opens the embedded
// MangaFire reader instead.
let mfPageProxy = null;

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

  const ext = parseExtMangaId(hid);
  const preKey = store.itemKey('manga', hid);
  const preSaved = store.savedItems().find((e) => e.key === preKey) || null;
  const preProg = store.getProgress(preKey) || null;
  const titleHint = (params && typeof params.get === 'function' ? params.get('title') : '')
    || (preSaved && preSaved.title) || (preProg && preProg.title) || '';

  let details;
  let chapters = [];
  let extEntry = null;
  try {
    if (ext) {
      extEntry = await sourceById(ext.sourceId);
      if (!extEntry) {
        throw new Error('This source is not in your manga repositories. Enable it in Settings → Manga sources.');
      }
      const out = await extMangaTitle(extEntry, ext.mangaUrl, titleHint);
      details = out.details;
      chapters = (out.chapters || []).filter((ch) => ch && ch.id);
    } else {
      const [d, c] = await Promise.all([
        api.mangaDetail(hid),
        api.mangaChapters(hid).catch(() => []),
      ]);
      details = d;
      chapters = (Array.isArray(c) ? c : []).filter((ch) => ch && ch.id);
    }
  } catch (e) {
    if (current()) root.innerHTML = errorPage('Could not load this title', (e && e.message) || 'Network error');
    return;
  }
  if (!current()) return;

  const isExt = !!ext;
  const titleId = details.hid || details.id || hid;
  const key = store.itemKey('manga', titleId);
  const href = `/manga/${encodeURIComponent(titleId)}`;
  const sourceHref = isExt
    ? (details.sourceHref || (extEntry && extEntry.baseUrl) || '')
    : api.sourceUrl(titleId);
  const sourceName = isExt ? (details.sourceName || (extEntry && extEntry.name) || 'source') : 'mangafire.to';
  const openSourceLabel = isExt ? `Open on ${sourceName}` : 'Read on mangafire.to';
  let expandedDesc = false;
  let showAllCh = false;
  let chapterQuery = '';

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
      meta: [cap(details.type), details.year, details.latestChapter ? `Ch. ${details.latestChapter}` : '', isExt ? sourceName : '']
        .filter(Boolean).join(' · '),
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
    const chapterHref = isExt
      ? (extChapterSourceHref(extEntry, ch) || sourceHref)
      : api.chapterSourceUrl(titleId, ch.id);
    const label = ch.number ? `Chapter ${ch.number}${ch.name ? ` · ${ch.name}` : ''}` : (ch.name || 'Chapter');
    let done = false;
    let guard = null;
    let observer = null;
    const blobUrls = [];
    const cleanup = () => {
      done = true;
      if (guard) { clearTimeout(guard); guard = null; }
      if (observer) { observer.disconnect(); observer = null; }
      for (const u of blobUrls) {
        try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ }
      }
      blobUrls.length = 0;
    };
    const modal = openModal(`
      <div class="reader-modal">
        <header class="reader-bar">
          <button class="pbtn round" type="button" data-reader-close aria-label="Close reader" title="Close reader">${icon('arrow_back')}</button>
          <div class="p-info">
            <div class="p-title">${esc(details.title)}</div>
            <div class="p-sub">${esc(label)}${isExt ? ` · ${esc(sourceName)}` : ''}</div>
          </div>
          <div class="p-actions">
            <a class="pbtn" href="${esc(chapterHref)}" target="_blank" rel="noopener noreferrer" title="Open on ${esc(sourceName)}">${icon('open_in_new')}<span class="long">${esc(sourceName)}</span></a>
          </div>
        </header>
        <div class="reader-state" id="rd-body"><span class="muted">Loading chapter…</span></div>
      </div>`, { backdropClass: 'reader-backdrop', dismissible: true, onClose: cleanup });

    modal.el.querySelector('[data-reader-close]').addEventListener('click', () => modal.close());
    const body = modal.el.querySelector('#rd-body');

    /** Look for this title on the other sources and draw links in a slot. */
    const fillOtherSources = (slot) => {
      if (!slot) return;
      slot.innerHTML = '<p class="rd-other-note">Looking for this title on your other manga sources…</p>';
      findMangaOnSources(details.title).then((matches) => {
        if (!modal.el.isConnected || !slot.isConnected) return;
        if (!matches.length) {
          slot.innerHTML = `<p class="rd-other-note">No enabled source has this title yet. <a href="/search?type=manga&q=${encodeURIComponent(details.title)}" data-link>Search manga sources</a> or enable more in <a href="/settings" data-link>Settings</a>.</p>`;
          return;
        }
        slot.innerHTML = `<p class="rd-other-note">Read pages from another source:</p>
          <div class="rd-other-links">${matches.map((m) => `<a class="btn btn-soft" href="${esc(m.href)}" data-link>${icon('book')}<span>${esc(m.sourceName)} · ${esc(m.title)}</span></a>`).join('')}</div>`;
      }).catch(() => {
        if (slot.isConnected) slot.innerHTML = '<p class="rd-other-note">Could not search your other sources right now.</p>';
      });
    };

    /**
     * MangaFire's own reader inside our reader window. Their CDN refuses pages
     * fetched by this site, but a browser frame on mangafire.to loads them
     * with its own Referer, so the chapter stays readable on the website.
     */
    const showEmbedded = (text) => {
      if (done || !modal.el.isConnected) return;
      done = true;
      if (guard) { clearTimeout(guard); guard = null; }
      body.className = 'reader-embed';
      body.innerHTML = `<div class="reader-embed-note">
          <span>${esc(text || 'MangaFire blocks its pages on this site, so this chapter opens in MangaFire’s own reader below.')}</span>
          <button class="pbtn" type="button" data-other-toggle aria-expanded="false">${icon('book')}<span>Other sources</span></button>
        </div>
        <div class="rd-other reader-embed-other" data-other-sources hidden></div>
        <iframe class="reader-embed-frame" src="${esc(chapterHref)}" title="${esc(`${details.title} — ${label}`)}" sandbox="allow-scripts allow-same-origin allow-forms allow-presentation" allow="fullscreen" allowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>`;
      const other = body.querySelector('[data-other-sources]');
      const toggle = body.querySelector('[data-other-toggle]');
      toggle.addEventListener('click', () => {
        const show = other.hidden;
        other.hidden = !show;
        toggle.setAttribute('aria-expanded', String(show));
        toggle.classList.toggle('active', show);
        if (show && !other.dataset.loaded) {
          other.dataset.loaded = '1';
          fillOtherSources(other);
        }
      });
    };

    const showSourceError = (text) => {
      if (done || !modal.el.isConnected) return;
      done = true;
      if (guard) { clearTimeout(guard); guard = null; }
      if (observer) { observer.disconnect(); observer = null; }
      body.className = 'reader-state';
      body.innerHTML = `<div class="rd-blocked">
        <span class="ico">${icon('cloud_off')}</span>
        <h3>Pages could not load</h3>
        <p>${esc(text || `Could not load pages from ${sourceName}.`)}</p>
        <a class="btn btn-primary" href="${esc(chapterHref)}" target="_blank" rel="noopener noreferrer">Open this chapter on ${esc(sourceName)} ${icon('open_in_new')}</a>
        <div class="rd-other" data-other-sources></div>
      </div>`;
      fillOtherSources(body.querySelector('[data-other-sources]'));
    };

    if (!isExt) {
      guard = setTimeout(() => showEmbedded(), 12_000);
      const loadMangaFireReader = async () => {
        let list;
        try {
          list = await api.mangaPages(ch.id);
        } catch (e) {
          if (guard) { clearTimeout(guard); guard = null; }
          showEmbedded();
          return;
        }
        if (done || !modal.el.isConnected) return;
        const pages = Array.isArray(list) ? list.filter((p) => p && p.url) : [];
        if (!pages.length) {
          if (guard) { clearTimeout(guard); guard = null; }
          showEmbedded('No pages were listed for this chapter, so it opens in MangaFire’s own reader below.');
          return;
        }
        // Ask the site's own image proxy once per page load. The Worker
        // answers 502 (mfcdn refuses Worker requests); the local Node server
        // answers the image.
        if (mfPageProxy !== true) {
          let ok = false;
          try {
            const res = await fetch(api.proxied(pages[0].url));
            ok = res.ok && ((res.headers.get('content-type') || '').toLowerCase().startsWith('image/'));
          } catch (e) {
            ok = false;
          }
          mfPageProxy = ok;
        }
        if (done || !modal.el.isConnected) return;
        if (!mfPageProxy) {
          showEmbedded();
          return;
        }
        if (guard) { clearTimeout(guard); guard = null; }
        body.className = 'reader-pages';
        body.innerHTML = '';
        pages.forEach((p, i) => {
          const img = document.createElement('img');
          img.alt = `Page ${i + 1}`;
          img.loading = i > 1 ? 'lazy' : 'eager';
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          if (i === 0) {
            img.addEventListener('error', () => showEmbedded());
          } else {
            img.addEventListener('error', () => { img.style.display = 'none'; });
          }
          img.src = api.proxied(p.url);
          body.appendChild(img);
        });
      };
      loadMangaFireReader();
      return modal;
    }

    const loadExtReader = async () => {
      guard = setTimeout(() => showSourceError(`Timed out loading pages from ${sourceName}.`), 25_000);
      let list;
      try {
        list = await extPages(extEntry, ch);
      } catch (e) {
        showSourceError((e && e.message) || `Could not load pages from ${sourceName}.`);
        return;
      }
      if (done || !modal.el.isConnected) return;
      if (!list.length) {
        showSourceError('No pages were listed for this chapter.');
        return;
      }
      body.className = 'reader-pages';
      body.innerHTML = '';
      let firstSettled = false;
      const firstOk = () => {
        if (firstSettled) return;
        firstSettled = true;
        if (guard) { clearTimeout(guard); guard = null; }
      };
      const firstFail = (e) => {
        if (firstSettled) return;
        firstSettled = true;
        showSourceError((e && e.message) || `Could not load the first page from ${sourceName}.`);
      };
      const loadPage = async (img, page, index) => {
        if (done) return;
        try {
          const out = await extPageImage(extEntry, page);
          if (done || !img.isConnected) return;
          const url = URL.createObjectURL(new Blob([out.bytes], { type: out.type }));
          blobUrls.push(url);
          img.src = url;
          img.style.minHeight = '';
          if (index === 0) firstOk();
        } catch (e) {
          img.style.display = 'none';
          if (index === 0) firstFail(e);
        }
      };
      const imgs = list.map((page, i) => {
        const img = document.createElement('img');
        img.alt = `Page ${i + 1}`;
        img.decoding = 'async';
        img.dataset.page = String(i);
        img.style.minHeight = i === 0 ? '420px' : '260px';
        body.appendChild(img);
        return img;
      });
      if (typeof IntersectionObserver === 'function') {
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            const index = Number(entry.target.dataset.page);
            loadPage(entry.target, list[index], index);
          }
        }, { root: body, rootMargin: '1200px 0px' });
        imgs.forEach((img) => observer.observe(img));
      } else {
        imgs.forEach((img, i) => { loadPage(img, list[i], i); });
      }
    };
    loadExtReader();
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
    const read = lastRead();
    const firstCh = chapters.length ? chapters[chapters.length - 1] : null;
    const canRead = !!((read && read.chapter) || firstCh);

    root.innerHTML = `
      <section class="detail-hero">
        <img class="detail-hero-bg blur" src="${esc(poster)}" alt="" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">
        <div class="detail-hero-fade top"></div>
        <div class="detail-hero-fade horizontal"></div>
        <div class="detail-hero-fade bottom"></div>
        <button class="detail-back" type="button" data-back aria-label="Go back">${icon('arrow_back')}</button>
        <div class="detail-hero-inner">
          <h1 class="detail-title">${esc(details.title)}</h1>
          <div class="detail-meta">${isExt ? `<span class="manga-source-badge">${esc(sourceName)}</span>${metaBits(details) ? '<span class="dot"></span>' : ''}${metaBits(details)}` : metaBits(details)}</div>
          ${genresLine ? `<div class="detail-genres">${esc(genresLine)}</div>` : ''}
          ${desc ? `<p class="detail-desc${expandedDesc ? '' : ' clamped'}">${esc(desc)}</p>
            ${desc.length > 260 ? `<button class="detail-more" type="button" data-more-desc>${expandedDesc ? 'Less' : 'More'}</button>` : ''}` : ''}
          <div class="detail-actions">
            ${read && read.chapter
    ? `<button class="play-btn" type="button" data-continue>${icon('book')}<span>Continue · Ch. ${esc(read.number || '')}</span></button>`
    : (firstCh ? `<button class="play-btn" type="button" data-start>${icon('book')}<span>Start reading${firstCh.number ? ` · Ch. ${esc(firstCh.number)}` : ''}</span></button>` : '')}
            <a class="play-btn${canRead ? ' ghost' : ''}" href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer" data-source><span>${esc(openSourceLabel)}</span>${icon('open_in_new')}</a>
            <button class="icon-btn${saved ? ' active' : ''}" type="button" data-save title="${saved ? 'Remove from library' : 'Add to library'}" aria-label="${saved ? 'Remove from library' : 'Add to library'}" aria-pressed="${saved}">${icon(saved ? 'bookmark' : 'bookmark_border')}</button>
          </div>
          ${!isExt ? '<p class="detail-note">MangaFire blocks its pages on this site, so a chapter opens in MangaFire’s own reader inside this window.</p>' : ''}
        </div>
      </section>
      <div class="detail-body">
        <div id="chapters-slot"></div>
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
    root.querySelector('[data-continue]')?.addEventListener('click', () => {
      const now = lastRead();
      if (now && now.chapter) openReader(now.chapter);
    });
    root.querySelector('[data-start]')?.addEventListener('click', () => {
      if (firstCh) openReader(firstCh);
    });
    paintChapters();
  }

  /** The Chapters section: a finder over long series, then the chapter rows. */
  function chaptersSectionHtml() {
    const query = chapterQuery.trim().toLowerCase();
    let matches = null;
    if (query) {
      const ranked = [];
      for (const ch of chapters) {
        const num = String(ch.number || '').toLowerCase();
        const name = String(ch.name || '').toLowerCase();
        let rank = -1;
        if (num === query) rank = 0;
        else if (num.startsWith(query)) rank = 1;
        else if (num.includes(query) || name.includes(query)) rank = 2;
        if (rank >= 0) ranked.push({ ch, rank });
      }
      matches = ranked.sort((a, b) => a.rank - b.rank).map((row) => row.ch);
    }
    const shown = matches ? matches.slice(0, 300) : (showAllCh ? chapters : chapters.slice(0, 120));
    const read = lastRead();
    const readId = read ? String(read.chapterId) : '';
    const finder = chapters.length > 12
      ? `<div class="chapter-tools">
          <div class="chapter-find">${icon('search')}<input id="ch-find" type="search" placeholder="Find a chapter by number or name" aria-label="Find a chapter" autocomplete="off" spellcheck="false" value="${esc(chapterQuery)}"></div>
          ${matches ? `<span class="section-note">${matches.length} match${matches.length === 1 ? '' : 'es'}</span>` : ''}
        </div>`
      : '';
    let listHtml;
    if (!chapters.length) listHtml = '<p class="shelf-note" style="padding:0">No chapters are listed for this title yet.</p>';
    else if (!shown.length) listHtml = `<p class="shelf-note" style="padding:0">No chapters match “${esc(chapterQuery.trim())}”.</p>`;
    else {
      listHtml = `<div class="chapter-list">${shown.map((ch) => `<button class="chapter-row${readId && String(ch.id) === readId ? ' read' : ''}" type="button" data-chapter="${esc(ch.id)}">
              <span class="num">${ch.number ? `Ch. ${esc(ch.number)}` : 'Chapter'}</span>
              <span class="name">${esc(ch.name || '')}</span>
              <span class="date">${readId && String(ch.id) === readId ? 'Last read' : esc(formatDate(ch.createdAt))}</span>
              ${icon('chevron')}
            </button>`).join('')}</div>`;
      if (!matches && chapters.length > shown.length) {
        listHtml += `<div class="load-more-wrap" style="padding-top:18px"><button class="btn btn-soft" type="button" data-all-ch>Show all ${chapters.length} chapters</button></div>`;
      }
    }
    return `<section class="section">
        <div class="section-head">
          <h2 class="section-title">Chapters</h2>
          ${chapters.length ? `<span class="section-note">${chapters.length} chapter${chapters.length === 1 ? '' : 's'}</span>` : ''}
        </div>
        ${finder}
        ${listHtml}
      </section>`;
  }

  function paintChapters() {
    const slot = root.querySelector('#chapters-slot');
    if (!slot) return;
    slot.innerHTML = chaptersSectionHtml();
    const find = slot.querySelector('#ch-find');
    if (find) {
      find.addEventListener('input', () => {
        const pos = find.selectionStart;
        chapterQuery = find.value;
        paintChapters();
        const again = root.querySelector('#ch-find');
        if (again) {
          again.focus({ preventScroll: true });
          try { again.setSelectionRange(pos, pos); } catch (e) { /* search inputs may refuse */ }
        }
      });
    }
    slot.querySelector('[data-all-ch]')?.addEventListener('click', () => {
      showAllCh = true;
      paintChapters();
    });
    slot.querySelectorAll('[data-chapter]').forEach((btn) => {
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
