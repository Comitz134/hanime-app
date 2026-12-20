// app.js — the website's shell: a small History API router around the rail
// (Home, Search, Library, Settings) and the detail pages.

import * as store from './store.js';
import * as account from './account.js';
import { initAccountSync } from './account-sync.js';
import { applyTheme, closeModal, esc, icon, openModal, toast } from './ui.js';
import { renderHome } from './home.js';
import { renderSearch } from './search.js';
import { renderLibrary } from './library.js';
import { renderSettings } from './settings.js';
import { renderAnime } from './anime.js';
import { renderMovies } from './movies.js';
import { renderManga } from './manga.js';
import { renderLanding } from './landing.js';
import { maybeShowMangaOnboarding } from './manga-onboarding.js';

const ROUTES = [
  {
    re: /^\/$/,
    nav: 'landing',
    landing: true,
    title: 'SEKAI — anime, manga, movies and series on every screen',
    view: (root, m, params, ctx) => renderLanding(root, ctx),
  },
  { re: /^\/home\/?$/, nav: 'home', title: 'Home · SEKAI', view: (root, m, params, ctx) => renderHome(root, ctx) },
  { re: /^\/search\/?$/, nav: 'search', title: 'Search · SEKAI', view: (root, m, params, ctx) => renderSearch(root, params, ctx) },
  { re: /^\/library\/?$/, nav: 'library', title: 'Library · SEKAI', view: (root, m, params, ctx) => renderLibrary(root, ctx) },
  { re: /^\/settings\/?$/, nav: 'settings', title: 'Settings · SEKAI', view: (root, m, params, ctx) => renderSettings(root, ctx) },
  {
    re: /^\/anime\/(\d+)\/?$/,
    nav: 'home',
    title: 'Anime · SEKAI',
    view: (root, m, params, ctx) => renderAnime(root, { id: Number(m[1]), params, ctx }),
  },
  {
    re: /^\/movies\/(movie|tv)\/([^/]+)\/?$/i,
    nav: 'home',
    title: 'Movies & Series · SEKAI',
    view: (root, m, params, ctx) => renderMovies(root, {
      type: m[1].toLowerCase(),
      slug: decodeURIComponent(m[2]),
      params,
      ctx,
    }),
  },
  {
    re: /^\/manga\/([^/]+)\/?$/,
    nav: 'home',
    title: 'Manga · SEKAI',
    view: (root, m, params, ctx) => renderManga(root, { hid: decodeURIComponent(m[1]), params, ctx }),
  },
];

/* ------------------------------------------------- sidebar account chip */

let syncState = { syncing: false, note: '' };

function initialOf(name) {
  return String(name || 'P').trim().charAt(0).toUpperCase() || 'P';
}

function renderSideAccount() {
  const el = document.getElementById('side-account');
  if (!el) return;
  if (!account.signedIn()) {
    el.innerHTML = `<a class="side-acc-btn" href="/settings" data-link title="Sign in to sync your library">
      <span class="side-acc-avatar" aria-hidden="true">${icon('person')}</span>
      <span class="side-acc-text"><span class="side-acc-name">Sign in</span><span class="side-acc-sub">Account &amp; sync</span></span>
    </a>`;
    return;
  }
  const p = account.activeProfile();
  const sub = syncState.syncing ? 'Syncing…' : account.accountEmail();
  el.innerHTML = `<button class="side-acc-btn" type="button" data-profile-open title="Profiles and account">
      <span class="side-acc-avatar" aria-hidden="true" style="background:${esc(p.avatar_color_hex)}">${esc(initialOf(p.name))}</span>
      <span class="side-acc-text"><span class="side-acc-name">${esc(p.name)}</span><span class="side-acc-sub">${esc(sub)}</span></span>
      <span class="side-acc-caret" aria-hidden="true">▾</span>
    </button>`;
  el.querySelector('[data-profile-open]')?.addEventListener('click', openProfilePicker);
}

