#!/usr/bin/env node
// Live canary: asks the upstreams this app depends on whether they still answer.
//
//   node server/scripts/canary.mjs
//
// Run daily by .github/workflows/canary.yml (and by hand on workflow_dispatch).
// Every check is one question with a yes or no answer; a failing check does not
// stop the others, so one run says everything that broke at once. Exit code 1
// when any check failed, so the workflow goes red and GitHub mails the owner.
//
// What is checked:
//   endpoints   the remote config file is served, parses, and every URL in it
//               is https (a broken file here would reach every client on its
//               next refresh, so it is checked before the things it names)
//   mangafire   the vendored v2 signer still signs and decrypts a real listing
//               (a new site build retires the old chunk: `key_retired`). A
//               plain HTTP client from a datacenter IP (a GitHub runner) is
//               challenged by Cloudflare, so the call is then made from a
//               real Chrome that loaded mangafire.to (headed, under xvfb in
//               CI); if no browser can start, the vendored file is compared
//               with the signer chunk of the web build the manifest names,
//               read through the website Worker.
//   lunarx      the episodes list answers with rows
//   embeds      LunarX's 3rd-provider list names at least one embed
//   flixcloud   the flixcloud origin answers at all
//   vixsrc      the vixsrc origin answers at all

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ENDPOINTS, ENDPOINTS_URL, mergeEndpoints } from '../src/endpoints.mjs';
import { checkSigner, checkSignerBuild, checkSignerInBrowser, TARGETS } from './mangafire-signer.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '..');
const REPO = path.resolve(SERVER, '..');

/** One piece of the canary: a title, and a function that throws on failure. */
const CHECKS = [];
function check(name, run) {
  CHECKS.push({ name, run });
}

/** True when an upstream answer is Cloudflare's bot challenge page rather than the site. */
function isChallenge(text) {
  return /Just a moment|cf-chl|challenge-platform|Attention Required|cf-browser-verification/i.test(String(text || ''));
}

function isHttps(value) {
  return typeof value === 'string' && value.startsWith('https://') && value.length > 8;
}

function getJson(url, headers = {}) {
  return fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'hanime-app-canary', ...headers },
    signal: AbortSignal.timeout(20_000),
  });
}

/** The merged endpoint config the rest of the checks name hosts from. */
let live = mergeEndpoints(null);

