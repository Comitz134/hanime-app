import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  cleanParams,
  encodeParams,
  getUri,
  absoluteUrl,
  shapeCard,
  shapeList,
  shapeChapters,
  hasMore,
  pageUrls,
  proxiedPages,
  MangaStore,
} from '../src/manga.mjs';

const V2_ITEM = {
  id: 'ro8ro',
  title: 'All-Class Awakening: God Slayer',
  type: 'Manhwa',
  year: 2024,
  status: 'Releasing',
  synopsis_html: '<p>One <b>hero</b> rises.</p>',
  rating: { average: 7.7, count: 10 },
  poster: { small: 'https://s.mfcdn.nl/s.jpg', medium: 'https://s.mfcdn.nl/m.jpg', large: 'https://s.mfcdn.nl/l.jpg' },
  mal_id: 55555,
  latest_chapter: 219,
  genres: [{ id: 1, name: 'Action' }],
  themes: [{ id: 2, name: 'Isekai' }],
  demographics: ['Shounen'],
};

test('cleanParams drops empty values and keeps nested filters', () => {
  assert.deepEqual(
    cleanParams({ page: 1, keyword: '', limit: 24, types: [], order: { chapter_updated_at: 'desc' }, empty: {} }),
    { page: 1, limit: 24, order: { chapter_updated_at: 'desc' } },
  );
});

test('encodeParams matches axios: arrays as key[], objects as key[sub]', () => {
  assert.equal(
    encodeParams({ page: 1, types: ['manhwa'], order: { chapter_updated_at: 'desc' }, keyword: 'solo level' }),
    'page=1&types%5B%5D=manhwa&order%5Bchapter_updated_at%5D=desc&keyword=solo%20level',
  );
  assert.equal(getUri({ baseURL: '/api/v2', url: '/titles', params: { page: 2 } }), '/api/v2/titles?page=2');
});

test('absoluteUrl turns the signer URL into a mangafire.to address', () => {
  assert.equal(absoluteUrl('/api/v2/titles/top?vrf=abc'), 'https://mangafire.to/api/v2/titles/top?vrf=abc');
  assert.equal(
    absoluteUrl('https://mangafire.to/api/v2/titles?page=1&vrf=x'),
    'https://mangafire.to/api/v2/titles?page=1&vrf=x',
  );
  assert.equal(absoluteUrl(''), '');
});

test('shapeCard maps a v2 title into a card with tags, rating and poster', () => {
  assert.deepEqual(shapeCard(V2_ITEM), {
    id: 'ro8ro',
    title: 'All-Class Awakening: God Slayer',
    poster: 'https://s.mfcdn.nl/m.jpg',
    type: 'Manhwa',
    year: '2024',
    status: 'Releasing',
    description: 'One hero rises.',
    rating: '7.7',
    malId: '55555',
    latestChapter: '219',
    genres: ['Action', 'Isekai', 'Shounen'],
  });
});

test('shapeCard reads rated_avg and a plain string poster, and drops items without an id', () => {
  const card = shapeCard({ id: 'x1', title: 'X', poster: 'https://s.mfcdn.nl/p.jpg', rated_avg: 8.1, description: 'Plain' });
  assert.equal(card.rating, '8.1');
  assert.equal(card.poster, 'https://s.mfcdn.nl/p.jpg');
  assert.equal(card.description, 'Plain');
  assert.deepEqual(shapeList([V2_ITEM, { title: 'no id' }, null]), [shapeCard(V2_ITEM)]);
});

test('shapeChapters maps created_at to a date and keeps the epoch seconds', () => {
  const chapters = shapeChapters([
    { id: 'c2', number: 12.5, name: 'Bonus', created_at: 1735689600 },
    { id: 'c1', number: '11', name: 'Eleven', updated_at: '1735603200' },
    { id: '', number: 1 },
  ]);
  assert.deepEqual(chapters, [
    { id: 'c2', number: '12.5', name: 'Bonus', at: '2025-01-01', created: 1735689600 },
    { id: 'c1', number: '11', name: 'Eleven', at: '2024-12-31', created: 1735603200 },
  ]);
  assert.deepEqual(shapeChapters(null), []);
});

