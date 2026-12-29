// landing.js — the public home page, styled after nuvio.tv. It speaks for the
// three clients (phone, desktop and web), picks a screen for downloads, then
// points at the shared account, the source and the GitHub releases.

import { esc } from './ui.js';
import * as account from './account.js';

const GITHUB = 'https://github.com/Comitz134/hanime-app';
const RELEASES = `${GITHUB}/releases`;
const LATEST_RELEASE = `${RELEASES}/latest`;
const DESKTOP_RELEASE_FALLBACK = `${RELEASES}/tag/desktop-v1.0.11`;
const HOME = '/home';
const SETTINGS = '/settings';

/* ------------------------------------------------------------ install prompt */
// The browser fires this when the site can be installed as an app (manifest
// and service worker in place). Keep it until the Web tab's button asks for it.

let installPrompt = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    try { window.dispatchEvent(new Event('sekai:install-ready')); } catch (err) { /* ignore */ }
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    try { window.dispatchEvent(new Event('sekai:install-ready')); } catch (err) { /* ignore */ }
  });
}

/* ------------------------------------------------------------------- icons */

const STROKE = {
  download: '<path d="M12 3.5v11"/><path d="m7.5 10 4.5 4.5 4.5-4.5"/><path d="M4.5 19.5h15"/>',
  menu: '<path d="M6 8.5h12"/><path d="M6 15.5h12"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.6"/><path d="M10.6 5.4h2.8"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="1.8"/><path d="M2 19.5h20"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
};

const FILL = {
  github: '<path d="M12 .5C5.65.5.5 5.67.5 12.05c0 5.1 3.3 9.42 7.88 10.95.58.1.8-.25.8-.57 0-.28-.02-1.2-.02-2.18-3.2.7-3.88-1.38-3.88-1.38-.52-1.35-1.3-1.7-1.3-1.7-1.05-.72.07-.72.07-.72 1.17.08 1.77 1.2 1.77 1.2 1.02 1.78 2.72 1.28 3.4.98.1-.75.4-1.28.72-1.57-2.55-.3-5.22-1.3-5.22-5.75 0-1.27.45-2.3 1.17-3.1-.12-.3-.5-1.5.1-3.1 0 0 .97-.3 3.17 1.2a10.9 10.9 0 0 1 5.77 0c2.2-1.5 3.17-1.2 3.17-1.2.6 1.6.22 2.8.1 3.1.72.8 1.17 1.82 1.17 3.1 0 4.47-2.7 5.45-5.27 5.73.42.37.77 1.08.77 2.2 0 1.58-.02 2.85-.02 3.23 0 .32.2.68.8.57A11.55 11.55 0 0 0 23.5 12.05C23.5 5.67 18.35.5 12 .5Z"/>',
  android: '<path d="M6 18c0 .55.45 1 1 1h1v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h2v3.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5V19h1c.55 0 1-.45 1-1V8H6v10zM3.5 8C2.67 8 2 8.67 2 9.5v7c0 .83.67 1.5 1.5 1.5S5 17.33 5 16.5v-7C5 8.67 4.33 8 3.5 8zm17 0c-.83 0-1.5.67-1.5 1.5v7c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5v-7c0-.83-.67-1.5-1.5-1.5zm-4.97-5.84 1.3-1.3c.2-.2.2-.51 0-.71-.2-.2-.51-.2-.71 0l-1.48 1.48C13.85 1.23 12.95 1 12 1c-.96 0-1.86.23-2.66.63L7.85.15c-.2-.2-.51-.2-.71 0-.2.2-.2.51 0 .71l1.31 1.31C6.97 3.26 6 5.01 6 7h12c0-1.99-.97-3.75-2.47-4.84zM10 5H9V4h1v1zm5 0h-1V4h1v1z"/>',
  apple: '<path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z"/>',
  windows: '<path d="M3 5.4 10.4 4.4v7.1H3V5.4zm8.4-1.15L21 3v8.5h-9.6V4.25zM3 12.5h7.4v7.1L3 18.6v-6.1zm8.4 0H21V21l-9.6-1.3v-7.2z"/>',
  linux: '<path d="M12 2.2c-3 0-4.4 2.5-4.4 5.4 0 1.8-.4 2.7-1.4 4.2C5 13.3 4.2 14.7 4.2 16c0 1.2.8 2 2 2 .6 0 1.1.7 1.9 1.2.8.5 1.8.9 3.9.9s3.1-.4 3.9-.9c.8-.5 1.3-1.2 1.9-1.2 1.2 0 2-.8 2-2 0-1.3-.8-2.7-2-4.2-1-1.5-1.4-2.4-1.4-4.2 0-2.9-1.4-5.4-4.4-5.4zm-2.1 5.1c-.5 0-.9-.5-.9-1.1s.4-1.1.9-1.1.9.5.9 1.1-.4 1.1-.9 1.1zm4.2 0c-.5 0-.9-.5-.9-1.1s.4-1.1.9-1.1.9.5.9 1.1-.4 1.1-.9 1.1zM9.8 10c.7.6 1.4.8 2.2.8s1.5-.2 2.2-.8c-.5 1.2-1.2 1.8-2.2 1.8s-1.7-.6-2.2-1.8z"/>',
};

