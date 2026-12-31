import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseHome,
  parseTrailingExport,
  buildVendored,
  checkSigner,
  checkSignerBuild,
  parseManifest,
  repair,
  TARGETS,
} from '../scripts/mangafire-signer.mjs';

// The website's browser-side updater is an ES module with no package.json
// beside it, so it is loaded as module text — the same text a browser gets.
const SITE_UPDATER_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'site',
  'public',
  'js',
  'mangafire-signer-update.js',
);
const siteUpdater = await import(
  'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(SITE_UPDATER_FILE, 'utf8')).toString('base64')
);

const HOME_HTML = `<html><head>
<script>window.__build = "dc817a63021a0976bdd4fc81ad7d45ac";</script>
<link rel="modulepreload" as="script" href="https://s.mfcdn.nl/build/mf24/assets/polyfill-mxtslxy4BAQMlr0d.js" />
</head></html>`;

const RUNTIME_FIXTURE = 'var s=1,l=2,o=3;export{s as n,l as r,o as t};';

const POLYFILL_FIXTURE =
  'import{n as e}from"./rolldown-runtime-mxtslxy4DilRcmsr.js";' +
  'const marker=e;' +
  'function Mt(){const e=0;try{e=1}catch(e){return e}return TypeError(`Assignment to constant variable.`)}' +
  'function signA(cfg,getUri){return {url:getUri(cfg)+"&vrf=ok"}}' +
  'function readR(){return {data:{data:[{title:"Fixture Manga"}]}}}' +
  'export{signA as a,readR as r,marker as n};';

function mockFetch({ status = 200, body = new Uint8Array([1, 2, 3]), headers = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(status === 200 ? body : JSON.stringify({ message: 'This page is out of date. Reload it.', code: 'key_retired' }), {
      status,
      headers: status === 200
        ? { 'content-type': 'application/octet-stream', 'x-enc': '1', 'x-build': 'newbuild', ...headers }
        : { 'content-type': 'application/json', ...headers },
    });
  };
  return { fetchImpl, calls };
}

test('parseHome reads the build hash and the signer chunk URL', () => {
  assert.deepEqual(parseHome(HOME_HTML), {
    build: 'dc817a63021a0976bdd4fc81ad7d45ac',
    polyfillUrl: 'https://s.mfcdn.nl/build/mf24/assets/polyfill-mxtslxy4BAQMlr0d.js',
  });
  assert.equal(
    parseHome('<link href="/build/mf24/assets/polyfill-abc123.js">').polyfillUrl,
    'https://mangafire.to/build/mf24/assets/polyfill-abc123.js',
  );
  assert.throws(() => parseHome('<html>nothing</html>'), /no polyfill/);
});

test('buildVendored patches the newer function-name probe shape too', () => {
  const newer =
    POLYFILL_FIXTURE.replace(
      'function Mt(){const e=0;try{e=1}catch(e){return e}return TypeError(`Assignment to constant variable.`)}',
      'function Mt(){try{(function e(){return e=1,e})()}catch(e){return e}return TypeError(`Assignment to constant variable.`)}',
    );
  const built = buildVendored(RUNTIME_FIXTURE, newer);
  assert.ok(built.text.includes('Mt(){return new TypeError(`Assignment to constant variable.`)}'));
  assert.ok(!built.text.includes('(function e(){return e=1,e})()'));
});

