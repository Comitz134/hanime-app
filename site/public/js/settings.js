// settings.js — the Settings tab: the SEKAI account, profiles and sync, the
// desktop app's colour themes, local data controls, and a short About card.

import { esc, icon, openModal, toast, applyTheme } from './ui.js';
import * as store from './store.js';
import * as account from './account.js';
import { syncNow } from './account-sync.js';

const THEMES = [
  { id: 'white', name: 'White', bg: '#0D0D0D', accent: '#F5F5F5', accent2: '#9AA0A6' },
  { id: 'gold', name: 'Gold', bg: '#0F0E0B', accent: '#E8A91C', accent2: '#FFD45C' },
  { id: 'jade', name: 'Jade', bg: '#0B0F0D', accent: '#22D37C', accent2: '#0BBF9A' },
  { id: 'rose_gold', name: 'Rose Gold', bg: '#100C0F', accent: '#EC70A9', accent2: '#B75AFF' },
  { id: 'arctic_blue', name: 'Arctic Blue', bg: '#0B0E14', accent: '#3185F5', accent2: '#4DE3FF' },
  { id: 'graphite', name: 'Graphite', bg: '#0C0D0F', accent: '#AAB2BE', accent2: '#F3F5F7' },
  { id: 'crimson', name: 'Crimson', bg: '#0D0D0D', accent: '#E53935', accent2: '#FF5252' },
  { id: 'ocean', name: 'Ocean', bg: '#0D0D0F', accent: '#1E88E5', accent2: '#42A5F5' },
  { id: 'violet', name: 'Violet', bg: '#0D0D0F', accent: '#8E24AA', accent2: '#AB47BC' },
  { id: 'emerald', name: 'Emerald', bg: '#0D0D0D', accent: '#43A047', accent2: '#66BB6A' },
  { id: 'amber', name: 'Amber', bg: '#0F0D0D', accent: '#FB8C00', accent2: '#FFA726' },
  { id: 'rose', name: 'Rose', bg: '#0D0D0D', accent: '#D81B60', accent2: '#EC407A' },
];

function initialOf(name) {
  return String(name || 'P').trim().charAt(0).toUpperCase() || 'P';
}