function openProfilePicker() {
  if (!account.signedIn()) { navigate('/settings'); return; }
  const modal = openModal('<div class="modal profile-modal" role="dialog" aria-modal="true"></div>');

  const paint = () => {
    const list = account.profiles();
    const active = account.activeProfile().profile_index;
    const full = list.length >= 4;
    modal.el.innerHTML = `<div class="modal profile-modal" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div class="head-text">
          <h2>Profiles</h2>
          <div class="sub">${esc(account.accountEmail())}</div>
        </div>
      </div>
      <div class="profile-list">
        ${list.map((p) => `<button class="profile-row${p.profile_index === active ? ' active' : ''}" type="button" data-pick="${p.profile_index}" aria-pressed="${p.profile_index === active}">
          <span class="profile-avatar" style="background:${esc(p.avatar_color_hex)}">${esc(initialOf(p.name))}</span>
          <span class="profile-name">${esc(p.name)}</span>
          ${p.profile_index === active ? icon('check') : ''}
        </button>`).join('')}
      </div>
      ${full ? '<div class="acc-note">An account can have up to 4 profiles.</div>' : `
      <div class="profile-add">
        <input class="input" type="text" maxlength="24" placeholder="New profile name" data-new-profile aria-label="New profile name">
        <button class="btn btn-primary" type="button" data-add-profile>Add profile</button>
      </div>`}
      <div class="modal-actions">
        <a class="btn btn-soft" href="/settings" data-link data-account-link>Account settings</a>
      </div>
    </div>`;

    modal.el.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const index = Number(btn.dataset.pick);
        account.setActiveProfile(index);
        const p = account.activeProfile();
        modal.close();
        toast(`Switched to ${p.name}`);
      });
    });
    modal.el.querySelector('[data-account-link]')?.addEventListener('click', () => modal.close());

    const input = modal.el.querySelector('[data-new-profile]');
    const addBtn = modal.el.querySelector('[data-add-profile]');
    if (addBtn && input) {
      const add = async () => {
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        addBtn.disabled = true;
        try {
          const index = await account.createProfile(name);
          account.setActiveProfile(index);
          const p = account.activeProfile();
          modal.close();
          toast(`Profile ${p.name} added`);
        } catch (e) {
          addBtn.disabled = false;
          toast(account.plainReason(e && e.message));
        }
      };
      addBtn.addEventListener('click', add);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    }
  };
  paint();
}

let cleanups = [];
let navToken = 0;

function runCleanups() {
  const list = cleanups;
  cleanups = [];
  for (const fn of list) {
    try { fn(); } catch (e) { /* a view's cleanup must never stop navigation */ }
  }
}

function renderRoute({ scroll = true } = {}) {
  const token = ++navToken;
  runCleanups();
  closeModal();

  const view = document.getElementById('view');
  if (!view) return;

  const url = new URL(window.location.href);
  let path = url.pathname;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);

  let route = ROUTES.find((r) => r.re.test(path));
  if (!route) {
    try { history.replaceState({ sekai: true }, '', '/'); } catch (e) { /* ignore */ }
    route = ROUTES[0];
    path = '/';
  }

  document.body.classList.toggle('is-landing', route.landing === true);
  const match = path.match(route.re);
  const ctx = {
    isCurrent: () => token === navToken,
    onCleanup: (fn) => { if (typeof fn === 'function') cleanups.push(fn); },
  };

  document.querySelectorAll('.side-item').forEach((a) => {
    const on = a.dataset.nav === route.nav;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = route.title;

  view.innerHTML = '';
  if (scroll) window.scrollTo(0, 0);
  try {
    const out = route.view(view, match, url.searchParams, ctx);
    if (out && typeof out.catch === 'function') {
      out.catch((e) => {
        if (!ctx.isCurrent()) return;
        view.innerHTML = `<div class="page"><div class="empty-card" style="margin:24px 0">
          <h3>Something went wrong</h3><p>${String((e && e.message) || e)}</p>
          <a class="btn btn-primary" href="/home" data-link>Back to Home</a>
        </div></div>`;
      });
    }
  } catch (e) {
    view.innerHTML = `<div class="page"><div class="empty-card" style="margin:24px 0">
      <h3>Something went wrong</h3><p>${String((e && e.message) || e)}</p>
      <a class="btn btn-primary" href="/home" data-link>Back to Home</a>
    </div></div>`;
  }
}

export function navigate(href, { replace = false } = {}) {
  try {
    if (replace) history.replaceState({ sekai: true }, '', href);
    else history.pushState({ sekai: true }, '', href);
  } catch (e) {
    window.location.assign(href);
    return;
  }
  renderRoute();
}

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const link = e.target.closest('a[data-link]');
  if (!link) return;
  const href = link.getAttribute('href');
  if (!href || /^(https?:)?\/\//i.test(href) || href.startsWith('mailto:')) return;
  if (link.target === '_blank' || link.hasAttribute('download')) return;
  e.preventDefault();
  const here = window.location.pathname + window.location.search;
  if (href === here) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  navigate(href);
});

window.addEventListener('popstate', () => renderRoute({ scroll: false }));

function boot() {
  applyTheme(store.getSettings().theme);
  renderSideAccount();
  window.addEventListener('sekai:account', () => { renderSideAccount(); renderRoute({ scroll: false }); });
  window.addEventListener('sekai:profile', () => renderSideAccount());
  window.addEventListener('sekai:account-status', (e) => {
    const detail = (e && e.detail) || {};
    syncState = { syncing: !!detail.syncing, note: String(detail.note || '') };
    renderSideAccount();
  });
  renderRoute();
  initAccountSync();
  maybeShowMangaOnboarding();
}

boot();