test('hasMore reads v2 has_more, then hasMore, then lastPage', () => {
  assert.equal(hasMore({ has_more: true }, 1), true);
  assert.equal(hasMore({ has_more: false }, 1), false);
  assert.equal(hasMore({ hasMore: true }, 1), true);
  assert.equal(hasMore({ lastPage: 3 }, 1), true);
  assert.equal(hasMore({ lastPage: 3 }, 3), false);
  assert.equal(hasMore(undefined, 1), false);
});

test('pageUrls reads data.pages.items and proxiedPages points at the image proxy', () => {
  const urls = pageUrls({
    data: { pages: { items: [{ url: 'https://pw6.mfcdn2.xyz/a.jpg' }, { url: '' }, { url: 'https://pw6.mfcdn2.xyz/b.jpg' }] } },
  });
  assert.deepEqual(urls, ['https://pw6.mfcdn2.xyz/a.jpg', 'https://pw6.mfcdn2.xyz/b.jpg']);
  assert.deepEqual(pageUrls({ data: { pages: [{ url: 'https://pw6.mfcdn2.xyz/c.jpg' }] } }), ['https://pw6.mfcdn2.xyz/c.jpg']);
  assert.deepEqual(proxiedPages(urls, 'http://127.0.0.1:8787'), [
    { u: 'http://127.0.0.1:8787/api/manga/page?u=https%3A%2F%2Fpw6.mfcdn2.xyz%2Fa.jpg' },
    { u: 'http://127.0.0.1:8787/api/manga/page?u=https%3A%2F%2Fpw6.mfcdn2.xyz%2Fb.jpg' },
  ]);
});

test('MangaStore keeps the shelf, positions, lengths and read marks on disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manga-store-test-'));
  const file = path.join(dir, 'manga.json');
  try {
    const store = new MangaStore(file);
    store.addToLibrary({ id: 'a', title: 'Alpha', poster: 'https://s.mfcdn.nl/a.jpg', at: 1000 });
    store.addToLibrary({ id: 'b', title: 'Beta', poster: 'https://s.mfcdn.nl/b.jpg', at: 2000 });
    store.removeFromLibrary('b');
    assert.deepEqual(store.shelf().map((r) => r.id), ['a']);

    // A title added with its length already known keeps the count on its row.
    store.addToLibrary({ id: 'c', title: 'Gamma', chapters: 45 });
    assert.equal(store.shelf().find((r) => r.id === 'c').chapters, 45);
    store.removeFromLibrary('c');

    store.savePosition({ id: 'a', chapter: 'c5', number: '5', page: 3, pages: 20, at: 3000 });
    store.savePosition({ id: 'b', title: 'Beta', chapter: 'c1', number: '1', at: 4000 });
    assert.deepEqual(store.positions().map((r) => [r.id, r.number, r.page]), [['b', '1', 0], ['a', '5', 3]]);

    store.setSize('a', 120);
    store.setSize('missing', 50);
    store.markRead('a', ['1', '2']);
    store.markRead('a', ['2', '3']);

    const reread = new MangaStore(file);
    assert.deepEqual(reread.shelf(), [{
      id: 'a', title: 'Alpha', poster: 'https://s.mfcdn.nl/a.jpg',
      chapter: 'c5', number: '5', page: 3, pages: 20, at: 1000, chapters: 120, read: 3000,
    }]);
    assert.deepEqual(reread.readMarks('a'), ['1', '2', '3']);

    // A seed only fills an empty record; a title with marks keeps them.
    assert.deepEqual(reread.markRead('a', ['9'], { onlyIfEmpty: true }), ['1', '2', '3']);
    assert.deepEqual(reread.markRead('new', ['1'], { onlyIfEmpty: true }), ['1']);

    // A quiet sync moves the chapter without claiming it was just read.
    reread.savePosition({ id: 'a', chapter: 'c6', number: '6', quiet: true });
    assert.equal(reread.positions().find((r) => r.id === 'a').number, '6');
    assert.equal(reread.shelf().find((r) => r.id === 'a').read, 3000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
