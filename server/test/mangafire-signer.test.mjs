import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  parseHome,
  parseTrailingExport,
  buildVendored,
  checkSigner,
  repair,
  TARGETS,
} from '../scripts/mangafire-signer.mjs';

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
  assert.ok(buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, 'abc123').text.includes('// site-build: abc123\n'));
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

test('repair re-vendors from mocked chunks and writes both copies', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-repair-test-'));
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
    assert.ok(logs.some((line) => line.includes('candidate OK')));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
