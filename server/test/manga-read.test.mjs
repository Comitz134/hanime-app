import test from 'node:test';
import assert from 'node:assert/strict';

import { openSiteMangaSources, sniffImage } from '../scripts/manga-read.mjs';

test('sniffImage names the image format from the first bytes', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  const avif = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
  const html = new TextEncoder().encode('<!doctype html><html>Just a moment...</html>');
  assert.equal(sniffImage(jpeg), 'image/jpeg');
  assert.equal(sniffImage(png), 'image/png');
  assert.equal(sniffImage(webp), 'image/webp');
  assert.equal(sniffImage(gif), 'image/gif');
  assert.equal(sniffImage(avif), 'image/avif');
  assert.equal(sniffImage(html), '', 'an HTML challenge page is not an image');
  assert.equal(sniffImage(new Uint8Array(0)), '');
  assert.equal(sniffImage(undefined), '');
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8])), '', 'too short for a JPEG header');
});

test('openSiteMangaSources imports the website module and points its Worker calls at the given site', async () => {
  const site = 'https://site.test';
  const { mod, close } = await openSiteMangaSources(site);
  try {
    for (const name of ['extPopular', 'extMangaTitle', 'extPages', 'extPageImage', 'sourceById']) {
      assert.equal(typeof mod[name], 'function', `${name} is not exported`);
    }
    assert.equal(mod.MANGAFIRE_SOURCE_ID, 'mangafire');
    assert.deepEqual(mod.parseExtMangaId(mod.encodeExtMangaId('kei:all.mangadex:en', 'https://x.test/m/1')), {
      sourceId: 'kei:all.mangadex:en',
      mangaUrl: 'https://x.test/m/1',
    });
    assert.equal(mod.proxiedMangaImage('https://img.test/a.jpg', 'https://src.test/'), `${site}/api/manga/img?u=https%3A%2F%2Fimg.test%2Fa.jpg&ref=https%3A%2F%2Fsrc.test%2F`);
  } finally {
    close();
  }
});