test('buildVendored inlines both chunks, patches the probe and exports the signer', () => {
  const built = buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE);
  const text = built.text;
  assert.ok(!/^\s*import\s/m.test(text), 'an import survived inlining');
  assert.ok(!/^\s*export\s*\{/m.test(text), 'a named export survived the conversion');
  assert.match(text, /const __rt = \(\(\) => \{\nvar s=1,l=2,o=3;return \{ n: s \};/);
  assert.match(text, /const e = __rt\.n;/);
  assert.ok(text.includes('Mt(){return new TypeError(`Assignment to constant variable.`)}'), 'probe was not patched');
  assert.ok(text.includes('return { a: signA, r: readR, n: marker };'), 'export map was not converted');
  assert.ok(text.endsWith('export default mfMod;\n'));
  assert.equal(built.runtimeImport, './rolldown-runtime-mxtslxy4DilRcmsr.js');
  assert.deepEqual(built.exports, ['a', 'r', 'n']);
  assert.ok(!text.includes('site-build:'), 'a bundle without a build hash carries no marker');
  assert.ok(!text.includes('signer-chunk:'), 'a bundle without a chunk carries no chunk marker');
  assert.ok(buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'abc123').text.includes('// site-build: abc123\n'));
  const marked = buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'abc123', 'polyfill-abc.js').text;
  assert.ok(marked.includes('// site-build: abc123\n// signer-chunk: polyfill-abc.js\n'));
});

test('buildVendored refuses a chunk whose export shape changed', () => {
  const noSigner = POLYFILL_FIXTURE.replace('export{signA as a,readR as r,marker as n};', 'export{marker as n};');
  assert.throws(() => buildVendored(RUNTIME_FIXTURE, noSigner), /no longer exports `a`/);
  const noProbe = POLYFILL_FIXTURE.replace(/const e=0;try\{e=1\}/, 'const e=0;');
  assert.throws(() => buildVendored(RUNTIME_FIXTURE, noProbe), /anti-tamper probe/);
  assert.deepEqual(parseTrailingExport('x;export{A as one,B};'), [
    { local: 'A', exported: 'one' },
    { local: 'B', exported: 'B' },
  ]);
});