check('endpoints', async () => {
  const res = await fetch(ENDPOINTS_URL, {
    headers: { accept: 'application/json', 'user-agent': 'hanime-app-canary' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${ENDPOINTS_URL} answered HTTP ${res.status}`);
  const remote = await res.json();
  if (!remote || typeof remote !== 'object' || Array.isArray(remote)) {
    throw new Error('the file is not a JSON object');
  }
  const merged = mergeEndpoints(remote);
  const bad = [];
  if (!isHttps(merged.lunarx.api)) bad.push('lunarx.api');
  if (!isHttps(merged.lunarx.referer)) bad.push('lunarx.referer');
  if (!isHttps(merged.flixcloud.origin)) bad.push('flixcloud.origin');
  if (!isHttps(merged.flixcloud.referer)) bad.push('flixcloud.referer');
  if (!isHttps(merged.vixsrc.origin)) bad.push('vixsrc.origin');
  for (const door of merged.filmDoors) {
    if (!door.id || !isHttps(door.movie) || !isHttps(door.tv)) bad.push(`filmDoors[${door.id || '?'}]`);
    else if (!door.movie.includes('{id}') || !door.tv.includes('{id}')) bad.push(`filmDoors[${door.id}].templates`);
  }
  if (!merged.filmDoors.length) bad.push('filmDoors (empty)');
  if (bad.length) throw new Error(`not usable: ${bad.join(', ')}`);
  if (merged.updated === DEFAULT_ENDPOINTS.updated) {
    // Not a failure: the file may simply not set `updated`.
  }
  live = merged;
  return `updated=${merged.updated} · ${merged.filmDoors.length} film doors`;
});

check('mangafire', async () => {
  const signerFile = path.join(REPO, TARGETS[0]);
  if (!fs.existsSync(signerFile)) throw new Error(`${TARGETS[0]} is missing`);
  const result = await checkSigner(signerFile);
  if (result.ok) return `live · build=${result.build ?? 'unknown'} · first=${result.first ?? '?'}`;
  // A retired key answers with JSON (`key_retired`); an HTML challenge page
  // is Cloudflare refusing this network, and says nothing about the signer.
  if (!isChallenge(result.reason)) throw new Error(result.reason || 'the signer check failed');
  // Cloudflare challenges a plain HTTP client from a datacenter IP (a GitHub
  // runner). A real Chrome passes it: load mangafire.to and make the signed
  // API call from that page. The workflow runs this under xvfb.
  let browserError = '';
  let viaBrowser = null;
  try {
    viaBrowser = await checkSignerInBrowser(signerFile);
  } catch (e) {
    browserError = e?.message ?? String(e);
  }
  if (viaBrowser) {
    if (viaBrowser.ok) return `live in browser · build=${viaBrowser.build ?? 'unknown'} · first=${viaBrowser.first ?? '?'}`;
    if (!isChallenge(viaBrowser.reason)) throw new Error(viaBrowser.reason || 'the browser signer check failed');
    browserError = viaBrowser.reason;
  }
  // Last resort when no browser can start: compare the vendored signer with
  // the web build the site ships now (the manifest via the website Worker).
  try {
    const built = await checkSignerBuild(signerFile);
    return `${built.detail}; browser check: ${browserError}`;
  } catch (e) {
    throw new Error(`live API challenged; browser check: ${browserError}; manifest check: ${e?.message ?? e}`);
  }
});

check('lunarx', async () => {
  const url = `${live.lunarx.api}/api/animes/v2/episodes?id=21`;
  const res = await getJson(url, { Referer: live.lunarx.referer });
  if (!res.ok) throw new Error(`episodes answered HTTP ${res.status}`);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : (body?.data ?? body?.episodes ?? []);
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('episodes came back empty');
  return `${rows.length} episodes`;
});

check('embeds', async () => {
  const url = `${live.lunarx.api}/api/3rdprovider?anilist=21&episode=1`;
  const res = await getJson(url, { Referer: live.lunarx.referer });
  if (!res.ok) throw new Error(`3rdprovider answered HTTP ${res.status}`);
  const body = await res.json();
  const rows = (body?.data ?? []).filter((row) => row && row.player_url);
  if (!rows.length) throw new Error('no provider named an embed');
  const labels = [...new Set(rows.map((row) => row.server ?? 'auto'))];
  return `${rows.length} embeds: ${labels.join(', ')}`;
});

check('flixcloud', async () => {
  const res = await fetch(live.flixcloud.origin, {
    headers: { 'user-agent': 'hanime-app-canary' },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status >= 500) throw new Error(`${live.flixcloud.origin} answered HTTP ${res.status}`);
  return `${live.flixcloud.origin} answered HTTP ${res.status}`;
});

check('vixsrc', async () => {
  const res = await fetch(live.vixsrc.origin, {
    headers: { 'user-agent': 'hanime-app-canary' },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status >= 500) throw new Error(`${live.vixsrc.origin} answered HTTP ${res.status}`);
  return `${live.vixsrc.origin} answered HTTP ${res.status}`;
});

const results = [];
for (const item of CHECKS) {
  const started = Date.now();
  try {
    const detail = await item.run();
    results.push({ name: item.name, ok: true, detail: detail || '', ms: Date.now() - started });
  } catch (error) {
    results.push({
      name: item.name,
      ok: false,
      detail: error?.message ?? String(error),
      ms: Date.now() - started,
    });
  }
}

const lines = results.map((row) =>
  `${row.ok ? 'PASS' : 'FAIL'}  ${row.name.padEnd(10)}  ${row.detail}  (${row.ms} ms)`);
const failed = results.filter((row) => !row.ok);
const summary = [
  `# Live canary — ${failed.length ? `${failed.length} failed` : 'all passed'}`,
  '',
  '| Check | Result | Detail | Time |',
  '| --- | --- | --- | --- |',
  ...results.map((row) =>
    `| ${row.name} | ${row.ok ? 'pass' : '**fail**'} | ${String(row.detail).replace(/\|/g, '\\|')} | ${row.ms} ms |`),
  '',
].join('\n');

console.log(lines.join('\n'));
console.log(failed.length ? `\n${failed.length} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed.`);

if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  } catch {
    // No summary file to write: stdout still has the lines.
  }
}
if (failed.length) process.exitCode = 1;
