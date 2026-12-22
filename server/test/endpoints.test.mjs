// The live endpoints file: defaults, merging, and the refresh that reads the
// remote copy. The rule under test everywhere: a field that is missing or
// malformed keeps its default, so a bad config file can only leave the app as
// it was.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_ENDPOINTS,
  endpoints,
  mergeEndpoints,
  refreshEndpoints,
} from '../src/endpoints.mjs';

const tempCache = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ep-')), 'endpoints.json');

function serve(body, status = 200) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` }));
  });
}

test('the bundled endpoints carry the current hosts and seven doors', () => {
  const e = endpoints();
  assert.equal(e.lunarx.api, 'https://api.lunarx.cz');
  assert.equal(e.lunarx.referer, 'https://lunarx.lol/');
  assert.equal(e.flixcloud.origin, 'https://flixcloud.cc');
  assert.equal(e.vixsrc.origin, 'https://vixsrc.to');
  assert.equal(e.filmDoors.length, 7);
  assert.deepEqual(e.filmDoors.map((d) => d.id), ['orion', 'max', 'vidpro', 'v2', 'premium', '4k', 'vidfast']);
});

test('a remote answer replaces only what it states, and must be https', () => {
  const e = mergeEndpoints({
    lunarx: { api: 'https://api.lunarx.example/', referer: 'http://lunarx.example/' },
    vixsrc: { origin: 'https://vixsrc.example' },
  });
  assert.equal(e.lunarx.api, 'https://api.lunarx.example');
  assert.equal(e.lunarx.referer, DEFAULT_ENDPOINTS.lunarx.referer);
  assert.equal(e.vixsrc.origin, 'https://vixsrc.example');
  assert.equal(e.flixcloud.origin, DEFAULT_ENDPOINTS.flixcloud.origin);
  assert.equal(e.filmDoors.length, 7);
});

test('junk keeps the defaults', () => {
  assert.deepEqual(mergeEndpoints(null), DEFAULT_ENDPOINTS);
  const e = mergeEndpoints({
    updated: 5,
    lunarx: 'nope',
    flixcloud: { origin: 'javascript:alert(1)' },
    filmDoors: [{ id: 'bad' }, { id: 'x', movie: 'https://a.test/e', tv: 'https://a.test/e' }, 'nope'],
  });
  assert.equal(e.updated, DEFAULT_ENDPOINTS.updated);
  assert.equal(e.lunarx.api, DEFAULT_ENDPOINTS.lunarx.api);
  assert.equal(e.flixcloud.origin, DEFAULT_ENDPOINTS.flixcloud.origin);
  assert.equal(e.filmDoors, DEFAULT_ENDPOINTS.filmDoors);
});

test('a valid door list replaces the doors; doors without {id} are dropped', () => {
  const e = mergeEndpoints({
    filmDoors: [
      { id: 'One', movie: 'https://p.test/m/{id}', tv: 'https://p.test/t/{id}/{season}/{episode}' },
      { id: 'broken', movie: 'https://p.test/m/', tv: 'https://p.test/t/{id}' },
    ],
  });
  assert.equal(e.filmDoors.length, 1);
  assert.deepEqual(e.filmDoors[0], {
    id: 'one', label: 'one',
    movie: 'https://p.test/m/{id}', tv: 'https://p.test/t/{id}/{season}/{episode}',
  });
});

test('refresh reads the remote file and keeps it on disk; a failure changes nothing', async () => {
  const cache = tempCache();
  const remote = { updated: '2027-01-01', lunarx: { api: 'https://api2.lunarx.test' } };
  const ok = await serve(remote);
  try {
    const merged = await refreshEndpoints(ok.url, cache);
    assert.equal(merged.lunarx.api, 'https://api2.lunarx.test');
    assert.equal(merged.lunarx.referer, DEFAULT_ENDPOINTS.lunarx.referer);
    const disk = JSON.parse(fs.readFileSync(cache, 'utf8'));
    assert.equal(disk.config.lunarx.api, 'https://api2.lunarx.test');
    assert.ok(disk.fetchedAt > 0);
  } finally {
    ok.srv.close();
  }

  const bad = await serve({ error: 'down' }, 503);
  try {
    await assert.rejects(() => refreshEndpoints(bad.url, cache));
    assert.equal(endpoints().lunarx.api, 'https://api2.lunarx.test');
  } finally {
    bad.srv.close();
  }
});