test('checkSigner loads a module, signs a request, decodes the answer, and reports 403', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-signer-test-'));
  try {
    const built = buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE);
    const file = path.join(dir, 'signer.mjs');
    fs.writeFileSync(file, built.text);

    const ok = mockFetch();
    const good = await checkSigner(file, { fetchImpl: ok.fetchImpl });
    assert.deepEqual(good, { ok: true, status: 200, build: 'newbuild', count: 1, first: 'Fixture Manga' });
    assert.match(ok.calls[0].url, /^https:\/\/mangafire\.to\/api\/v2\/titles\/top\?page=1&limit=1&vrf=ok$/);

    const bad = mockFetch({ status: 403 });
    const refused = await checkSigner(file, { fetchImpl: bad.fetchImpl });
    assert.equal(refused.ok, false);
    assert.equal(refused.status, 403);
    assert.match(refused.reason, /key_retired/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repair re-vendors from mocked chunks and writes both copies', async () => {  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-repair-test-'));
  try {
    const logs = [];
    const fetchImpl = async (url) => {
      if (url === 'https://mangafire.to/') return new Response(HOME_HTML, { status: 200 });
      if (url.endsWith('/polyfill-mxtslxy4BAQMlr0d.js')) return new Response(POLYFILL_FIXTURE, { status: 200 });
      if (url.endsWith('/rolldown-runtime-mxtslxy4DilRcmsr.js')) return new Response(RUNTIME_FIXTURE, { status: 200 });
      if (url.includes('/api/v2/titles/top')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream', 'x-enc': '1', 'x-build': 'newbuild' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const result = await repair({ repo, fetchImpl, log: (m) => logs.push(m) });
    assert.equal(result.ok, true);
    assert.equal(result.first, 'Fixture Manga');
    assert.equal(result.siteBuild, 'dc817a63021a0976bdd4fc81ad7d45ac');

    const written = TARGETS.map((rel) => fs.readFileSync(path.join(repo, rel), 'utf8'));
    assert.equal(new Set(written).size, 1, 'the two copies differ');
    assert.ok(written[0].includes('export default mfMod;'));
    assert.ok(written[0].includes('// site-build: dc817a63021a0976bdd4fc81ad7d45ac\n'));
    assert.ok(written[0].includes('// signer-chunk: polyfill-mxtslxy4BAQMlr0d.js\n'));
    assert.ok(logs.some((line) => line.includes('candidate OK')));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

const MANIFEST_FIXTURE = {
  '_polyfill-mxwmvn0mCoA6Udqi.js': {
    file: 'assets/polyfill-mxwmvn0mCoA6Udqi.js',
    name: 'polyfill',
    imports: ['_rolldown-runtime-mxwmvn0mDilRcmsr.js'],
  },
  '_rolldown-runtime-mxwmvn0mDilRcmsr.js': {
    file: 'assets/rolldown-runtime-mxwmvn0mDilRcmsr.js',
    name: 'rolldown-runtime',
  },
  'ts/main.tsx': { file: 'assets/main-abc.js', name: 'main', isEntry: true },
};

test('the site updater builds the same module as the script and the module loads', async () => {
  const built = siteUpdater.buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'polyfill-abc123.js', 'polyfill-abc123.js');
  const fromScript = buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'polyfill-abc123.js', 'polyfill-abc123.js');
  const codeOf = (text) => text.slice(text.indexOf('const mfMod = '));
  assert.equal(codeOf(built.text), codeOf(fromScript.text), 'the browser transform drifted from the script');
  assert.ok(built.text.includes('// site-build: polyfill-abc123.js\n'));
  assert.ok(built.text.includes('// signer-chunk: polyfill-abc123.js\n'));
  assert.ok(!/^\s*import\s/m.test(built.text), 'an import survived inlining');
  assert.deepEqual(built.exports, ['a', 'r', 'n']);

  const mod = await import('data:text/javascript;base64,' + Buffer.from(built.text).toString('base64'));
  assert.equal(typeof mod.default.a, 'function');
  assert.equal(typeof mod.default.r, 'function');
  assert.deepEqual(mod.default.r({}), { data: { data: [{ title: 'Fixture Manga' }] } });

  const noProbe = POLYFILL_FIXTURE.replace(/const e=0;try\{e=1\}/, 'const e=0;');
  assert.throws(() => siteUpdater.buildVendored(RUNTIME_FIXTURE, noProbe), /anti-tamper probe/);
});

test('findPolyfill reads the signer chunk from the build manifest', () => {
  assert.deepEqual(siteUpdater.findPolyfill(MANIFEST_FIXTURE), {
    chunk: 'polyfill-mxwmvn0mCoA6Udqi.js',
    url: 'https://s.mfcdn.nl/build/mf24/assets/polyfill-mxwmvn0mCoA6Udqi.js',
  });
  // No `name` on the entry: the file name itself is enough.
  assert.equal(
    siteUpdater.findPolyfill({ 'x/polyfill-abc.js': { file: 'assets/polyfill-abc.js' } }).chunk,
    'polyfill-abc.js',
  );
  assert.throws(() => siteUpdater.findPolyfill({ main: { file: 'assets/main-1.js' } }), /no polyfill chunk/);
  assert.throws(
    () => siteUpdater.findPolyfill({ p: { name: 'polyfill', file: 'assets/sign.js' } }),
    /unexpected signer chunk/,
  );
  assert.throws(() => siteUpdater.findPolyfill(null), /no polyfill chunk/);
});

test('fetchManifestChunk and fetchChunks read the manifest and both chunks', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith(siteUpdater.MANIFEST_URL)) return new Response(JSON.stringify(MANIFEST_FIXTURE), { status: 200 });
    if (url.endsWith('/assets/polyfill-mxwmvn0mCoA6Udqi.js')) return new Response(POLYFILL_FIXTURE, { status: 200 });
    if (url.includes('/assets/rolldown-runtime-')) return new Response(RUNTIME_FIXTURE, { status: 200 });
    return new Response('not found', { status: 404 });
  };
  const m = await siteUpdater.fetchManifestChunk(fetchImpl);
  assert.equal(m.chunk, 'polyfill-mxwmvn0mCoA6Udqi.js');
  assert.match(calls[0].url, /^https:\/\/s\.mfcdn\.nl\/build\/mf24\/manifest\.json\?t=\d+$/);
  assert.equal(calls[0].init.cache, 'no-store');
  const chunks = await siteUpdater.fetchChunks(m.url, fetchImpl);
  assert.equal(chunks.polyfillSource, POLYFILL_FIXTURE);
  assert.equal(chunks.runtimeSource, RUNTIME_FIXTURE);
  assert.equal(
    chunks.runtimeUrl,
    'https://s.mfcdn.nl/build/mf24/assets/rolldown-runtime-mxtslxy4DilRcmsr.js',
  );
  await assert.rejects(
    siteUpdater.fetchChunks('https://s.mfcdn.nl/build/mf24/assets/polyfill-missing.js', fetchImpl),
    /HTTP 404/,
  );
});