export function renderSettings(root, ctx) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());
  let syncNote = '';
  let busy = false;

  const accountHtml = () => {
    if (!account.configured()) {
      return `<section class="set-card" id="account-card">
        <h2>Account</h2>
        <p class="sub">This build has no account backend.</p>
      </section>`;
    }
    if (!account.signedIn()) {
      return `<section class="set-card" id="account-card">
        <h2>Account</h2>
        <p class="sub">Sign in with your SEKAI account. Saved titles, watching, history, profiles and your manga shelf stay the same on the desktop app, the phone app and this browser.</p>
        <div class="acc-form">
          <label class="acc-field"><span>Email</span><input class="input" type="email" id="acc-email" autocomplete="username" placeholder="you@example.com"></label>
          <label class="acc-field"><span>Password</span><input class="input" type="password" id="acc-pass" autocomplete="current-password" placeholder="Password"></label>
          <div class="acc-actions">
            <button class="btn btn-primary" type="button" id="acc-signin">Sign in</button>
            <button class="btn btn-soft" type="button" id="acc-signup">Create account</button>
          </div>
        </div>
        <div class="acc-note" id="account-note"${syncNote ? '' : ' hidden'}>${esc(syncNote)}</div>
        <p class="acc-small">Use the same account as the desktop or phone app. Each profile has its own library, watching list, history and manga shelf (up to 4 profiles). Signing in on this browser does not sign out your other devices.</p>
      </section>`;
    }
    const list = account.profiles();
    const active = account.activeProfile();
    const full = list.length >= 4;
    return `<section class="set-card" id="account-card">
      <h2>Account</h2>
      <div class="set-row acc-head">
        <div><div class="t">${esc(account.accountEmail())}</div><div class="d">Signed in. Library, watching, history, profiles and manga shelf sync with this account.</div></div>
        <button class="btn btn-soft" type="button" id="acc-signout">Sign out</button>
      </div>

      <div class="acc-block">
        <div class="t">Profiles</div>
        <div class="d">Each profile keeps its own library, watching list, history and manga shelf.</div>
        <div class="acc-profiles">
          ${list.map((p) => `<button class="profile-chip${p.profile_index === active.profile_index ? ' active' : ''}" type="button" data-profile-pick="${p.profile_index}" aria-pressed="${p.profile_index === active.profile_index}">
            <span class="profile-avatar" style="background:${esc(p.avatar_color_hex)}">${esc(initialOf(p.name))}</span>
            <span>${esc(p.name)}</span>
            ${p.profile_index === active.profile_index ? icon('check') : ''}
          </button>`).join('')}
        </div>
        <div class="acc-add">
          <input class="input" type="text" maxlength="24" id="acc-new-profile" placeholder="New profile name" aria-label="New profile name"${full ? ' disabled' : ''}>
          <button class="btn btn-soft" type="button" id="acc-add-profile"${full ? ' disabled' : ''}>Add profile</button>
        </div>
        ${full ? '<p class="acc-small">An account can have up to 4 profiles.</p>' : ''}
      </div>

      <div class="set-row acc-sync">
        <div><div class="t">Sync now</div><div class="d" id="account-note">${esc(syncNote || 'Pull the account\u2019s library, watching, history and manga shelf, and push what this browser has.')}</div></div>
        <button class="btn btn-primary" type="button" id="acc-sync">Sync now</button>
      </div>
      <p class="acc-small">Not synced, by design: watched episode marks and recent searches stay on this browser. Manga chapters open on mangafire.to; the shelf and last chapter you opened sync, the last page stays on this device.</p>
    </section>`;
  };

  const setNote = (text, isError) => {
    syncNote = text || '';
    const el = root.querySelector('#account-note');
    if (el) {
      el.textContent = syncNote;
      el.hidden = !syncNote;
      el.classList.toggle('error', !!isError);
    }
  };

  const paint = () => {
    if (!current()) return;
    const active = store.getSettings().theme;
    root.innerHTML = `
      <div class="page settings-wrap">
        <div class="page-head">
          <h1 class="page-title">Settings</h1>
          <p class="page-sub">Account, profiles, appearance, stored data and about this website.</p>
        </div>

        ${accountHtml()}

        <section class="set-card">
          <h2>Appearance</h2>
          <p class="sub">The desktop app's themes: each one sets the accent and the dark background.</p>
          <div class="theme-grid">
            ${THEMES.map((t) => `
              <button class="theme-opt${active === t.id ? ' active' : ''}" type="button" data-theme-pick="${t.id}" aria-pressed="${active === t.id}">
                <span class="theme-swatch" style="background:${t.bg}">
                  <span class="a" style="background:${t.accent}"></span>
                  <span class="b" style="background:${t.accent2}"></span>
                </span>
                <span class="name">${t.name}${active === t.id ? icon('check') : ''}</span>
              </button>`).join('')}
          </div>
        </section>

        <section class="set-card">
          <h2>Data</h2>
          <p class="sub">Saved titles, watch progress and searches stay in this browser. When you are signed in they also sync with your account for the active profile.</p>
          <div class="set-row">
            <div><div class="t">Clear search history</div><div class="d">Removes the recent searches shown on the Search page.</div></div>
            <button class="btn btn-soft" type="button" id="clear-searches">Clear</button>
          </div>
          <div class="set-row">
            <div><div class="t">Clear watch history</div><div class="d">Removes the History shelf. Saved titles and Continue Watching stay.</div></div>
            <button class="btn btn-soft" type="button" id="clear-history">Clear</button>
          </div>
          <div class="set-row">
            <div><div class="t">Clear library and watch progress</div><div class="d">Removes saved titles, watched marks, Continue Watching and Continue Reading on this profile${account.signedIn() ? ', and on the account for this profile' : ''}.</div></div>
            <button class="btn btn-danger" type="button" id="clear-lib">Clear</button>
          </div>
        </section>

        <section class="set-card">
          <h2>About</h2>
          <div class="set-row">
            <div><div class="t">SEKAI website</div><div class="d">The desktop app's look, rebuilt for the web.</div></div>
            <span class="badge">Web</span>
          </div>
          <div class="set-row">
            <div><div class="t">Server</div><div class="d">${esc(location.host)}</div></div>
          </div>
          <div class="set-row">
            <div><div class="t">Player</div><div class="d">Episodes and films play in the catalogues' embed players.</div></div>
          </div>
        </section>
      </div>`;

    wireAccount();
    wireData();

    root.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.themePick;
        applyTheme(id);
        store.setSetting('theme', id);
        paint();
      });
    });
  };

  const wireAccount = () => {
    const card = root.querySelector('#account-card');
    if (!card) return;

    const signInBtn = card.querySelector('#acc-signin');
    if (signInBtn) {
      const submit = async (mode) => {
        if (busy) return;
        const email = String(card.querySelector('#acc-email')?.value || '').trim();
        const pass = String(card.querySelector('#acc-pass')?.value || '');
        if (!email || !pass) { setNote('Enter your email and password.', true); return; }
        if (mode === 'signup' && pass.length < 6) { setNote('Use a password with at least 6 characters.', true); return; }
        busy = true;
        const buttons = [card.querySelector('#acc-signin'), card.querySelector('#acc-signup')].filter(Boolean);
        buttons.forEach((b) => { b.disabled = true; });
        setNote(mode === 'signup' ? 'Creating account…' : 'Signing in…', false);
        try {
          if (mode === 'signup') {
            const inNow = await account.signUp(email, pass);
            if (!inNow) {
              busy = false;
              buttons.forEach((b) => { b.disabled = false; });
              setNote('Account created. Check your email to confirm it, then sign in here.', false);
              return;
            }
          } else {
            await account.signIn(email, pass);
          }
          busy = false;
          toast(mode === 'signup' ? 'Account created and signed in' : 'Signed in');
          if (current()) paint();
        } catch (e) {
          busy = false;
          buttons.forEach((b) => { b.disabled = false; });
          setNote(account.plainReason(e && e.message), true);
        }
      };
      signInBtn.addEventListener('click', () => submit('signin'));
      card.querySelector('#acc-signup')?.addEventListener('click', () => submit('signup'));
      card.querySelector('#acc-pass')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit('signin'); });
      return;
    }

    card.querySelector('#acc-signout')?.addEventListener('click', async () => {
      const modal = openModal(`
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-head">
            <div class="head-text">
              <h2>Sign out?</h2>
              <div class="sub">This browser stops syncing and forgets its session. Your library stays on your account and in this browser.</div>
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-soft" type="button" data-no>Cancel</button>
            <button class="btn btn-primary" type="button" data-yes>Sign out</button>
          </div>
        </div>`);
      modal.el.querySelector('[data-no]').addEventListener('click', () => modal.close());
      modal.el.querySelector('[data-yes]').addEventListener('click', async () => {
        modal.close();
        await account.signOut();
        syncNote = '';
        toast('Signed out');
        if (current()) paint();
      });
    });

    card.querySelectorAll('[data-profile-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const index = Number(btn.dataset.profilePick);
        if (index === account.activeProfile().profile_index) return;
        account.setActiveProfile(index);
        const p = account.activeProfile();
        toast(`Switched to ${p.name}`);
        paint();
      });
    });

    const addBtn = card.querySelector('#acc-add-profile');
    const addInput = card.querySelector('#acc-new-profile');
    if (addBtn && addInput) {
      const add = async () => {
        const name = addInput.value.trim();
        if (!name) { addInput.focus(); return; }
        addBtn.disabled = true;
        try {
          await account.createProfile(name);
          const p = account.activeProfile();
          toast(`Profile ${p.name} added`);
          if (current()) paint();
        } catch (e) {
          addBtn.disabled = false;
          setNote(account.plainReason(e && e.message), true);
        }
      };
      addBtn.addEventListener('click', add);
      addInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    }

    const syncBtn = card.querySelector('#acc-sync');
    if (syncBtn) {
      syncBtn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        syncBtn.disabled = true;
        setNote('Syncing…', false);
        try {
          const out = await syncNow();
          setNote((out && out.note) || 'Synced.', false);
          toast('Sync finished');
        } catch (e) {
          setNote(`Sync failed — ${account.plainReason(e && e.message)}`, true);
        }
        busy = false;
        syncBtn.disabled = false;
      });
    }
  };

  const wireData = () => {
    root.querySelector('#clear-searches')?.addEventListener('click', () => {
      store.clearSearches();
      toast('Search history cleared');
    });

    root.querySelector('#clear-history')?.addEventListener('click', () => {
      store.clearHistory();
      toast('Watch history cleared');
    });

    root.querySelector('#clear-lib')?.addEventListener('click', () => {
      const modal = openModal(`
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-head">
            <div class="head-text">
              <h2>Clear library?</h2>
              <div class="sub">Saved titles, watched episodes, Continue Watching and Continue Reading will be removed${account.signedIn() ? ' from this browser and from your account for this profile' : ' from this browser'}.</div>
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-soft" type="button" data-no>Cancel</button>
            <button class="btn btn-danger" type="button" data-yes>Clear</button>
          </div>
        </div>`);
      modal.el.querySelector('[data-no]').addEventListener('click', () => modal.close());
      modal.el.querySelector('[data-yes]').addEventListener('click', () => {
        store.clearLibrary();
        modal.close();
        toast('Library cleared');
      });
    });
  };

  const onAccount = () => { if (current()) paint(); };
  const onProfile = () => { if (current()) paint(); };
  const onStatus = (e) => {
    if (!current()) return;
    const detail = (e && e.detail) || {};
    if (detail.syncing) setNote('Syncing…', false);
    else if (detail.note) setNote(detail.note, /failed|not run|\.sql/i.test(detail.note));
  };
  window.addEventListener('sekai:account', onAccount);
  window.addEventListener('sekai:profile', onProfile);
  window.addEventListener('sekai:account-status', onStatus);
  if (ctx) ctx.onCleanup(() => {
    alive = false;
    window.removeEventListener('sekai:account', onAccount);
    window.removeEventListener('sekai:profile', onProfile);
    window.removeEventListener('sekai:account-status', onStatus);
  });
  paint();
}
