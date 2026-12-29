// manga.js — the manga title page and chapter reader.
//
// Two kinds of titles open here:
//   - MangaFire titles (ids without a prefix): catalogue, synopsis and chapter
//     list come from MangaFire's browser API. Their image CDN refuses hotlinks
//     without a mangafire.to Referer and refuses server requests from
//     Cloudflare Workers and Vercel Functions, so on the public site a chapter
//     opens in MangaFire's own reader inside the reader window (an iframe),
//     with links to the same title on the other enabled manga sources. A local
//     Node server still shows the pages directly.
//   - Keiyoushi (web port) titles (ids encoded by manga-sources.js): the
//     extension bundle runs in this browser, its requests cross the site API,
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
// local Node server can, the public site cannot (mfcdn 403s Function
// subrequests). Probed once per page load; false opens the embedded MangaFire
// reader instead.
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
    store.markChapterRead(titleId, ch.id);
  }

  /** A chapter number as a number, or NaN when the chapter has none. */
  function chapterNumberValue(ch) {
    const raw = String(ch && ch.number != null ? ch.number : '').trim();
    if (!raw) return NaN;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  }

  /** Chapters in reading order (lowest number first); list order breaks ties. */
  function readingOrder() {
    return chapters
      .map((ch, i) => ({ ch, i, n: chapterNumberValue(ch) }))
      .sort((a, b) => {
        const an = Number.isFinite(a.n);
        const bn = Number.isFinite(b.n);
        if (an && bn && a.n !== b.n) return a.n - b.n;
        if (an !== bn) return an ? -1 : 1;
        return a.i - b.i;
      })
      .map((x) => x.ch);
  }

  /**
   * The chapters just before and after this one in reading order. A title can
   * list the same chapter number twice (two scanlations); Next and Previous
   * skip those so a step always reaches a new chapter number.
   */
  function chapterNeighbors(ch) {
    const order = readingOrder();
    const at = order.findIndex((c) => String(c.id) === String(ch.id));
    if (at < 0) return { prev: null, next: null };
    const cur = chapterNumberValue(ch);
    let prev = at > 0 ? order[at - 1] : null;
    let next = at < order.length - 1 ? order[at + 1] : null;
    if (Number.isFinite(cur)) {
      prev = null;
      for (let i = at - 1; i >= 0; i -= 1) {
        const n = chapterNumberValue(order[i]);
        if (!Number.isFinite(n) || n < cur) { prev = order[i]; break; }
      }
      next = null;
      for (let i = at + 1; i < order.length; i += 1) {
        const n = chapterNumberValue(order[i]);
        if (!Number.isFinite(n) || n > cur) { next = order[i]; break; }
      }
    }
    return { prev, next };
  }

  /** Chapters before the last-read one that are not marked read yet. */
  function earlierUnreadChapters() {
    const read = lastRead();
    if (!read) return [];
    const readId = String(read.chapterId);
    const order = readingOrder();
    const at = order.findIndex((c) => String(c.id) === readId);
    if (at < 0) return [];
    const curCh = order[at];
    const curNum = chapterNumberValue(curCh);
    const earlier = Number.isFinite(curNum)
      ? order.filter((c) => {
        const n = chapterNumberValue(c);
        return Number.isFinite(n) && n < curNum;
      })
      : order.slice(0, at);
    if (!earlier.length) return [];
    const readSet = store.readChapters(titleId);
    // A read chapter covers every listing of the same chapter number (two
    // scanlations of one chapter are one chapter to the reader).
    const readNums = new Set();
    for (const c of order) {
      if (!readSet.has(String(c.id))) continue;
      const n = chapterNumberValue(c);
      if (Number.isFinite(n)) readNums.add(n);
    }
    return earlier.filter((c) => {
      if (readSet.has(String(c.id))) return false;
      const n = chapterNumberValue(c);
      return !(Number.isFinite(n) && readNums.has(n));
    });
  }

  function openReader(ch) {
    markRead(ch);
    if (current()) paint();
    const chapterHref = isExt
      ? (extChapterSourceHref(extEntry, ch) || sourceHref)
      : api.chapterSourceUrl(titleId, ch.id);
    const label = ch.number ? `Chapter ${ch.number}${ch.name ? ` · ${ch.name}` : ''}` : (ch.name || 'Chapter');
    const baseSub = `${label}${isExt ? ` · ${sourceName}` : ''}`;
    const near = chapterNeighbors(ch);
    let done = false;
    let closed = false;
    let guard = null;
    let observer = null;
    let savePos = null;
    let onKey = null;
    const blobUrls = [];
    const cleanup = () => {
      closed = true;
      done = true;
      if (guard) { clearTimeout(guard); guard = null; }
      if (observer) { observer.disconnect(); observer = null; }
      if (savePos) { try { savePos(); } catch (e) { /* ignore */ } }
      if (onKey) { document.removeEventListener('keydown', onKey); onKey = null; }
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
            <div class="p-sub" data-reader-sub>${esc(baseSub)}</div>
          </div>
          <div class="p-actions">
            <button class="pbtn round" type="button" data-ch-prev title="Previous chapter" aria-label="Previous chapter"${near.prev ? '' : ' disabled'}>${icon('chevron_left')}</button>
            <button class="pbtn round" type="button" data-ch-next title="Next chapter" aria-label="Next chapter"${near.next ? '' : ' disabled'}>${icon('chevron_right')}</button>
            <a class="pbtn" href="${esc(chapterHref)}" target="_blank" rel="noopener noreferrer" title="Open on ${esc(sourceName)}">${icon('open_in_new')}<span class="long">${esc(sourceName)}</span></a>
          </div>
        </header>
        <div class="reader-tools" data-reader-tools hidden>
          <div class="rd-seg" role="group" aria-label="Page layout">
            <button type="button" data-rmode="strip" title="One long strip">Strip</button>
            <button type="button" data-rmode="single" title="One page at a time">Single</button>
            <button type="button" data-rmode="double" title="Two pages side by side">Double</button>
          </div>
          <button type="button" class="pbtn rd-opt" data-rdir hidden title="Direction the arrow keys flip pages">Right to left</button>
          <button type="button" class="pbtn rd-opt" data-rwide hidden title="Use more of the window width">Wide</button>
        </div>
        <div class="reader-state" id="rd-body"><span class="muted">Loading chapter…</span></div>
      </div>`, { backdropClass: 'reader-backdrop', dismissible: true, onClose: cleanup });

    modal.el.querySelector('[data-reader-close]').addEventListener('click', () => modal.close());
    const body = modal.el.querySelector('#rd-body');
    const subEl = modal.el.querySelector('[data-reader-sub]');
    const toolsEl = modal.el.querySelector('[data-reader-tools]');
    const setSub = (extra) => { if (subEl && !closed) subEl.textContent = extra ? `${baseSub} · ${extra}` : baseSub; };

    /** Move the reader window to another chapter of the same title. */
    const goChapter = (target) => {
      if (!target) return;
      modal.close();
      openReader(target);
    };
    modal.el.querySelector('[data-ch-prev]')?.addEventListener('click', () => goChapter(near.prev));
    modal.el.querySelector('[data-ch-next]')?.addEventListener('click', () => goChapter(near.next));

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

    /**
     * Our own reader for a chapter whose pages this site can load: extension
     * sources and a local MangaFire proxy. Strip is one long column; Single
     * and Double show one page or two pages at a time. The page left is kept
     * on this device, and the arrow keys flip pages in the paged layouts.
     */
    function startOwnReader(list, loadUrl, onFirstFail) {
      if (closed || done) return;
      toolsEl && (toolsEl.hidden = false);
      const prefs = store.getSettings();
      let mode = prefs.readerMode;
      let dir = prefs.readerDir;
      let wide = !!prefs.readerWide;
      const pages = list;
      const total = pages.length;
      const urls = new Array(total);
      const errors = new Array(total).fill(false);
      const pending = new Array(total).fill(null);
      let curIndex = 0;
      let spreads = [];
      let spreadAt = 0;
      let stripPages = [];
      let scrollTimer = null;
      let firstSettled = false;
      let anchoring = false;
      let anchorIndex = 0;
      let anchorTimer = null;

      const clampPage = (i) => Math.max(0, Math.min(total - 1, Number(i) || 0));

      const firstOk = () => {
        if (firstSettled) return;
        firstSettled = true;
        if (guard) { clearTimeout(guard); guard = null; }
      };
      const firstFail = (e) => {
        if (firstSettled) return;
        firstSettled = true;
        if (guard) { clearTimeout(guard); guard = null; }
        if (typeof onFirstFail === 'function') onFirstFail(e);
        else showSourceError((e && e.message) || `Could not load the first page from ${sourceName}.`);
      };

      const showFailIn = (wrap, index) => {
        wrap.classList.add('failed');
        wrap.innerHTML = `<button type="button" class="rd-retry" data-retry="${index}">Page ${index + 1} did not load. Tap to try again.</button>`;
      };

      const wireImg = (wrap, index, img) => {
        img.addEventListener('error', () => onImgError(wrap, index));
        img.addEventListener('load', () => {
          wrap.classList.add('loaded');
          if (anchoring && index < anchorIndex) applyAnchor();
        });
      };

      const paintPage = (index) => {
        if (closed || !body.isConnected) return;
        body.querySelectorAll(`.rd-page[data-page="${index}"]`).forEach((wrap) => {
          if (errors[index]) { showFailIn(wrap, index); return; }
          if (!urls[index]) return;
          wrap.classList.remove('failed');
          let img = wrap.querySelector('img');
          if (!img) {
            wrap.innerHTML = '';
            img = document.createElement('img');
            img.alt = `Page ${index + 1}`;
            img.decoding = 'async';
            if (!isExt) img.referrerPolicy = 'no-referrer';
            wireImg(wrap, index, img);
            wrap.appendChild(img);
          }
          if (img.getAttribute('src') !== urls[index]) img.src = urls[index];
        });
      };

      const onImgError = (wrap, index) => {
        if (closed || errors[index]) return;
        errors[index] = true;
        if (index === 0 && typeof onFirstFail === 'function') { onFirstFail(new Error('The first page did not load.')); return; }
        if (index === 0 && !firstSettled) { firstFail(new Error('The first page did not load.')); return; }
        paintPage(index);
      };

      const ensurePage = (index) => {
        const i = Number(index);
        if (closed || i < 0 || i >= total) return Promise.resolve(null);
        if (urls[i] || errors[i]) return Promise.resolve(urls[i] || null);
        if (pending[i]) return pending[i];
        const p = Promise.resolve()
          .then(() => loadUrl(pages[i], i))
          .then((url) => {
            urls[i] = url;
            if (i === 0) firstOk();
            paintPage(i);
            return url;
          })
          .catch((e) => {
            errors[i] = true;
            if (i === 0) { firstFail(e); return null; }
            paintPage(i);
            return null;
          });
        pending[i] = p;
        return p;
      };

      const makePage = (index) => {
        const wrap = document.createElement('div');
        wrap.className = 'rd-page';
        wrap.dataset.page = String(index);
        const img = document.createElement('img');
        img.alt = `Page ${index + 1}`;
        img.decoding = 'async';
        if (!isExt) img.referrerPolicy = 'no-referrer';
        wireImg(wrap, index, img);
        wrap.appendChild(img);
        if (urls[index]) img.src = urls[index];
        else if (errors[index]) showFailIn(wrap, index);
        return wrap;
      };

      const savePosition = () => {
        if (!total) return;
        const at = (mode === 'strip' && anchoring) ? anchorIndex : curIndex;
        store.setReaderPos(titleId, ch.id, clampPage(at), total);
      };
      savePos = savePosition;

      const updateCounter = () => {
        if (!total) return;
        setSub(`Page ${clampPage(curIndex) + 1} / ${total}`);
      };

      const endCard = (paged) => {
        const wrap = document.createElement('div');
        wrap.className = `reader-end${paged ? ' paged' : ''}`;
        const nextBits = near.next
          ? [near.next.number ? `Ch. ${near.next.number}` : '', near.next.name || ''].filter(Boolean).join(' · ')
          : '';
        wrap.innerHTML = `<div class="reader-end-card">
            <p class="rd-end-kicker">${esc(label)}</p>
            <h3>${near.next ? 'That is the end of this chapter.' : 'You reached the last chapter.'}</h3>
            ${near.next ? `<p class="rd-end-sub">Next up: ${esc(nextBits || 'the next chapter')}</p>` : '<p class="rd-end-sub">There are no more chapters for this title yet.</p>'}
            <div class="rd-end-actions">
              ${near.next ? `<button class="btn btn-primary" type="button" data-end-next>${icon('chevron_right')}Next chapter</button>` : ''}
              ${near.prev ? `<button class="btn btn-soft" type="button" data-end-prev>${icon('chevron_left')}Previous${near.prev.number ? ` · Ch. ${esc(near.prev.number)}` : ''}</button>` : ''}
              <button class="btn btn-soft" type="button" data-end-title>Back to chapters</button>
            </div>
          </div>`;
        wrap.querySelector('[data-end-next]')?.addEventListener('click', () => goChapter(near.next));
        wrap.querySelector('[data-end-prev]')?.addEventListener('click', () => goChapter(near.prev));
        wrap.querySelector('[data-end-title]')?.addEventListener('click', () => {
          modal.close();
          const slot = root.querySelector('#chapters-slot');
          if (slot && slot.scrollIntoView) slot.scrollIntoView({ block: 'start' });
        });
        return wrap;
      };

      const syncTools = () => {
        if (!toolsEl) return;
        toolsEl.hidden = false;
        toolsEl.querySelectorAll('[data-rmode]').forEach((b) => {
          const on = b.dataset.rmode === mode;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        const dirBtn = toolsEl.querySelector('[data-rdir]');
        if (dirBtn) {
          dirBtn.hidden = mode === 'strip';
          dirBtn.textContent = dir === 'rtl' ? 'Right to left' : 'Left to right';
          dirBtn.title = dir === 'rtl' ? 'Arrow keys: left goes forward' : 'Arrow keys: right goes forward';
        }
        const wideBtn = toolsEl.querySelector('[data-rwide]');
        if (wideBtn) {
          wideBtn.hidden = mode !== 'strip';
          wideBtn.classList.toggle('active', wide);
          wideBtn.setAttribute('aria-pressed', String(wide));
        }
      };

      const currentStripPage = () => {
        if (anchoring) return clampPage(anchorIndex);
        if (!body.isConnected) return curIndex;
        const top = body.getBoundingClientRect().top + 16;
        for (let i = 0; i < stripPages.length; i += 1) {
          const r = stripPages[i].getBoundingClientRect();
          if (r.bottom > top) return i;
        }
        return total - 1;
      };

      // Keep the restored page at the top while pages above it finish loading
      // (their real height replaces the placeholder and would push it down).
      const applyAnchor = () => {
        if (!anchoring || mode !== 'strip') return;
        const target = stripPages[anchorIndex];
        if (!target || !target.isConnected) return;
        const top = target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
        body.scrollTop = Math.max(0, top - 10);
      };

      const stopAnchor = () => {
        anchoring = false;
        if (anchorTimer) { clearTimeout(anchorTimer); anchorTimer = null; }
      };

      const anchorTo = (index) => {
        anchoring = true;
        anchorIndex = clampPage(index);
        applyAnchor();
        if (anchorTimer) clearTimeout(anchorTimer);
        anchorTimer = setTimeout(stopAnchor, 8000);
      };

      const onScroll = () => {
        if (closed || mode !== 'strip' || !total) return;
        if (scrollTimer) return;
        scrollTimer = setTimeout(() => {
          scrollTimer = null;
          if (closed || mode !== 'strip') return;
          curIndex = currentStripPage();
          updateCounter();
          savePosition();
        }, 120);
      };

      const renderStrip = (restore) => {
        stopAnchor();
        if (observer) { observer.disconnect(); observer = null; }
        body.className = `reader-pages${wide ? ' wide' : ''}`;
        body.innerHTML = '';
        stripPages = [];
        for (let i = 0; i < total; i += 1) {
          const wrap = makePage(i);
          stripPages.push(wrap);
          body.appendChild(wrap);
        }
        body.appendChild(endCard(false));
        if (typeof IntersectionObserver === 'function') {
          observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              observer.unobserve(entry.target);
              ensurePage(Number(entry.target.dataset.page));
            }
          }, { root: body, rootMargin: '1200px 0px' });
          stripPages.forEach((el) => observer.observe(el));
        } else {
          for (let i = 0; i < total; i += 1) ensurePage(i);
        }
        curIndex = clampPage(restore);
        if (curIndex > 0 && body.isConnected) anchorTo(curIndex);
        updateCounter();
      };

      const drawSpread = () => {
        body.innerHTML = '';
        if (spreadAt >= spreads.length) {
          curIndex = total - 1;
          body.appendChild(endCard(true));
          updateCounter();
          return;
        }
        const spread = spreads[spreadAt];
        const order = (mode === 'double' && dir === 'rtl') ? spread.slice().reverse() : spread;
        const holder = document.createElement('div');
        holder.className = `rd-spread${order.length > 1 ? ' two' : ''}`;
        for (const i of order) holder.appendChild(makePage(i));
        body.appendChild(holder);
        const left = document.createElement('button');
        left.type = 'button';
        left.className = 'rd-turn left';
        left.dataset.turn = dir === 'rtl' ? '1' : '-1';
        left.setAttribute('aria-label', dir === 'rtl' ? 'Next page' : 'Previous page');
        left.innerHTML = icon('chevron_left');
        const right = document.createElement('button');
        right.type = 'button';
        right.className = 'rd-turn right';
        right.dataset.turn = dir === 'rtl' ? '-1' : '1';
        right.setAttribute('aria-label', dir === 'rtl' ? 'Previous page' : 'Next page');
        right.innerHTML = icon('chevron_right');
        body.appendChild(left);
        body.appendChild(right);
        curIndex = spread[0];
        for (const i of spread) ensurePage(i);
        const ahead = spreads[spreadAt + 1];
        setTimeout(() => {
          if (closed || mode === 'strip') return;
          if (ahead) ahead.forEach((i) => ensurePage(i));
          else ensurePage(total - 1);
        }, 40);
        updateCounter();
      };

      const spreadsFor = (m) => {
        const out = [];
        if (m === 'single') {
          for (let i = 0; i < total; i += 1) out.push([i]);
          return out;
        }
        if (!total) return out;
        out.push([0]);
        for (let i = 1; i < total; i += 2) out.push(i + 1 < total ? [i, i + 1] : [i]);
        return out;
      };

      const turn = (delta) => {
        if (mode === 'strip' || total === 0) return;
        const next = spreadAt + delta;
        if (next < 0) return;
        if (next > spreads.length) {
          if (delta > 0 && near.next) goChapter(near.next);
          return;
        }
        spreadAt = next;
        drawSpread();
        savePosition();
      };

      const renderPaged = () => {
        spreads = spreadsFor(mode);
        body.className = 'reader-paged';
        body.scrollTop = 0;
        let at = spreads.findIndex((sp) => sp.includes(curIndex));
        if (at < 0) at = 0;
        spreadAt = at;
        drawSpread();
      };

      const setMode = (nextMode) => {
        if (closed || !total || nextMode === mode) return;
        if (mode === 'strip') curIndex = currentStripPage();
        else if (spreadAt < spreads.length) curIndex = spreads[spreadAt][0];
        mode = nextMode;
        store.setSetting('readerMode', mode);
        syncTools();
        if (mode === 'strip') renderStrip(curIndex);
        else renderPaged();
        savePosition();
      };

      toolsEl?.addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('button') : null;
        if (!btn) return;
        if (btn.dataset.rmode) { setMode(btn.dataset.rmode); return; }
        if (btn.hasAttribute('data-rdir')) {
          dir = dir === 'rtl' ? 'ltr' : 'rtl';
          store.setSetting('readerDir', dir);
          syncTools();
          if (mode !== 'strip') drawSpread();
          return;
        }
        if (btn.hasAttribute('data-rwide')) {
          wide = !wide;
          store.setSetting('readerWide', wide);
          syncTools();
          if (mode === 'strip') body.classList.toggle('wide', wide);
        }
      });

      body.addEventListener('click', (e) => {
        if (closed) return;
        const turnBtn = e.target.closest ? e.target.closest('[data-turn]') : null;
        if (turnBtn) { turn(Number(turnBtn.dataset.turn)); return; }
        const retry = e.target.closest ? e.target.closest('[data-retry]') : null;
        if (retry) {
          const i = Number(retry.dataset.retry);
          errors[i] = false;
          pending[i] = null;
          urls[i] = undefined;
          body.querySelectorAll(`.rd-page[data-page="${i}"]`).forEach((wrap) => {
            wrap.classList.remove('failed');
            wrap.classList.remove('loaded');
            wrap.innerHTML = '';
            const img = document.createElement('img');
            img.alt = `Page ${i + 1}`;
            img.decoding = 'async';
            if (!isExt) img.referrerPolicy = 'no-referrer';
            wireImg(wrap, i, img);
            wrap.appendChild(img);
          });
          ensurePage(i);
        }
      });

      onKey = (e) => {
        if (closed || !modal.el.isConnected) return;
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const key = e.key;
        if (mode === 'strip') {
          if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'ArrowLeft' || key === 'ArrowRight' || key === ' ' || key === 'PageDown' || key === 'PageUp' || key === 'Home' || key === 'End') stopAnchor();
          const step = Math.max(140, Math.round((body.clientHeight || 600) * 0.85));
          if (key === 'ArrowDown' || key === 'ArrowRight' || key === 'PageDown' || (key === ' ' && !e.shiftKey)) {
            e.preventDefault();
            body.scrollTop += step;
          } else if (key === 'ArrowUp' || key === 'ArrowLeft' || key === 'PageUp' || (key === ' ' && e.shiftKey)) {
            e.preventDefault();
            body.scrollTop -= step;
          } else if (key === 'Home') {
            e.preventDefault();
            body.scrollTop = 0;
          } else if (key === 'End') {
            e.preventDefault();
            body.scrollTop = body.scrollHeight;
          }
          return;
        }
        const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
        const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
        if (key === forward || key === 'ArrowDown' || key === 'PageDown' || (key === ' ' && !e.shiftKey)) {
          e.preventDefault();
          turn(1);
        } else if (key === back || key === 'ArrowUp' || key === 'PageUp' || (key === ' ' && e.shiftKey)) {
          e.preventDefault();
          turn(-1);
        } else if (key === 'Home') {
          e.preventDefault();
          spreadAt = 0;
          drawSpread();
        } else if (key === 'End') {
          e.preventDefault();
          spreadAt = spreads.length;
          drawSpread();
        }
      };
      document.addEventListener('keydown', onKey);

      body.addEventListener('scroll', onScroll, { passive: true });
      body.addEventListener('wheel', stopAnchor, { passive: true });
      body.addEventListener('touchstart', stopAnchor, { passive: true });
      body.addEventListener('pointerdown', stopAnchor);
      const saved = store.getReaderPos(titleId, ch.id);
      const savedPage = saved && Number(saved.page) > 0 ? clampPage(saved.page) : 0;
      curIndex = savedPage;
      syncTools();
      if (mode === 'strip') renderStrip(savedPage);
      else renderPaged();
      if (savedPage > 0) toast(`Resumed at page ${savedPage + 1}`);
    }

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
        // Ask the site's own image proxy once per page load. The public API
        // answers 502 (mfcdn refuses Function requests); the local Node server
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
        startOwnReader(pages, (page) => api.proxied(page.url), () => showEmbedded());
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
        if (guard) { clearTimeout(guard); guard = null; }
        showSourceError((e && e.message) || `Could not load pages from ${sourceName}.`);
        return;
      }
      if (done || !modal.el.isConnected) return;
      if (!list.length) {
        if (guard) { clearTimeout(guard); guard = null; }
        showSourceError('No pages were listed for this chapter.');
        return;
      }
      startOwnReader(list, async (page) => {
        const out = await extPageImage(extEntry, page);
        const url = URL.createObjectURL(new Blob([out.bytes], { type: out.type }));
        blobUrls.push(url);
        return url;
      });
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
    const order = readingOrder();
    const firstCh = order.length ? order[0] : null;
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
    const readSet = store.readChapters(titleId);
    const earlier = earlierUnreadChapters();
    const finder = chapters.length > 12
      ? `<div class="chapter-find">${icon('search')}<input id="ch-find" type="search" placeholder="Find a chapter by number or name" aria-label="Find a chapter" autocomplete="off" spellcheck="false" value="${esc(chapterQuery)}"></div>
          ${matches ? `<span class="section-note">${matches.length} match${matches.length === 1 ? '' : 'es'}</span>` : ''}`
      : '';
    const markBtn = earlier.length
      ? `<button class="btn btn-soft ch-mark" type="button" data-mark-earlier>${icon('check')}<span>Mark ${earlier.length} earlier chapter${earlier.length === 1 ? '' : 's'} read</span></button>`
      : '';
    const tools = finder || markBtn
      ? `<div class="chapter-tools${finder ? '' : ' end'}">${finder}${markBtn}</div>`
      : '';
    let listHtml;
    if (!chapters.length) listHtml = '<p class="shelf-note" style="padding:0">No chapters are listed for this title yet.</p>';
    else if (!shown.length) listHtml = `<p class="shelf-note" style="padding:0">No chapters match “${esc(chapterQuery.trim())}”.</p>`;
    else {
      listHtml = `<div class="chapter-list">${shown.map((ch) => {
        const id = String(ch.id);
        const isLast = !!readId && id === readId;
        const isRead = readSet.has(id) || isLast;
        return `<button class="chapter-row${isLast ? ' read' : ''}${isRead ? ' is-read' : ''}" type="button" data-chapter="${esc(ch.id)}">
              <span class="num">${ch.number ? `Ch. ${esc(ch.number)}` : 'Chapter'}</span>
              <span class="name">${esc(ch.name || '')}</span>
              <span class="date">${isLast ? 'Last read' : (isRead ? 'Read' : esc(formatDate(ch.createdAt)))}</span>
              ${isRead && !isLast ? icon('check') : icon('chevron')}
            </button>`;
      }).join('')}</div>`;
      if (!matches && chapters.length > shown.length) {
        listHtml += `<div class="load-more-wrap" style="padding-top:18px"><button class="btn btn-soft" type="button" data-all-ch>Show all ${chapters.length} chapters</button></div>`;
      }
    }
    return `<section class="section">
        <div class="section-head">
          <h2 class="section-title">Chapters</h2>
          ${chapters.length ? `<span class="section-note">${chapters.length} chapter${chapters.length === 1 ? '' : 's'}</span>` : ''}
        </div>
        ${tools}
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
    slot.querySelector('[data-mark-earlier]')?.addEventListener('click', () => {
      const n = store.markChaptersRead(titleId, earlierUnreadChapters().map((c) => c.id));
      if (n) toast(`Marked ${n} chapter${n === 1 ? '' : 's'} read`);
      paintChapters();
    });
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
