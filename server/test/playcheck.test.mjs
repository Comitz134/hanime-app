// The play check: a resolved stream is followed through its master playlist,
// first variant and first segment. These tests serve that chain from a local
// HTTP server and break one link at a time.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { probePlayback, firstVariant, firstSegment, lastGood, rememberGood } from '../src/playcheck.mjs';

const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nvariant.m3u8\n';
const VARIANT = '#EXTM3U\n#EXTINF:2.0,\nseg.ts\n#EXT-X-ENDLIST\n';

function serve(routes) {
  return new Promise((resolve) => {
    const seen = [];
    const srv = http.createServer((req, res) => {
      seen.push({ url: req.url, range: req.headers.range });
      const handler = routes[req.url];
      if (!handler) {
        res.writeHead(404);
        return res.end('no');
      }
      handler(req, res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({
      srv, seen, url: `http://127.0.0.1:${srv.address().port}`,
    }));
  });
}

const ok = (body) => (req, res) => {
  res.writeHead(200, { 'content-type': 'application/octet-stream' });
  res.end(body);
};

test('firstVariant and firstSegment pick the URIs a player would', () => {
  assert.equal(firstVariant(MASTER, 'https://a.test/x/master.m3u8'), 'https://a.test/x/variant.m3u8');
  assert.equal(firstVariant(VARIANT, 'https://a.test/x/variant.m3u8'), null);
  assert.equal(firstSegment(VARIANT, 'https://a.test/x/variant.m3u8'), 'https://a.test/x/seg.ts');
  assert.equal(firstSegment('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nseg.ts\n', 'https://a.test/v.m3u8'), 'https://a.test/seg.ts');
});

test('a chain that answers to the last hop plays', async () => {
  const { srv, seen, url } = await serve({
    '/master.m3u8': ok(MASTER),
    '/variant.m3u8': ok(VARIANT),
    '/seg.ts': (req, res) => {
      res.writeHead(req.headers.range ? 206 : 200);
      res.end(Buffer.alloc(1024, 0x47));
    },
  });
  try {
    const check = await probePlayback(`${url}/master.m3u8`);
    assert.equal(check.ok, true);
    assert.equal(seen.length, 3);
    assert.equal(seen[2].url, '/seg.ts');
    assert.ok(seen[2].range, 'the segment is read with a Range header');
  } finally {
    srv.close();
  }
});

test('a media playlist with no variant is checked too', async () => {
  const { srv, url } = await serve({
    '/master.m3u8': ok(VARIANT),
    '/seg.ts': ok(Buffer.alloc(600, 0x47)),
  });
  try {
    assert.equal((await probePlayback(`${url}/master.m3u8`)).ok, true);
  } finally {
    srv.close();
  }
});

test('a base64 playlist (vixsrc) is still a playlist', async () => {
  const encoded = Buffer.from(MASTER).toString('base64');
  const { srv, url } = await serve({
    '/master.m3u8': ok(encoded),
    '/variant.m3u8': ok(Buffer.from(VARIANT).toString('base64')),
    '/seg.ts': ok(Buffer.alloc(64, 0x47)),
  });
  try {
    assert.equal((await probePlayback(`${url}/master.m3u8`)).ok, true);
  } finally {
    srv.close();
  }
});

test('each broken hop is named', async () => {
  const masterOnly = await serve({ '/master.m3u8': ok(MASTER) });
  try {
    const check = await probePlayback(`${masterOnly.url}/master.m3u8`);
    assert.deepEqual(check, { ok: false, code: 'variant_http_404' });
  } finally {
    masterOnly.srv.close();
  }

  const noSegment = await serve({ '/master.m3u8': ok(MASTER), '/variant.m3u8': ok(VARIANT) });
  try {
    const check = await probePlayback(`${noSegment.url}/master.m3u8`);
    assert.deepEqual(check, { ok: false, code: 'segment_http_404' });
  } finally {
    noSegment.srv.close();
  }

  const notPlaylist = await serve({ '/master.m3u8': ok('<html>nope</html>') });
  try {
    const check = await probePlayback(`${notPlaylist.url}/master.m3u8`);
    assert.deepEqual(check, { ok: false, code: 'master_not_playlist' });
  } finally {
    notPlaylist.srv.close();
  }

  const empty = await serve({ '/master.m3u8': ok(MASTER), '/variant.m3u8': ok(VARIANT), '/seg.ts': ok('') });
  try {
    const check = await probePlayback(`${empty.url}/master.m3u8`);
    assert.deepEqual(check, { ok: false, code: 'segment_empty' });
  } finally {
    empty.srv.close();
  }
});

test('the last good provider is remembered per channel', () => {
  rememberGood('test-anime', 'sv-2');
  assert.equal(lastGood('test-anime'), 'sv-2');
  assert.equal(lastGood('test-films'), '');
  rememberGood('test-anime', 'sv-5');
  assert.equal(lastGood('test-anime'), 'sv-5');
});
