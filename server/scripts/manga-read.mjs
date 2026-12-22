// manga-read.mjs — run the website's manga source code in Node, for the canary.
//
// The website reads chapter pages in the browser: site/public/js/manga-sources.js
// loads a Keiyoushi (Tsuyoushi) extension in the page, and every request the
// extension makes goes through the website Worker (/api/manga/file for the
// repository index and bundles, /api/manga/proxy for source pages, cookies
// kept per source). The canary runs the same file in Node with
// `location.origin` set to the live site, so the questions "does a title page
// load, does a chapter page list its pages, and does the first page come back
// as an image" are answered by the very code a browser runs, against the live
// Worker. The two files are copied to a temp directory, with a package.json
// that makes them ES modules, and imported from there.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE_JS = path.resolve(HERE, '..', '..', 'site', 'public', 'js');

/** The live website whose Worker routes the source code calls (SEKAI_SITE_ORIGIN overrides). */
export const SITE_ORIGIN = process.env.SEKAI_SITE_ORIGIN || 'https://sekai-v0ij29.freebuff.site';

/**
 * Import site/public/js/manga-sources.js in Node. Returns `{ mod, close }`;
 * `close()` removes the temp copy. No DOM is needed: the module reads
 * `location.origin` and its storage calls fall back when localStorage is absent.
 */
export async function openSiteMangaSources(siteOrigin = SITE_ORIGIN) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sekai-manga-canary-'));
  const close = () => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp dir */ }
  };
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
    for (const name of ['manga-sources.js', 'cheerio.js']) {
      fs.copyFileSync(path.join(SITE_JS, name), path.join(dir, name));
    }
    // The module builds its Worker URLs from `location.origin` at call time.
    globalThis.location = { origin: siteOrigin };
    if (!globalThis.window || typeof globalThis.window.dispatchEvent !== 'function') {
      globalThis.window = { dispatchEvent() {} };
    }
    const mod = await import(pathToFileURL(path.join(dir, 'manga-sources.js')).href);
    return { mod, close };
  } catch (e) {
    close();
    throw e;
  }
}

/** The image format from the first bytes of a page, or '' when they are not an image. */
export function sniffImage(bytes) {
  const b = bytes || new Uint8Array(0);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (
    b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) return 'image/webp';
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return '';
}
