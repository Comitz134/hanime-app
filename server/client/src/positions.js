// positions.js
//
// Cut from the old single-file client: the body below is original source,
// a block or two moved in with its concern when the split happened. The import
// block at the top and the export list at the bottom were generated
// mechanically once — they are ordinary code now, not something a tool
// rebuilds.

import { accountPosition } from './account-sync.js';
import { cardHtml } from './cards.js';
import { $, esc } from './core.js';
import { isFav, lib, libQuery, libSaved, libWrite } from './library.js';
import { sorted } from './sorts.js';

/* ---- where each title was left ------------------------------------------ */
//
// History says a title was opened; it does not say it was finished. The
// position is what turns the history into "continue watching", and it is
// written sparsely — every five seconds at most, plus the two moments that
// matter: pausing, and leaving the sheet.

function savePosition(slug, vid) {
  if (!slug || !vid) return;
  const d = Number(vid.duration);
  const t = Number(vid.currentTime);
  if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(t)) return;
  if (t >= d - 10) { clearPosition(slug); return; }   // watched to the end
  if (t < 5) return;                                  // nothing worth keeping
  lib.positions[slug] = { t: Math.round(t), d: Math.round(d), at: Date.now() };
  libWrite();
  // The account is told where this title stands as it stands, which is also
  // what puts the title at the right second in the desktop window.
  accountPosition(slug, lib.positions[slug]);
}

function clearPosition(slug) {
  if (!lib.positions[slug]) return;
  delete lib.positions[slug];
  libWrite();
  // Finished here is finished on the account: leaving its row behind would put
  // the title straight back into "continue watching" on the next pull.
  accountPosition(slug, null);
}

/** How far through a title is, as a percentage, or 0 when there is nothing. */
function progressOf(slug) {
  const p = lib.positions[slug];
  if (!p || !p.d) return 0;
  const pct = Math.round((p.t / p.d) * 100);
  return pct > 1 && pct < 98 ? pct : 0;
}

function libMatches(e) {
  if (!libQuery) return true;
  const needle = libQuery.toLowerCase();
  return String(e.name ?? '').toLowerCase().includes(needle)
    || String(e.brand ?? '').toLowerCase().includes(needle);
}

function renderLibrary() {
  // This device's favorites and history were the 18+ catalogue's titles, and
  // the panel that drew them was removed with that area — the page no longer
  // has the elements below, so there is nothing to draw.
  if (!$('#lib-count')) return;
  const needle = libQuery.trim();
  // Each list is filtered and then put in the order its own control asks for:
  // a favorite filed last year and one filed tonight are not the same thing.
  const favs = sorted('fav', lib.favorites.filter(libMatches));
  const hist = sorted('hist', lib.history.filter(libMatches));

  $('#lib-count').textContent = `${lib.favorites.length} favorite${lib.favorites.length === 1 ? '' : 's'} · ${lib.history.length} watched`;
  $('#fav-count').textContent = needle ? `${favs.length} of ${lib.favorites.length}` : String(lib.favorites.length);
  $('#hist-count').textContent = needle ? `${hist.length} of ${lib.history.length}` : String(lib.history.length);
  $('#hist-clear').hidden = lib.history.length === 0;

  const warn = $('#lib-warn');
  warn.hidden = libSaved;
  warn.textContent = 'This device will not keep local data, so favorites and history are forgotten when the app closes.';

  $('#fav-grid').innerHTML = favs.map((e) => cardHtml(e, { local: true })).join('');
  const favNote = $('#fav-note');
  favNote.hidden = favs.length > 0;
  favNote.textContent = needle
    ? `No favorite matches “${libQuery}”.`
    : 'Nothing filed yet. The heart on any card puts a title here.';

  $('#hist-grid').innerHTML = hist.map((e) => cardHtml(e, { local: true, progress: true })).join('');
  const histNote = $('#hist-note');
  histNote.hidden = hist.length > 0;
  histNote.textContent = needle
    ? `Nothing you opened matches “${libQuery}”.`
    : 'Nothing opened yet. A title lands here once a stream for it resolves.';

  renderContinue(needle);
}

/**
 * The titles that are part-way through, newest first. This is the rail that
 * answers "where was I" — history alone cannot, because a finished title and an
 * abandoned one look identical in it.
 *
 * It is drawn twice from the one record: on the Library's own shelf, where the
 * reader browses everything, and at the top of the 18+ area itself, where they
 * are when they want to pick the last thing up again. Only the Library's copy
 * follows that view's search box; the area's rail is about the area.
 */
const CONTINUE_PLACES = [
  { rail: 'cont-rail', head: 'cont-head', count: 'cont-count', note: 'cont-note', filtered: true },
  { rail: 'browse-cont-rail', head: 'browse-cont-head', count: 'browse-cont-count', note: 'browse-cont-note', filtered: false },
];

function renderContinue(needle) {
  // The order it is in is the order of *watching*, not of first opening: the
  // position is what was written last, so it is what "last watched" means.
  const part = sorted('cont', lib.history
    .filter((e) => progressOf(e.slug) > 0)
    .map((e) => ({ ...e, at: lib.positions[e.slug]?.at ?? e.at })));
  const html = part.slice(0, 12).map((e) => cardHtml(e, { local: true, progress: true })).join('');

  for (const place of CONTINUE_PLACES) {
    const rail = $('#' + place.rail);
    const head = $('#' + place.head);
    if (!rail || !head) continue;
    const rows = place.filtered && needle ? part.filter(libMatches) : part;
    head.hidden = rows.length === 0;
    rail.hidden = rows.length === 0;
    const count = $('#' + place.count);
    if (count) count.textContent = String(rows.length);
    const note = $('#' + place.note);
    if (note) {
      note.hidden = rows.length > 0;
      note.textContent = 'Titles you start watching appear here, so you can pick them up where you stopped.';
    }
    rail.innerHTML = rows.slice(0, 12).map((e) => cardHtml(e, { local: true, progress: true })).join('');
  }
}

// The same toggle, as a pill, inside a title page.
function favPill(slug) {
  const on = isFav(slug);
  return `<button class="pill pill-ghost" type="button" data-fav="${esc(slug)}" aria-pressed="${on}">
      <svg viewBox="0 0 24 24" stroke-linejoin="round"><path d="M12 20.4 4.9 14.1A5.3 5.3 0 0 1 12 6.3a5.3 5.3 0 0 1 7.1 7.8Z"/></svg>
      <span class="fav-label">${on ? 'In library' : 'Favorite'}</span>
    </button>`;
}

// The two 18+ lists and the rail above them are redrawn in place when their
// own order changes — local data, so no request is involved.
const LOCAL_SORTS = new Set(['fav', 'hist', 'cont']);
document.addEventListener('htv:sort', (e) => {
  if (LOCAL_SORTS.has(e.detail?.name)) renderLibrary();
});

export { savePosition, clearPosition, progressOf, libMatches, renderLibrary, renderContinue, favPill };