test('isRetiredAnswer and the stored-signer helpers', () => {
  assert.equal(siteUpdater.isRetiredAnswer('{"message":"This page is out of date. Reload it.","code":"key_retired"}'), true);
  assert.equal(siteUpdater.isRetiredAnswer('{"message":"Missing token."}'), false);
  assert.equal(siteUpdater.isRetiredAnswer(''), false);

  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  assert.equal(siteUpdater.readStored(storage), null);
  assert.equal(siteUpdater.writeStored(storage, { build: 'polyfill-mxwmvn0mCoA6Udqi.js', code: 'export default {};' }), true);
  assert.deepEqual(siteUpdater.readStored(storage), { build: 'polyfill-mxwmvn0mCoA6Udqi.js', code: 'export default {};' });
  mem.set(siteUpdater.STORAGE_KEY, '{not json');
  assert.equal(siteUpdater.readStored(storage), null);
  mem.set(siteUpdater.STORAGE_KEY, JSON.stringify({ build: 'other.js', code: 'x' }));
  assert.equal(siteUpdater.readStored(storage), null);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(siteUpdater.writeStored(full, { build: 'polyfill-a.js', code: 'x' }), false);
  assert.equal(siteUpdater.usableSigner({ a() {}, r() {} }), true);
  assert.equal(siteUpdater.usableSigner({ a() {} }), false);
  assert.equal(siteUpdater.usableSigner(null), false);
});

const SITE = 'https://site.test';
const MANIFEST = 'https://s.mfcdn.nl/build/mf24/manifest.json';