function sIcon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${STROKE[name] || ''}</svg>`;
}
function fIcon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${FILL[name] || ''}</svg>`;
}

/* ------------------------------------------------------------------- helpers */

const PLATFORMS = [
  { name: 'Android', icon: fIcon('android') },
  { name: 'iOS', icon: sIcon('phone') },
  { name: 'Windows', icon: fIcon('windows') },
  { name: 'macOS', icon: fIcon('apple') },
  { name: 'Linux', icon: fIcon('linux') },
  { name: 'Web', icon: sIcon('globe') },
];

const mark = (icon, label, small) => `<span class="nv-client-mark${small ? ' small' : ''}">${icon}<span>${esc(label)}</span></span>`;

const SERVICES = [
  { mark: 'AL', name: 'AniList' },
  { mark: 'TM', name: 'TMDB' },
  { mark: 'MF', name: 'MangaFire' },
  { mark: 'MAL', name: 'MyAnimeList' },
];
const SERVICES_BUILT = [
  { mark: 'SB', name: 'Supabase' },
  { mark: 'GH', name: 'GitHub Releases' },
  { mark: 'CF', name: 'Cloudflare' },
];

const serviceRow = (items, extra = '') => `<div class="nv-services${extra}">
  ${items.map((s) => `<span class="nv-service"><span class="nv-service-mark">${esc(s.mark)}</span><span class="nv-service-name">${esc(s.name)}</span></span>`).join('')}
</div>`;

