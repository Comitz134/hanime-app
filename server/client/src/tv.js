// tv.js
//
// A ten-foot page has no pointer. Everything here exists because the page was
// built for a phone: cards already carry `tabindex="0"` and `role="button"`,
// but nothing made them reachable from a D-pad, and nothing made Select press
// them.
//
// What this module adds, and nothing else:
//
//   - the body is marked `data-tv` the first time a remote key is seen, so
//     styles/80-tv.css can size the interface for a sofa without touching how
//     the page looks in a browser or on a phone;
//   - arrow keys move focus by *geometry* — the nearest control in that
//     direction — instead of the DOM order, which is what makes a grid and a
//     horizontal rail behave the way the picture says they do;
//   - Select/Enter presses whatever is focused, including the `role="button"`
//     articles the WebView does not activate by itself;
//   - while a sheet or the menu is open, the overlay owns the focus, so a
//     D-pad cannot wander onto the page behind a dialog.
//
// It registers listeners only; it calls nothing at load time.

import { $, $$ } from './core.js';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const DIRECTIONS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/** The overlay that owns the focus, if one is open. */
function overlay() {
  const sheet = $('#sheet');
  if (sheet && sheet.classList.contains('open')) return sheet;
  const menu = $('#nav-menu');
  if (menu && !menu.hidden) return menu;
  return null;
}

/** Visible, laid out and not inside a `hidden` ancestor. */
function onScreen(el) {
  if (el.closest('[hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
}

/**
 * Everything reachable right now, scoped to the open overlay when there is one.
 *
 * A card is one target, not four: the article carries `tabindex="0"` and the
 * heart, the poster link and the play affordance inside it are all focusable
 * too, which a browser's Tab order tolerates and a D-pad does not — Right on a
 * card walked *into* the card instead of to the next one. Descendants of a
 * card are dropped from the traversal and the card itself is kept.
 */
function candidates() {
  const root = overlay() || document;
  return $$(FOCUSABLE, root).filter((el) => onScreen(el)
    && (el.classList.contains('card') || !el.closest('.card')));
}

/** Where a remote starts when nothing is focused: the first card on screen. */
function firstTarget() {
  const list = candidates();
  const inView = list.filter((el) => el.closest('.view[data-active]'));
  return inView.find((el) => el.classList.contains('card')) || list[0] || null;
}

const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * The nearest control in `dir`, from the centre of `from` to the centre of
 * each candidate. Distance along the axis of travel is the cost; distance off
 * that axis is penalised, which is what keeps a row of cards a row — without
 * the penalty, "down" happily lands on the card two columns over because it
 * happens to be a little closer.
 */
function nearest(from, dir) {
  const list = candidates();
  if (!list.length) return null;
  const fc = centre(from.getBoundingClientRect());
  let best = null;
  let bestScore = Infinity;

  for (const el of list) {
    if (el === from) continue;
    const c = centre(el.getBoundingClientRect());
    const dx = c.x - fc.x;
    const dy = c.y - fc.y;

    let along;
    let across;
    if (dir === 'left') {
      if (dx > -8) continue;
      along = -dx;
      across = Math.abs(dy);
    } else if (dir === 'right') {
      if (dx < 8) continue;
      along = dx;
      across = Math.abs(dy);
    } else if (dir === 'up') {
      if (dy > -8) continue;
      along = -dy;
      across = Math.abs(dx);
    } else {
      if (dy < 8) continue;
      along = dy;
      across = Math.abs(dx);
    }

    const score = along + across * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function focusWith(el) {
  if (!el) return false;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
  return true;
}

/** Enter on something the WebView will not click for us — the card articles. */
function press(el) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return false;
  el.click();
  return true;
}

/** Marks the page as a TV once, the first time a remote key arrives. */
function markTv() {
  if (document.body.dataset.tv !== 'true') document.body.dataset.tv = 'true';
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return;

  const dir = DIRECTIONS[e.key];
  if (dir) {
    markTv();
    const active = document.activeElement;
    const inside = active && active !== document.body && onScreen(active)
      && (!overlay() || overlay().contains(active));

    // Nothing focused yet (or focus was left on the page behind an overlay):
    // a remote starts on the first card of the view it is looking at, not on
    // the first control in the document — which is the nav.
    if (!inside) {
      if (focusWith(firstTarget())) e.preventDefault();
      return;
    }

    const next = nearest(active, dir);
    if (next) {
      e.preventDefault();
      focusWith(next);
    }
    return;
  }

  if (e.key === 'Enter' || e.key === ' ') {
    markTv();
    const active = document.activeElement;
    if (active && active !== document.body && press(active)) e.preventDefault();
  }
}, true);

/**
 * An overlay that opens while focus is somewhere on the page behind it would
 * leave the D-pad driving a page nobody can see: the first press would jump
 * from wherever focus was to the overlay's nearest edge. Putting focus on the
 * overlay's first control when it appears is what makes Select-land inside a
 * sheet predictable.
 */
const watch = new MutationObserver(() => {
  const open = overlay();
  if (!open || open.contains(document.activeElement)) return;
  const first = candidates().find((el) => open.contains(el));
  if (first) first.focus({ preventScroll: true });
});

const sheetEl = $('#sheet');
if (sheetEl) watch.observe(sheetEl, { attributes: true, attributeFilter: ['class'] });
const menuEl = $('#nav-menu');
if (menuEl) watch.observe(menuEl, { attributes: true, attributeFilter: ['hidden'] });

export { nearest, candidates };