/** An answer from the Worker proxy for one URL (status, text, headers). */
function proxyFor(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url !== `${SITE}/api/manga/proxy`) return new Response('not found', { status: 404 });
    const body = JSON.parse(init.body);
    const hit = routes[body.url];
    if (!hit) return new Response(JSON.stringify({ error: 'upstream_error', message: 'no route' }), { status: 502 });
    return new Response(JSON.stringify({
      status: hit.status ?? 200,
      url: body.url,
      headers: hit.headers ?? {},
      setCookies: [],
      body: Buffer.from(hit.text ?? '').toString('base64'),
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

function manifestText(chunk) {
  return JSON.stringify({
    [`_${chunk}`]: { file: `assets/${chunk}`, name: 'polyfill', imports: ['_rolldown-runtime-x.js'] },
    '_rolldown-runtime-x.js': { file: 'assets/rolldown-runtime-x.js', name: 'rolldown-runtime' },
  });
}

function chunkRoutes(polyfillChunk, polyfillSource, lastModified) {
  const base = 'https://s.mfcdn.nl/build/mf24/assets/';
  const routes = {
    [MANIFEST]: { text: manifestText(polyfillChunk), headers: { 'content-type': 'application/json' } },
    [`${base}${polyfillChunk}`]: { text: polyfillSource, headers: { 'last-modified': lastModified } },
    [`${base}rolldown-runtime-mxtslxy4DilRcmsr.js`]: { text: RUNTIME_FIXTURE },
  };
  return routes;
}

test('parseManifest names the signer chunk of the web build', () => {
  assert.deepEqual(parseManifest(MANIFEST_FIXTURE), {
    chunk: 'polyfill-mxwmvn0mCoA6Udqi.js',
    url: 'https://s.mfcdn.nl/build/mf24/assets/polyfill-mxwmvn0mCoA6Udqi.js',
  });
  assert.deepEqual(parseManifest({ 'x/polyfill-abc.js': { file: 'assets/polyfill-abc.js' } }).chunk, 'polyfill-abc.js');
  assert.throws(() => parseManifest({ main: { file: 'assets/main-1.js' } }), /no polyfill chunk/);
  assert.throws(() => parseManifest(null), /no polyfill chunk/);
});

test('checkSignerBuild: a vendored signer built from the manifest chunk passes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-build-test-'));
  try {
    const chunk = 'polyfill-mxtslxy4BAQMlr0d.js';
    const file = path.join(dir, 'signer.mjs');
    fs.writeFileSync(file, buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'build1', chunk).text);
    const { fetchImpl, calls } = proxyFor(chunkRoutes(chunk, POLYFILL_FIXTURE, 'Tue, 22 Dec 2026 02:06:29 GMT'));
    const res = await checkSignerBuild(file, { fetchImpl, siteOrigin: SITE });
    assert.equal(res.ok, true);
    assert.equal(res.chunk, chunk);
    assert.match(res.detail, /chunk=polyfill-mxtslxy4BAQMlr0d\.js · build=build1 · vendored signer matches the current web build/);
    assert.ok(calls.every((c) => c.url === `${SITE}/api/manga/proxy`), 'requests bypass the Worker proxy');
    // A vendored file that does not match the manifest's chunks is reported.
    fs.writeFileSync(file, buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE.replace('Fixture Manga', 'Tampered'), 'build1', chunk).text);
    await assert.rejects(checkSignerBuild(file, { fetchImpl, siteOrigin: SITE }), /does not match the chunks of the current web build/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkSignerBuild: a newer manifest chunk fails as stale; an older cached one does not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-build-test-'));
  try {
    const mine = 'polyfill-mine.js';
    const file = path.join(dir, 'signer.mjs');
    fs.writeFileSync(file, buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'build1', mine).text);
    const base = 'https://s.mfcdn.nl/build/mf24/assets/';

    // The manifest names a newer chunk: the site moved on and the vendored
    // signer is stale.
    const newer = 'polyfill-newer.js';
    const routesNewer = {
      ...chunkRoutes(newer, POLYFILL_FIXTURE, 'Wed, 23 Dec 2026 02:06:29 GMT'),
      [`${base}${mine}`]: { text: POLYFILL_FIXTURE, headers: { 'last-modified': 'Tue, 22 Dec 2026 02:06:29 GMT' } },
    };
    await assert.rejects(
      checkSignerBuild(file, { fetchImpl: proxyFor(routesNewer).fetchImpl, siteOrigin: SITE }),
      /MangaFire ships signer chunk polyfill-newer\.js; the vendored signer is from polyfill-mine\.js/,
    );

    // The manifest names an older chunk (the CDN copy cached before a repair):
    // the vendored chunk is newer, so the signer is current.
    const older = 'polyfill-older.js';
    const routesOlder = {
      ...chunkRoutes(older, POLYFILL_FIXTURE, 'Mon, 21 Dec 2026 02:06:29 GMT'),
      [`${base}${mine}`]: { text: POLYFILL_FIXTURE, headers: { 'last-modified': 'Tue, 22 Dec 2026 02:06:29 GMT' } },
    };
    const res = await checkSignerBuild(file, { fetchImpl: proxyFor(routesOlder).fetchImpl, siteOrigin: SITE });
    assert.equal(res.ok, true);
    assert.equal(res.chunk, mine);
    assert.match(res.detail, /manifest still cached at the older polyfill-older\.js/);

    // A vendored chunk the CDN no longer serves is stale.
    const routesGone = {
      ...chunkRoutes(newer, POLYFILL_FIXTURE, 'Wed, 23 Dec 2026 02:06:29 GMT'),
      [`${base}${mine}`]: { status: 404, text: 'not found' },
    };
    await assert.rejects(
      checkSignerBuild(file, { fetchImpl: proxyFor(routesGone).fetchImpl, siteOrigin: SITE }),
      /no longer served: HTTP 404/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