function dateText(value) {
  const d = new Date(value || '');
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function releaseRows(items) {
  const all = items.filter((r) => r && !r.draft);
  const picked = all.slice(0, 4);
  const desktop = all.find((r) => String(r.tag_name || '').startsWith('desktop-v'));
  if (desktop && !picked.includes(desktop)) picked.push(desktop);
  picked.sort((a, b) => new Date(b.published_at || b.created_at || 0) - new Date(a.published_at || a.created_at || 0));
  return picked.map((r) => {
    const tag = String(r.tag_name || r.name || 'release');
    const isDesktop = tag.startsWith('desktop-');
    return `<a class="nv-release" href="${esc(r.html_url || RELEASES)}" target="_blank" rel="noopener noreferrer">
      <span class="nv-release-tag">${esc(tag)}</span>
      <span class="nv-release-kind">${isDesktop ? 'Desktop' : 'Phone'}</span>
      <span class="nv-release-date">${esc(dateText(r.published_at || r.created_at))}</span>
    </a>`;
  }).join('');
}

function fallbackReleases() {
  return `<a class="nv-release" href="${LATEST_RELEASE}" target="_blank" rel="noopener noreferrer">
      <span class="nv-release-tag">Phone releases</span><span class="nv-release-kind">Phone</span><span class="nv-release-date">On GitHub</span>
    </a>
    <a class="nv-release" href="${DESKTOP_RELEASE_FALLBACK}" target="_blank" rel="noopener noreferrer">
      <span class="nv-release-tag">Desktop v1.0.11</span><span class="nv-release-kind">Desktop</span><span class="nv-release-date">On GitHub</span>
    </a>`;
}

/* --------------------------------------------------------------------- page */

export function renderLanding(root, ctx) {
  const signedIn = account.signedIn();
  const authHref = signedIn ? HOME : SETTINGS;
  const authLabel = signedIn ? 'Open app' : 'Log in';

  root.innerHTML = `
  <div class="landing" id="top">
    <header class="nv-site-header">
      <div class="nv-header-shell">
        <a class="nv-brand" href="/" data-link aria-label="SEKAI home">
          <img src="/logo.png" alt="">
          <span class="nv-brand-name">SEKAI</span>
        </a>
        <nav class="nv-desktop-nav" aria-label="Primary navigation">
          <a class="nv-nav-link is-active" href="/" data-link aria-current="page">Home</a>
          <a class="nv-nav-link" href="${HOME}" data-link>Web app</a>
          <a class="nv-nav-link" href="#get">Download</a>
          <a class="nv-nav-link" href="${GITHUB}" target="_blank" rel="noopener noreferrer">GitHub</a>
        </nav>
        <div class="nv-header-actions">
          <a class="nv-icon-button" href="${GITHUB}" target="_blank" rel="noopener noreferrer" aria-label="SEKAI on GitHub">${fIcon('github')}</a>
          <a class="nv-login-button" href="${authHref}" data-link>${authLabel}</a>
          <button class="nv-mobile-menu-button" type="button" data-menu-toggle aria-label="Open menu" aria-expanded="false" aria-controls="nv-mobile-menu">${sIcon('menu')}</button>
        </div>
      </div>
      <div class="nv-mobile-menu" id="nv-mobile-menu" hidden>
        <a class="nv-mobile-link" href="/" data-link>Home</a>
        <a class="nv-mobile-link" href="${HOME}" data-link>Web app</a>
        <a class="nv-mobile-link" href="#get">Download</a>
        <a class="nv-mobile-link" href="${GITHUB}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a class="nv-mobile-link primary" href="${authHref}" data-link>${authLabel}</a>
      </div>
    </header>

    <section class="nv-hero">
      <div class="nv-wrap nv-hero-inner">
        <div class="nv-hero-copy">
          <h1 class="nv-display">Anime, manga and more, on every screen.</h1>
          <p class="nv-lede">SEKAI is a free client for anime, manga, movies and series. Pick up on your phone, on your desktop, or right here in your browser. One account keeps your profiles, library and place on every screen.</p>
          <div class="nv-hero-actions">
            <a class="nv-btn nv-btn-primary" href="#get">${sIcon('download')}Get SEKAI</a>
            <a class="nv-btn nv-btn-ghost" href="${HOME}" data-link>Open the web app</a>
          </div>
          <p class="nv-hero-note">Built in the open on GitHub. SEKAI does not host or store any media.</p>
        </div>
        <figure class="nv-stage">
          <div class="nv-stage-grid">
            <div class="nv-tv">
              <div class="nv-tv-screen">
                <img src="/assets/screens/web-home.jpg" width="1280" height="800" alt="SEKAI in a desktop browser, showing the featured anime hero and the Trending Anime shelf" fetchpriority="high">
              </div>
            </div>
            <div class="nv-phone" aria-hidden="true">
              <div class="nv-phone-screen">
                <img src="/assets/screens/web-mobile.jpg" width="390" height="844" alt="">
              </div>
              <span class="nv-phone-notch"></span>
            </div>
          </div>
          <figcaption class="nv-hero-note nv-stage-caption">The website on a desktop and on a phone. The phone app, the desktop app and the website use the same account.</figcaption>
        </figure>
      </div>
      <div class="nv-strip">
        <div class="nv-wrap nv-strip-row">
          <div class="nv-strip-items">
            ${PLATFORMS.map((p) => `<span>${p.icon}${esc(p.name)}</span>`).join('')}
          </div>
        </div>
      </div>
    </section>

    <section class="nv-wrap nv-section" id="get" aria-labelledby="nv-get-title">
      <div class="nv-section-head">
        <h2 id="nv-get-title" class="nv-h2">Pick your screen.</h2>
        <p class="nv-body">Every version is built for the screen it runs on. Choose yours and the download is right there.</p>
      </div>
      <div class="nv-switch" role="tablist" aria-label="Choose your screen">
        <button type="button" role="tab" id="nv-tab-phone" aria-controls="nv-panel-phone" aria-selected="true" tabindex="0">${sIcon('phone')}Phone</button>
        <button type="button" role="tab" id="nv-tab-desktop" aria-controls="nv-panel-desktop" aria-selected="false" tabindex="-1">${sIcon('desktop')}Desktop</button>
        <button type="button" role="tab" id="nv-tab-web" aria-controls="nv-panel-web" aria-selected="false" tabindex="-1">${sIcon('globe')}Web</button>
      </div>

      <div class="nv-panel" id="nv-panel-phone" role="tabpanel" aria-labelledby="nv-tab-phone">
        <div class="nv-panel-copy">
          <h3>SEKAI for Android</h3>
          <p>Browse anime, manga, movies and series on your phone. Your profiles, saved titles, watch progress and manga shelf sync with the same account as the desktop app and the website.</p>
          <p class="nv-panel-note">The Android APK is published on GitHub Releases. iOS can be built from the same source.</p>
        </div>
        <div class="nv-panel-side">
          <div class="nv-client-marks" aria-label="Phone platforms">
            ${mark(fIcon('android'), 'Android')}
            ${mark(fIcon('apple'), 'iOS source', true)}
          </div>
          <div class="nv-panel-actions">
            <a class="nv-btn nv-btn-primary" href="${LATEST_RELEASE}" target="_blank" rel="noopener noreferrer">${sIcon('download')}Android APK</a>
            <a class="nv-btn nv-btn-ghost" href="${GITHUB}" target="_blank" rel="noopener noreferrer">${fIcon('github')}Source</a>
          </div>
        </div>
      </div>

      <div class="nv-panel" id="nv-panel-desktop" role="tabpanel" aria-labelledby="nv-tab-desktop" hidden>
        <div class="nv-panel-copy">
          <h3>SEKAI for your desktop</h3>
          <p>A desktop window for your whole library, with the same profile picker, themes and account sync. On Windows it checks GitHub Releases and updates itself when a new build is published.</p>
          <p class="nv-panel-note">Windows builds are on GitHub Releases. macOS and Linux build from the same source.</p>
        </div>
        <div class="nv-panel-side">
          <div class="nv-client-marks" aria-label="Desktop platforms">
            ${mark(fIcon('windows'), 'Windows')}
            ${mark(fIcon('apple'), 'macOS', true)}
            ${mark(fIcon('linux'), 'Linux', true)}
          </div>
          <div class="nv-panel-actions">
            <a class="nv-btn nv-btn-primary" href="${DESKTOP_RELEASE_FALLBACK}" target="_blank" rel="noopener noreferrer" data-desktop-release>${sIcon('download')}Desktop release</a>
            <a class="nv-btn nv-btn-ghost" href="${GITHUB}" target="_blank" rel="noopener noreferrer">${fIcon('github')}Source</a>
          </div>
        </div>
      </div>

      <div class="nv-panel" id="nv-panel-web" role="tabpanel" aria-labelledby="nv-tab-web" hidden>
        <div class="nv-panel-copy">
          <h3>SEKAI in your browser</h3>
          <p>Open the web app and sign in with the same account. Your profiles, saved titles, watch progress, history and manga shelf come with you. Read manga in the page from MangaDex, MangaPill and hundreds more web sources.</p>
          <p class="nv-panel-note">Install it to your home screen or desktop and it opens like an app, with a basic copy kept for offline use. On iPhone and iPad, use Share → Add to Home Screen.</p>
        </div>
        <div class="nv-panel-side">
          <div class="nv-client-marks" aria-label="Browser platforms">
            ${mark(sIcon('desktop'), 'Desktop browser')}
            ${mark(sIcon('phone'), 'Phone browser', true)}
          </div>
          <div class="nv-panel-actions">
            <button class="nv-btn nv-btn-primary" type="button" data-install-app hidden>${sIcon('download')}Install web app</button>
            <a class="nv-btn nv-btn-primary" href="${HOME}" data-link data-open-web>Open the web app</a>
            <a class="nv-btn nv-btn-ghost" href="${SETTINGS}" data-link>Sign in</a>
          </div>
        </div>
      </div>
    </section>

    <div class="nv-band">
      <div class="nv-wrap">
        <div class="nv-section-head" style="padding-top:clamp(3rem,1.5rem + 6vw,6rem)">
          <h2 class="nv-h2">What it is like to use.</h2>
          <p class="nv-body">One account, one library. SEKAI keeps the same faces, lists and place on your phone, your desktop and the web.</p>
        </div>

        <div class="nv-feature">
          <div class="nv-feature-copy">
            <p class="nv-spec">Profiles</p>
            <h3 class="nv-h3">Everyone gets their own profile.</h3>
            <p class="nv-body">Choose who is watching before you continue. Each profile has its own saved titles, watch progress, history and manga shelf. Up to four profiles share one account.</p>
            <ul class="nv-feature-list">
              <li>${sIcon('check')}<span>Same account on phone, desktop and web</span></li>
              <li>${sIcon('check')}<span>Separate library and history for each person</span></li>
              <li>${sIcon('check')}<span>Switch profiles in one tap</span></li>
            </ul>
          </div>
          <div class="nv-feature-art">
            <div class="nv-mock">
              <div class="nv-mock-head"><span class="nv-mock-title">Who's watching?</span><span class="nv-mock-sub">4 profiles</span></div>
              <div class="nv-profiles">
                <div class="nv-profile active">
                  <span class="nv-avatar" style="background:linear-gradient(140deg,#8E6CFF,#5B3FD6)">A</span>
                  <span>Alex</span>
                  <span class="tag">${sIcon('check')}Active</span>
                </div>
                <div class="nv-profile">
                  <span class="nv-avatar" style="background:linear-gradient(140deg,#FF8A65,#E05B77)">M</span>
                  <span>Mika</span>
                </div>
                <div class="nv-profile">
                  <span class="nv-avatar" style="background:linear-gradient(140deg,#2DB7A8,#1D7F8F)">S</span>
                  <span>Sam</span>
                </div>
                <div class="nv-profile">
                  <span class="nv-avatar add">+</span>
                  <span>Add profile</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="nv-feature nv-feature-flip">
          <div class="nv-feature-copy">
            <p class="nv-spec">Sync</p>
            <h3 class="nv-h3">One library, on whatever you picked up.</h3>
            <p class="nv-body">Sign in once and your saved titles, watch progress, history and manga shelf follow you. Start an episode on the web and finish it in the app.</p>
            <ul class="nv-feature-list">
              <li>${sIcon('check')}<span>Account sync on every client</span></li>
              <li>${sIcon('check')}<span>Your place saved on every device</span></li>
              <li>${sIcon('check')}<span>Manga shelf and last chapter stay in step</span></li>
            </ul>
          </div>
          <div class="nv-feature-art">
            <div class="nv-shot-card">
              <img src="/assets/screens/web-shelf.jpg" width="1280" height="280" alt="A row of anime posters in the SEKAI library shelf" loading="lazy">
            </div>
            <span class="nv-float-badge">${sIcon('check')}Synced to your account</span>
          </div>
        </div>

        <div class="nv-feature">
          <div class="nv-feature-copy">
            <p class="nv-spec">Catalogue</p>
            <h3 class="nv-h3">Anime, manga, movies and series. One place.</h3>
            <p class="nv-body">Trending anime, films, series and manga sit in the same search and library. Pick a source that is up and watch in the player. Drag any row sideways to see more, and everything stays in step with your account.</p>
            <ul class="nv-feature-list">
              <li>${sIcon('check')}<span>Anime catalogues from AniList</span></li>
              <li>${sIcon('check')}<span>Movies and TV from TMDB</span></li>
              <li>${sIcon('check')}<span>Manga from MangaFire and hundreds of web sources</span></li>
            </ul>
          </div>
          <div class="nv-feature-art">
            <div class="nv-window">
              <div class="nv-window-bar">
                <span class="nv-window-dot"></span><span class="nv-window-dot"></span><span class="nv-window-dot"></span>
                <span class="nv-window-url">sekai-v0ij29.freebuff.site/home</span>
              </div>
              <img src="/assets/screens/web-home.jpg" width="1280" height="800" alt="The SEKAI home screen in a browser window" loading="lazy">
            </div>
          </div>
        </div>

        <div class="nv-feature nv-feature-flip">
          <div class="nv-feature-copy">
            <p class="nv-spec">Manga</p>
            <h3 class="nv-h3">Manga that reads well in the browser.</h3>
            <p class="nv-body">Open a chapter from MangaDex, MangaPill or another enabled source in our own reader. Pick a strip, single pages or two pages, flip with the arrow keys, and come back to the page you stopped on. MangaFire titles open in MangaFire's own reader, with one button to switch to another source.</p>
            <ul class="nv-feature-list">
              <li>${sIcon('check')}<span>Strip, single-page and two-page layouts, right to left or left to right</span></li>
              <li>${sIcon('check')}<span>Remembers your page, then moves on to the next chapter</span></li>
              <li>${sIcon('check')}<span>Chapter finder for long series, and earlier chapters marked read in one tap</span></li>
            </ul>
          </div>
          <div class="nv-feature-art">
            <div class="nv-window">
              <div class="nv-window-bar">
                <span class="nv-window-dot"></span><span class="nv-window-dot"></span><span class="nv-window-dot"></span>
                <span class="nv-window-url">sekai-v0ij29.freebuff.site/manga</span>
              </div>
              <img src="/assets/screens/web-reader.jpg" width="1280" height="800" alt="The SEKAI manga reader in a browser window, showing a page with chapter controls" loading="lazy">
            </div>
          </div>
        </div>
      </div>
    </div>

    <section class="nv-wrap nv-section-tight" aria-labelledby="nv-plug-title">
      <div class="nv-section-head">
        <h2 id="nv-plug-title" class="nv-h2">It plugs into what you already use.</h2>
        <p class="nv-body">SEKAI brings the catalogues you know into one place, and keeps them in step with your account.</p>
      </div>
      <div class="nv-service-group">
        <p class="nv-spec" style="text-align:center;margin-bottom:1rem">Catalogues</p>
        ${serviceRow(SERVICES)}
      </div>
      <div class="nv-service-group">
        <p class="nv-spec" style="text-align:center;margin-bottom:1rem">Account and releases</p>
        ${serviceRow(SERVICES_BUILT, ' nv-services--media')}
      </div>
      <p class="nv-plug-note">SEKAI is not affiliated with these services.</p>
    </section>

    <section class="nv-wrap nv-section-tight" aria-labelledby="nv-open-title">
      <div class="nv-oss">
        <div class="nv-oss-copy">
          <h2 id="nv-open-title" class="nv-h2">Made in the open.</h2>
          <p class="nv-body">The source for the phone app, the desktop app and this website lives on GitHub. Every release is published there too, along with the manifest the apps use to update themselves.</p>
          <div class="nv-oss-actions">
            <a class="nv-btn nv-btn-primary" href="${GITHUB}" target="_blank" rel="noopener noreferrer">${fIcon('github')}Open on GitHub</a>
            <a class="nv-btn nv-btn-ghost" href="${RELEASES}" target="_blank" rel="noopener noreferrer">See every release</a>
          </div>
        </div>
        <div class="nv-oss-side">
          <div class="nv-stat-row">
            <div class="nv-stat"><strong>3</strong><span>clients: phone, desktop, web</span></div>
            <div class="nv-stat"><strong>4</strong><span>profiles per account</span></div>
            <div class="nv-stat"><strong>1</strong><span>library on every screen</span></div>
          </div>
          <div class="nv-releases">
            <div class="nv-releases-head">
              <span class="nv-spec">Latest releases</span>
              <a href="${RELEASES}" target="_blank" rel="noopener noreferrer">All releases</a>
            </div>
            <div class="nv-release-list" id="nv-release-list">
              ${fallbackReleases()}
            </div>
          </div>
        </div>
      </div>
    </section>

    <div class="nv-band nv-band-close">
      <div class="nv-wrap nv-close">
        <h2 class="nv-h2">Put it on the screen you are sitting in front of.</h2>
        <p>Install takes a minute. Sign in once and every other screen you add comes back to the same library.</p>
        <div class="nv-close-actions">
          <a class="nv-btn nv-btn-primary" href="#get">${sIcon('download')}Get SEKAI</a>
          <a class="nv-btn nv-btn-ghost" href="${HOME}" data-link>Open the web app</a>
        </div>
      </div>
    </div>

    <footer class="nv-wrap nv-legal">
      <div>
        <div class="nv-legal-title">What SEKAI is not.</div>
        <div class="nv-footer-links">
          <a href="${HOME}" data-link>Web app</a>
          <a href="${SETTINGS}" data-link>Account</a>
          <a href="${GITHUB}" target="_blank" rel="noopener noreferrer">GitHub</a>
          <a href="#top">Back to top</a>
        </div>
        <p class="nv-copyright">SEKAI — phone, desktop and web.</p>
      </div>
      <div class="nv-legal-copy">
        <p>SEKAI is a client for public catalogues and services. It plays media from sources you choose and does not host or store any media.</p>
        <p>SEKAI is not affiliated with AniList, TMDB, MangaFire, MyAnimeList or any other catalogue, source or content provider. Artwork, ratings and metadata come from those services.</p>
      </div>
    </footer>
  </div>`;

  /* -------------------------------------------------------------- device tabs */

  const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
  const selectTab = (id) => {
    tabs.forEach((tab) => {
      const on = tab.id === id;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab.id));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      next.focus();
      selectTab(next.id);
    });
  });

  /* --------------------------------------------------------------- mobile menu */

  const menuBtn = root.querySelector('[data-menu-toggle]');
  const menu = root.querySelector('#nv-mobile-menu');
  const setMenu = (open) => {
    if (!menu || !menuBtn) return;
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menuBtn.innerHTML = open ? sIcon('close') : sIcon('menu');
  };
  menuBtn?.addEventListener('click', () => setMenu(!menu || menu.hidden));
  menu?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
  const onKey = (e) => { if (e.key === 'Escape' && menu && !menu.hidden) setMenu(false); };
  document.addEventListener('keydown', onKey);
  if (ctx) ctx.onCleanup(() => document.removeEventListener('keydown', onKey));

  /* -------------------------------------------------------------- install app */

  const syncInstall = () => {
    const btn = root.querySelector('[data-install-app]');
    const open = root.querySelector('[data-open-web]');
    const can = !!installPrompt;
    if (btn) btn.hidden = !can;
    if (open) {
      open.classList.toggle('nv-btn-primary', !can);
      open.classList.toggle('nv-btn-ghost', can);
    }
  };
  root.querySelector('[data-install-app]')?.addEventListener('click', async () => {
    if (!installPrompt) return;
    const prompt = installPrompt;
    const btn = root.querySelector('[data-install-app]');
    if (btn) btn.disabled = true;
    try {
      prompt.prompt();
      await prompt.userChoice;
    } catch (e) { /* the browser refused: nothing more to do */ }
    installPrompt = null;
    if (btn) btn.disabled = false;
    syncInstall();
  });
  window.addEventListener('sekai:install-ready', syncInstall);
  syncInstall();
  if (ctx) ctx.onCleanup(() => window.removeEventListener('sekai:install-ready', syncInstall));

  /* ------------------------------------------------------------- latest releases */

  let alive = true;
  if (ctx) ctx.onCleanup(() => { alive = false; });
  const list = root.querySelector('#nv-release-list');
  if (list) {
    fetch('https://api.github.com/repos/Comitz134/hanime-app/releases?per_page=30', {
      headers: { Accept: 'application/vnd.github+json' },
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
      .then((items) => {
        if (!alive || !Array.isArray(items)) return;
        if (ctx && !ctx.isCurrent()) return;
        const html = releaseRows(items);
        if (html) list.innerHTML = html;
        const desktop = items.find((r) => r && !r.draft && String(r.tag_name || '').startsWith('desktop-v'));
        if (desktop && desktop.html_url) {
          root.querySelectorAll('[data-desktop-release]').forEach((a) => { a.href = desktop.html_url; });
        }
      })
      .catch(() => { /* keep the static fallback rows */ });
  }

  /* ------------------------------------------------------------------ deep link */

  if (window.location.hash) {
    requestAnimationFrame(() => {
      try {
        const target = root.querySelector(window.location.hash);
        if (target) target.scrollIntoView({ block: 'start' });
      } catch (e) { /* bad hash: stay at the top */ }
    });
  }
}
