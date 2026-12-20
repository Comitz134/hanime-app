// home.js — the Home screen: hero carousel, Continue Watching, and shelves of
// trending anime, films, series and manga. Cards and shelves match the desktop
// app's shapes; all catalogue data comes from api.js.

import * as api from './api.js';
import {
  esc, shelf, shelfNote, shelfSkeleton, animeCard, movieCard, mangaCard, landscapeCard,
} from './ui.js';
import { continueItems, mangaProgressItems } from './store.js';
import { defaultSource, extPopular } from './manga-sources.js';

export function formatLabel(format) {
  const map = {
    TV: 'TV', TV_SHORT: 'TV Short', MOVIE: 'Movie', SPECIAL: 'Special',
    OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music',
  };
  return map[format] || (format ? String(format) : '');
}

/** Where a Continue Watching card goes, with the episode it left off on. */
export function continueCardData(p) {
  let href = '/home';
  if (p.kind === 'anime') href = `/anime/${Number(p.id)}?ep=${Number(p.ep) || 1}&play=1`;
  else if (p.kind === 'tv') href = `/movies/tv/${encodeURIComponent(p.slug || p.id)}?season=${Number(p.season) || 1}&ep=${Number(p.ep) || 1}&play=1`;
  else if (p.kind === 'movie') href = `/movies/movie/${encodeURIComponent(p.slug || p.id)}?play=1`;
  else if (p.kind === 'manga') href = `/manga/${encodeURIComponent(p.id)}${p.chapterId ? `?read=${encodeURIComponent(p.chapterId)}` : ''}`;
  return {
    href,
    title: p.title || 'Untitled',
    cover: p.backdrop || p.cover || '',
    sub: p.sub || '',
    ratio: p.kind === 'movie' ? 0 : (p.ratio || 0),
  };
}

export function continueShelfHtml(items) {
  if (!items.length) return '';
  return shelf('Continue Watching', items.slice(0, 12).map((p) => landscapeCard(continueCardData(p))));
}

export function continueReadingHtml(items) {
  if (!items.length) return '';
  return shelf('Continue Reading', items.slice(0, 12).map((p) => landscapeCard(continueCardData(p))));
}

const HERO_MS = 7000;

function heroHtml(a) {
  const meta = [
    a.year ? `<span>${esc(a.year)}</span>` : '',
    a.format ? `<span>${esc(formatLabel(a.format))}</span>` : '',
    a.eps ? `<span>${Number(a.eps)} eps</span>` : '',
    a.score ? `<span class="score">★ ${(a.score / 10).toFixed(1)}</span>` : '',
  ].filter(Boolean).join('<span class="dot"></span>');
  const genres = (a.genres || []).slice(0, 3).join(' • ');
  return `<article class="hero-slide">
    <img class="hero-bg" src="${esc(a.banner)}" alt="" fetchpriority="high" referrerpolicy="no-referrer" onerror="this.style.opacity='0'">
    <div class="hero-fade hero-fade-top"></div>
    <div class="hero-fade hero-fade-left"></div>
    <div class="hero-fade hero-fade-bottom"></div>
    <div class="hero-content">
      <h1 class="hero-title">${esc(a.title)}</h1>
      ${meta ? `<div class="hero-meta">${meta}</div>` : ''}
      ${genres ? `<div class="hero-genres">${esc(genres)}</div>` : ''}
      ${a.description ? `<p class="hero-desc">${esc(a.description)}</p>` : ''}
      <a class="hero-btn" href="/anime/${Number(a.id)}" data-link>View details</a>
    </div>
  </article>`;
}

function configureHero(hero, items, ctx) {
  if (!items.length) {
    hero.hidden = true;
    return;
  }
  hero.innerHTML = `${items.map(heroHtml).join('')}
    <div class="hero-dots" role="tablist" aria-label="Featured titles">
      ${items.map((a, i) => `<button class="hero-dot${i === 0 ? ' active' : ''}" type="button" role="tab" data-hero-dot="${i}" aria-label="Show ${esc(a.title)}"></button>`).join('')}
    </div>`;
  const slides = Array.from(hero.querySelectorAll('.hero-slide'));
  const dots = Array.from(hero.querySelectorAll('.hero-dot'));
  let index = 0;
  let timer = null;
  slides[0].classList.add('active');

  const show = (next) => {
    index = ((next % slides.length) + slides.length) % slides.length;
    slides.forEach((s, i) => s.classList.toggle('active', i === index));
    dots.forEach((d, i) => d.classList.toggle('active', i === index));
  };
  const stop = () => {
    if (timer) { clearInterval(timer); timer = null; }
  };
  const start = () => {
    if (slides.length < 2) return;
    stop();
    timer = setInterval(() => show(index + 1), HERO_MS);
  };
  const restart = () => { stop(); start(); };

  dots.forEach((dot, i) => {
    dot.addEventListener('click', () => { show(i); restart(); });
  });
  hero.addEventListener('mouseenter', stop);
  hero.addEventListener('mouseleave', restart);
  hero.addEventListener('focusin', stop);
  hero.addEventListener('focusout', restart);
  start();
  if (ctx) ctx.onCleanup(stop);
}

