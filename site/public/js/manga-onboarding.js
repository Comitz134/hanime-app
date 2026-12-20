// manga-onboarding.js — the one-time manga setup popup after this update.
//
// The first visit gets one popup: search the Keiyoushi web-port sources, turn
// on the ones you want, then pick the default used by Home and browsing. The
// popup is marked seen as soon as it opens; the same choices stay available in
// Settings -> Manga sources.

import { esc, icon, openModal, toast } from './ui.js';
import * as mangaSources from './manga-sources.js';

const SOURCE_LANGS = { all: 'Multi', en: 'English', id: 'Indonesian' };
const MAX_SHOWN = 150;
const MANGAFIRE = { id: mangaSources.MANGAFIRE_SOURCE_ID, name: 'MangaFire', sub: 'Built in' };

function sourceLangLabel(lang) {
  const code = String(lang || 'all');
  return SOURCE_LANGS[code] || code.toUpperCase();
}

function detailLine(entry) {
  const lang = sourceLangLabel(entry.lang);
  const warn = entry.contentWarning === 'NSFW' ? ' · 18+' : entry.contentWarning === 'MIXED' ? ' · Mixed' : '';
  const version = entry.version ? ` · v${entry.version}` : '';
  return `${lang}${warn}${version}`;
}

export function maybeShowMangaOnboarding() {
  if (mangaSources.mangaOnboardingSeen()) return;
  mangaSources.markMangaOnboardingSeen();

  let step = 1;
  let query = '';
  let ordered = [];
  let loading = true;
  let failure = '';
  let step2Token = 0;
  let step2Loading = false;
  let choices = [];
  let picked = '';
  let error = '';

  const modal = openModal('<div class="modal ms-modal mo-modal" role="dialog" aria-modal="true" aria-labelledby="mo-title"></div>');
  const shell = modal.el.querySelector('.mo-modal');
  if (!shell) return;

  const close = () => modal.close();

  const paintStep1 = () => {
    shell.innerHTML = `
      <div class="modal-head">
        <div class="head-text">
          <div class="mo-step">Step 1 of 2</div>
          <h2 id="mo-title">Choose Keiyoushi sources</h2>
          <div class="sub">Search and turn on the manga sources you want. Then pick a default.</div>
        </div>
        <button class="modal-close" type="button" data-mo-close aria-label="Close">${icon('close')}</button>
      </div>
      ${loading
        ? '<p class="modal-note mo-loading">Loading Keiyoushi sources…</p>'
        : failure
          ? `<p class="modal-note">${esc(failure)}</p>
             <div class="modal-actions" style="justify-content:flex-start;margin-top:4px"><button class="btn btn-soft" type="button" data-mo-retry>Try again</button></div>`
          : `<div class="field ms-filter mo-search">${icon('search')}<input id="mo-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search Keiyoushi sources…" aria-label="Search Keiyoushi sources" value="${esc(query)}"></div>
             <div class="mo-summary"><span id="mo-count"></span><span id="mo-on"></span></div>
             <div class="ms-list" id="mo-list"></div>`}
      <div class="modal-actions">
        <button class="btn btn-soft" type="button" data-mo-skip>Not now</button>
        <button class="btn btn-primary" type="button" data-mo-next${loading || failure || !ordered.length ? ' disabled' : ''}>Next: choose default</button>
      </div>`;

    shell.querySelector('[data-mo-close]')?.addEventListener('click', close);
    shell.querySelector('[data-mo-skip]')?.addEventListener('click', close);
    shell.querySelector('[data-mo-retry]')?.addEventListener('click', loadRepo);
    shell.querySelector('[data-mo-next]')?.addEventListener('click', () => {
      if (loading || failure || !ordered.length) return;
      showStep2();
    });
    const search = shell.querySelector('#mo-search');
    if (search) {
      search.addEventListener('input', () => {
        query = search.value;
        fillList();
      });
      fillList();
    }
  };

  const fillList = () => {
    const list = shell.querySelector('#mo-list');
    const count = shell.querySelector('#mo-count');
    if (!list) return;
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? ordered.filter((e) => `${e.name || ''} ${e.lang || ''} ${e.pkg || ''} ${e.version || ''}`.toLowerCase().includes(needle))
      : ordered;
    const shown = matches.slice(0, MAX_SHOWN);
    const onCount = ordered.filter((e) => mangaSources.isSourceEnabled(e.id)).length;
    if (count) {
      count.textContent = needle
        ? `${matches.length} match${matches.length === 1 ? '' : 'es'}`
        : `${ordered.length} source${ordered.length === 1 ? '' : 's'}`;
    }
    const onSummary = shell.querySelector('#mo-on');
    if (onSummary) onSummary.textContent = `${onCount} on`;
    if (!matches.length) {
      list.innerHTML = '<p class="modal-note">No source matches that search.</p>';
      return;
    }
    list.innerHTML = shown.map((entry) => {
      const on = mangaSources.isSourceEnabled(entry.id);
      return `<button class="ms-row${on ? ' on' : ''}" type="button" data-mo-source="${esc(entry.id)}" aria-pressed="${on}">
        <span class="ms-row-main"><span class="n">${esc(entry.name || entry.id)}</span><span class="s">${esc(detailLine(entry))}</span></span>
        <span class="ms-toggle" aria-hidden="true">${on ? icon('check') : ''}</span>
      </button>`;
    }).join('') + (matches.length > shown.length
      ? `<p class="modal-note">Showing ${shown.length} of ${matches.length}. Type more to narrow the list.</p>`
      : '');
    list.querySelectorAll('[data-mo-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.moSource;
        const on = !mangaSources.isSourceEnabled(id);
        mangaSources.setSourceEnabled(id, on);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        const toggle = btn.querySelector('.ms-toggle');
        if (toggle) toggle.innerHTML = on ? icon('check') : '';
        const onNow = ordered.filter((e) => mangaSources.isSourceEnabled(e.id)).length;
        const summary = shell.querySelector('#mo-on');
        if (summary) summary.textContent = `${onNow} on`;
      });
    });
  };

  const paintStep2 = () => {
    shell.innerHTML = `
      <div class="modal-head">
        <div class="head-text">
          <div class="mo-step">Step 2 of 2</div>
          <h2 id="mo-title">Select a default source</h2>
          <div class="sub">Home, Discover and the main Manga shelf will use this source. You can change it later in Settings.</div>
        </div>
        <button class="modal-close" type="button" data-mo-close aria-label="Close">${icon('close')}</button>
      </div>
      ${step2Loading
        ? '<p class="modal-note mo-loading">Loading your sources…</p>'
        : `<div class="ms-list mo-default-list">
            ${choices.map((choice) => `<button class="ms-row${choice.id === picked ? ' on' : ''}" type="button" data-mo-default="${esc(choice.id)}" aria-pressed="${choice.id === picked}">
              <span class="ms-row-main"><span class="n">${esc(choice.name)}</span><span class="s">${esc(choice.sub)}</span></span>
              <span class="ms-toggle" aria-hidden="true">${choice.id === picked ? icon('check') : ''}</span>
            </button>`).join('')}
          </div>`}
      <div class="acc-note error" data-mo-error${error ? '' : ' hidden'}>${esc(error)}</div>
      <div class="modal-actions">
        <button class="btn btn-soft" type="button" data-mo-back>Back</button>
        <button class="btn btn-primary" type="button" data-mo-finish${step2Loading || !picked ? ' disabled' : ''}>Finish</button>
      </div>`;

    shell.querySelector('[data-mo-close]')?.addEventListener('click', close);
    shell.querySelector('[data-mo-back]')?.addEventListener('click', () => {
      step2Token += 1;
      step = 1;
      error = '';
      paint();
    });
    shell.querySelectorAll('[data-mo-default]').forEach((btn) => {
      btn.addEventListener('click', () => {
        picked = btn.dataset.moDefault || '';
        error = '';
        shell.querySelectorAll('[data-mo-default]').forEach((row) => {
          const on = row.dataset.moDefault === picked;
          row.classList.toggle('on', on);
          row.setAttribute('aria-pressed', String(on));
          const toggle = row.querySelector('.ms-toggle');
          if (toggle) toggle.innerHTML = on ? icon('check') : '';
        });
        const finish = shell.querySelector('[data-mo-finish]');
        if (finish) finish.disabled = !picked;
        const note = shell.querySelector('[data-mo-error]');
        if (note) note.hidden = true;
      });
    });
    shell.querySelector('[data-mo-finish]')?.addEventListener('click', () => {
      if (!picked) return;
      const choice = choices.find((c) => c.id === picked);
      mangaSources.setDefaultSource(picked);
      modal.close();
      toast(`Default manga source: ${choice ? choice.name : 'MangaFire'}`);
    });
  };

  function paint() {
    if (!shell.isConnected) return;
    if (step === 1) paintStep1();
    else paintStep2();
  }

  async function showStep2() {
    const token = ++step2Token;
    step = 2;
    error = '';
    step2Loading = true;
    choices = [];
    picked = '';
    paint();
    try {
      const enabled = await mangaSources.enabledSources();
      if (token !== step2Token || !shell.isConnected) return;
      choices = [
        ...enabled.map((entry) => ({
          id: entry.id,
          name: entry.name || entry.id,
          sub: detailLine(entry),
        })),
        MANGAFIRE,
      ];
      const saved = mangaSources.defaultSourceId();
      picked = choices.some((c) => c.id === saved) ? saved : (choices[0]?.id || MANGAFIRE.id);
    } catch (e) {
      if (token !== step2Token || !shell.isConnected) return;
      choices = [MANGAFIRE];
      picked = MANGAFIRE.id;
      error = String((e && e.message) || e || 'Your sources could not be loaded.');
    }
    step2Loading = false;
    if (step === 2) paint();
  }

  const loadRepo = async () => {
    loading = true;
    failure = '';
    if (step === 1) paint();
    try {
      const repos = await mangaSources.mangaRepositories();
      const repo = repos.find((r) => r.url === mangaSources.SEED_MANGA_REPO.url)
        || repos.find((r) => r.seeded)
        || repos[0];
      if (!repo || !Array.isArray(repo.extensions) || !repo.extensions.length) {
        throw new Error((repo && repo.error) || 'Keiyoushi sources could not be loaded.');
      }
      ordered = repo.extensions.slice().sort((a, b) => {
        const ea = mangaSources.isSourceEnabled(a.id) ? 0 : 1;
        const eb = mangaSources.isSourceEnabled(b.id) ? 0 : 1;
        if (ea !== eb) return ea - eb;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
      loading = false;
    } catch (e) {
      failure = String((e && e.message) || e || 'Keiyoushi sources could not be loaded.');
      loading = false;
    }
    if (shell.isConnected && step === 1) paint();
  };

  paint();
  loadRepo();
}
