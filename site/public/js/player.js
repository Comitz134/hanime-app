// player.js — the stream picker sheet and the embed player.
//
// Both work like the desktop app's two steps: a title's Play button opens a
// sheet with the available streams, and picking one opens the player. Anime
// streams come from LunarX through the Worker; film streams are the cinehd
// embed doors (a source that reports ok:false stays listed but disabled).

import { esc, icon, openModal } from './ui.js';

const SOURCE_SKELETON = [0, 1, 2].map(() => `
  <div class="source-row skel" aria-hidden="true">
    <span class="ico shimmer"></span>
    <span class="lbl">
      <span class="bar shimmer" style="width:46%"></span>
      <span class="bar shimmer" style="width:28%;height:10px;margin-top:8px"></span>
    </span>
  </div>`).join('');

/**
 * Open the stream picker sheet.
 *  - load(): Promise<Array<{label,url,ok?,note?}>>
 *  - onPick(source): called after the sheet closes
 *  - onClose(): called whenever the sheet closes (also after a pick)
 */
export function openStreamPicker({ heading = 'Select a stream', sub = '', load, onPick, onClose }) {
  const modal = openModal(`
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div class="head-text">
          <h2>${esc(heading)}</h2>
          ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}
        </div>
        <button class="modal-close" type="button" data-close aria-label="Close">${icon('close')}</button>
      </div>
      <div class="source-list" id="source-list">${SOURCE_SKELETON}</div>
    </div>
  `, { onClose });

  modal.el.querySelector('[data-close]').addEventListener('click', () => modal.close());
  const list = modal.el.querySelector('#source-list');

  Promise.resolve()
    .then(() => load())
    .then((sources) => {
      if (!modal.el.isConnected) return;
      const rows = (Array.isArray(sources) ? sources : [])
        .filter((s) => s && s.url)
        .slice()
        .sort((a, b) => Number(b.ok !== false) - Number(a.ok !== false));
      if (!rows.length) {
        list.innerHTML = '<div class="modal-note">No streams were found for this episode. Try again in a moment.</div>';
        return;
      }
      list.innerHTML = rows.map((s, i) => {
        const ok = s.ok !== false;
        const note = ok ? 'Embed player' : `Unavailable${s.note ? ` · ${s.note}` : ''}`;
        return `<button class="source-row" type="button" data-src="${i}"${ok ? '' : ' disabled'}>
          <span class="ico">${icon('play')}</span>
          <span class="lbl"><span class="n">${esc(s.label || 'Stream')}</span><span class="s">${esc(note)}</span></span>
          <span class="go">${ok ? icon('chevron') : ''}</span>
        </button>`;
      }).join('');
      list.querySelectorAll('[data-src]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const source = rows[Number(btn.dataset.src)];
          if (!source || source.ok === false) return;
          modal.close();
          if (typeof onPick === 'function') onPick(source);
        });
      });
    })
    .catch((e) => {
      if (!modal.el.isConnected) return;
      list.innerHTML = `<div class="modal-note">Could not load the streams — ${esc((e && e.message) || 'network error')}.</div>`;
    });

  return modal;
}

/**
 * Open the embed player full-screen.
 *  - onSources(): reopen the stream picker for this episode
 *  - onNext(): play the next episode (button hidden when null)
 *  - onClose(): called when the player closes
 */
export function openPlayer({ title, sub = '', url, onSources, onNext, nextLabel = 'Next episode', onClose }) {
  const modal = openModal(`
    <div class="player-modal">
      <header class="player-bar">
        <button class="pbtn round" type="button" data-player-close aria-label="Close player" title="Close player">${icon('arrow_back')}</button>
        <div class="p-info">
          <div class="p-title">${esc(title)}</div>
          ${sub ? `<div class="p-sub">${esc(sub)}</div>` : ''}
        </div>
        <div class="p-actions">
          ${onSources ? `<button class="pbtn" type="button" data-sources title="Change stream">${icon('list')}<span class="long">Sources</span></button>` : ''}
          ${onNext ? `<button class="pbtn" type="button" data-next>${icon('skip_next')}<span class="long">${esc(nextLabel)}</span></button>` : ''}
        </div>
      </header>
      <div class="player-stage">
        <iframe src="${esc(url)}" title="${esc(title)}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>
      </div>
    </div>
  `, { backdropClass: 'player-backdrop', dismissible: false, onClose });

  modal.el.querySelector('[data-player-close]').addEventListener('click', () => modal.close());
  modal.el.querySelector('[data-sources]')?.addEventListener('click', () => {
    if (typeof onSources === 'function') onSources();
  });
  modal.el.querySelector('[data-next]')?.addEventListener('click', () => {
    if (typeof onNext === 'function') onNext();
  });
  return modal;
}