export function renderHome(root, ctx) {
  let alive = true;
  const current = () => alive && (!ctx || ctx.isCurrent());

  const shelves = [
    {
      id: 'trending',
      title: 'Trending Anime',
      more: '/search?type=anime&catalog=trending',
      load: () => api.animeCatalog({ sort: 'TRENDING_DESC', perPage: 24 }).then((d) => d.items.map(animeCard)),
    },
    {
      id: 'popular',
      title: 'Popular Anime',
      more: '/search?type=anime&catalog=popular',
      load: () => api.animeCatalog({ sort: 'POPULARITY_DESC', perPage: 24 }).then((d) => d.items.map(animeCard)),
    },
    {
      id: 'top',
      title: 'Top Rated Anime',
      more: '/search?type=anime&catalog=top',
      load: () => api.animeCatalog({ sort: 'SCORE_DESC', perPage: 24 }).then((d) => d.items.map(animeCard)),
    },
    {
      id: 'movies',
      title: 'Movies',
      more: '/search?type=movie',
      load: () => api.moviesSearch({ type: 'movie' }).then((d) => d.items.map(movieCard)),
    },
    {
      id: 'tv',
      title: 'TV Series',
      more: '/search?type=tv',
      load: () => api.moviesSearch({ type: 'tv' }).then((d) => d.items.map(movieCard)),
    },
    {
      id: 'manga',
      title: 'Manga',
      more: '/search?type=manga',
      load: async () => {
        const entry = await defaultSource();
        if (entry) {
          const d = await extPopular(entry, 1);
          return { title: `Manga · ${entry.name}`, cards: d.items.map(mangaCard) };
        }
        const d = await api.mangaTrending(20);
        return d.items.map(mangaCard);
      },
    },
  ];

  root.innerHTML = `
    <section class="hero" id="hero" aria-label="Featured"><div class="hero-skeleton"></div></section>
    <div id="home-continue"></div>
    <div id="home-reading"></div>
    <div id="home-shelves">${shelves.map((s) => `<div data-shelf="${s.id}">${shelfSkeleton(s.title)}</div>`).join('')}</div>`;

  const paintContinue = () => {
    const slot = root.querySelector('#home-continue');
    if (slot) slot.innerHTML = continueShelfHtml(continueItems());
    const reading = root.querySelector('#home-reading');
    if (reading) reading.innerHTML = continueReadingHtml(mangaProgressItems());
  };
  paintContinue();
  const onLib = () => { if (current()) paintContinue(); };
  window.addEventListener('sekai:lib', onLib);
  if (ctx) ctx.onCleanup(() => { alive = false; window.removeEventListener('sekai:lib', onLib); });

  const hero = root.querySelector('#hero');
  api.animeHero()
    .then((items) => { if (current() && hero && hero.isConnected) configureHero(hero, items, ctx); })
    .catch(() => {
      if (!current() || !hero || !hero.isConnected) return;
      hero.hidden = true;
    });

  for (const s of shelves) {
    Promise.resolve(s.load())
      .then((out) => {
        if (!current()) return;
        const cards = Array.isArray(out) ? out : (out && out.cards) || [];
        const title = (!Array.isArray(out) && out && out.title) || s.title;
        const slot = root.querySelector(`[data-shelf="${s.id}"]`);
        if (!slot || !slot.isConnected) return;
        slot.innerHTML = cards.length ? shelf(title, cards, s.more) : shelfNote(title, 'Nothing here right now.');
      })
      .catch((e) => {
        if (!current()) return;
        const slot = root.querySelector(`[data-shelf="${s.id}"]`);
        if (slot && slot.isConnected) slot.innerHTML = shelfNote(s.title, `Could not load this shelf (${(e && e.message) || 'network error'}).`);
      });
  }

}
