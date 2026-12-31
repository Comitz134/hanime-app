#!/usr/bin/env node
// Self-check and auto-repair for the vendored MangaFire v2 signer.
//
//   node server/scripts/mangafire-signer.mjs            check, and repair when broken
//   node server/scripts/mangafire-signer.mjs --check    check only (exit 1 when broken)
//   node server/scripts/mangafire-signer.mjs --repair   re-vendor from the live site, then check
//   add --browser to do the requests from a real Chrome on mangafire.to (headed;
//   under xvfb in CI) when Cloudflare challenges a plain HTTP client, e.g. on a
//   GitHub runner. The scheduled workflow .github/workflows/mangafire-repair.yml
//   runs `--repair --browser` daily and opens a pull request with new files.
//
// MangaFire's API v2 signs every listing request with a `vrf` token minted by
// its own polyfill chunk, and encrypts the answer. The token belongs to the
// current site build: when mangafire.to ships a new build, the old vendored
// chunk starts answering
//   `403 {"message":"This page is out of date. Reload it.","code":"key_retired"}`
//
// The check loads the vendored signer in a small browser-like sandbox, signs a
// real /titles/top request, fetches it, decrypts the answer and reads the first
// title. When that fails, repair fetches the site's home page, downloads the
// current polyfill-*.js and the rolldown-runtime-*.js it imports, inlines them
// into one ES module (with the anti-tamper probe patched so it parses), checks
// the candidate before touching the tree and writes the two copies: the
// website's and the phone app's.
//
// The phone app carries its own copy of the same file
// (shell-mobile/overrides/androidApp/src/main/assets/mangafire-polyfill.js);
// a repair updates it in the tree, and the next phone release picks it up.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '..');
const REPO = path.resolve(SERVER, '..');

export const ORIGIN = 'https://mangafire.to';
export const API_PATH = '/api/v2';

// The CDN manifest names the signer chunk of the build shipped now (the same
// file the website's own updater reads). The website Worker's manga proxy
// can read it from a network Cloudflare challenges (a GitHub runner), while
// the live API stays out of reach there.
export const MANIFEST_URL = 'https://s.mfcdn.nl/build/mf24/manifest.json';
export const SITE_ORIGIN = process.env.SEKAI_SITE_ORIGIN || 'https://sekai-web.vercel.app';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15_000;

/** Every copy of the vendored signer, in the order a repair writes them. */
export const TARGETS = [
  'site/public/js/mangafire-polyfill.js',
  'shell-mobile/overrides/androidApp/src/main/assets/mangafire-polyfill.js',
  // The desktop app's server signs its own MangaFire calls (server/src/manga.mjs)
  // with this copy; it travels inside the app's bundled server.
  'server/vendor/mangafire-polyfill.js',
];

const HEADER = `// mangafire-polyfill.js — vendored from mangafire.to (site build mf24).
//
// Their API signs requests with a \`vrf\` token and answers them encrypted
// (\`X-Enc: 1\`, application/octet-stream). Both jobs live in this chunk of
// their own bundle (served as polyfill-*.js), an obfuscated module that runs
// only in a browser. Two of its exports are used:
//
//   .a  the request interceptor: sign(config, getUri) returns the config with
//       its URL rewritten to carry the \`vrf\` token and responseType set to
//       'arraybuffer';
//   .r  the response decoder: readProtectedBody({data, status, headers, config})
//       turns the encrypted bytes back into {data: JSON}.
//
// The chunk imports a tiny helper from rolldown-runtime-*.js. Both modules are
// inlined here, each in its own scope, so the file is one self-contained ES
// module with a default export and no top-level single-letter bindings (those
// would collide with the rest of the website bundle inside esbuild).
// If mangafire rotates their build, re-vendor this file from their chunks.
`;

// ------------------------------------------------------------- pure transforms

/**
 * Pull the site build hash and the polyfill chunk URL out of mangafire.to's
 * home page. The home HTML is small and names the chunk in a modulepreload
 * link; the runtime chunk is found from the polyfill's own import instead.
 */
export function parseHome(html) {
  const text = String(html ?? '');
  const build = /__build\s*=\s*["']([A-Za-z0-9]+)["']/.exec(text)?.[1] ?? null;
  const m = /(?:https?:)?\/\/[^"'\s<]*\/build\/[^"'\s<]*?polyfill-[A-Za-z0-9_-]+\.js|\/build\/[^"'\s<]*?polyfill-[A-Za-z0-9_-]+\.js/.exec(text);
  if (!m) {
    throw new Error('no polyfill-*.js URL found in the mangafire.to home page — site layout changed');
  }
  let polyfillUrl = m[0];
  if (polyfillUrl.startsWith('//')) polyfillUrl = 'https:' + polyfillUrl;
  else if (polyfillUrl.startsWith('/')) polyfillUrl = ORIGIN + polyfillUrl;
  return { build, polyfillUrl };
}

const TRAILING_EXPORT_RE = /export\s*\{([^}]*)\}\s*;?\s*$/;

/** Parse the `{ local as exported, ... }` list of a trailing export statement. */
export function parseTrailingExport(source, what = 'chunk') {
  const m = TRAILING_EXPORT_RE.exec(String(source ?? ''));
  if (!m) throw new Error(`${what}: no trailing export{...} found — chunk layout changed`);
  const list = m[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((spec) => {
      const parts = spec.split(/\s+as\s+/);
      if (parts.length === 1) return { local: parts[0], exported: parts[0] };
      if (parts.length === 2) return { local: parts[0], exported: parts[1] };
      throw new Error(`${what}: cannot parse export "${spec}"`);
    });
  return list;
}

// The anti-tamper probe that checks "Assignment to constant variable":
//   old shape: function X(){const v=0;try{v=1}catch(e){return e}return TypeError(...)}
//   new shape: function X(){try{(function v(){return v=1,v})()}catch(e){return e}return TypeError(...)}
// Both are replaced by the same TypeError the probe returns at run time.
const PROBE_RE =
  /([A-Za-z_$][\w$]*)\(\)\{(?:const ([A-Za-z_$][\w$]*)=0;try\{\2=1\}|try\{\(function ([A-Za-z_$][\w$]*)\(\)\{return \3=1,\3\}\)\(\)\})catch\(([A-Za-z_$][\w$]*)\)\{return \4\}return TypeError\(`Assignment to constant variable\.`\)\}/g;

/**
 * Turn the site's two chunks into the single vendored ES module.
 *
 * - the runtime's `export{s as n,...}` becomes `return { n: s };` and is
 *   wrapped as `__rt`, because the polyfill chunk imports `n as e` and the
 *   module body then uses the single-letter helper as `e`;
 * - the polyfill's leading runtime import and trailing export are replaced by
 *   the same in-scope aliases and a `return { a, r, ... }` object;
 * - the anti-tamper probe (`const e=0;try{e=1}`, or the newer
 *   `(function e(){return e=1,e})()`) is replaced by the same TypeError it
 *   returns at run time, because esbuild refuses to parse the assignment.
 *   Only the probe body changes.
 */
export function buildVendored(runtimeSource, polyfillSource, build = null, chunk = null) {
  const runtime = String(runtimeSource ?? '');
  const polyfill = String(polyfillSource ?? '');

  const runtimeExports = parseTrailingExport(runtime, 'rolldown runtime');
  const runtimeN = runtimeExports.find((e) => e.exported === 'n');
  if (!runtimeN) throw new Error('rolldown runtime no longer exports `n` — chunk layout changed');
  const runtimeBody = runtime.replace(TRAILING_EXPORT_RE, `return { n: ${runtimeN.local} };`);

  const importMatch = /^import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/.exec(polyfill);
  if (!importMatch) throw new Error('polyfill chunk no longer imports the rolldown runtime — layout changed');
  if (!/\bn\s+as\s+e\b/.test(importMatch[1])) {
    throw new Error('polyfill chunk no longer binds the runtime helper as `e` — layout changed');
  }
  const runtimeImport = importMatch[2];

  let body = polyfill.slice(importMatch[0].length).replace(/^\s+/, '');
  const polyfillExports = parseTrailingExport(body, 'polyfill chunk');
  for (const needed of ['a', 'r']) {
    if (!polyfillExports.some((e) => e.exported === needed)) {
      throw new Error(`polyfill chunk no longer exports \`${needed}\` — layout changed`);
    }
  }
  const returnMap = polyfillExports.map((e) => `${e.exported}: ${e.local}`).join(', ');
  body = body.replace(TRAILING_EXPORT_RE, `return { ${returnMap} };`);

  let patched = 0;
  body = body.replace(PROBE_RE, (_m, fn) => {
    patched += 1;
    return `${fn}(){return new TypeError(\`Assignment to constant variable.\`)}`;
  });
  if (patched !== 1) {
    throw new Error(`expected one anti-tamper probe to patch, found ${patched} — chunk layout changed`);
  }

  // The build hash is part of the file so the phone can tell whether its
  // bundled copy is still the live build and only fetch when it is not. The
  // chunk name tells the canary which chunk the file was built from, so it
  // can compare against the manifest without the live API.
  const marker = `${build ? `// site-build: ${build}\n` : ''}${chunk ? `// signer-chunk: ${chunk}\n` : ''}`;
  const text = `${HEADER}${marker}const mfMod = (() => {\nconst __rt = (() => {\n${runtimeBody}\n})();\nconst e = __rt.n;\n${body}\n})();\n\nexport default mfMod;\n`;
  return { text, runtimeImport, exports: polyfillExports.map((e) => e.exported) };
}

// ------------------------------------------------------------- browser sandbox

let sandboxInstalled = false;

/**
 * The chunk expects browser globals and breaks itself when it sees Node's
 * `process`. These stubs are enough for it to load and sign; `process` is
 * hidden only while the module is being imported (see loadSigner).
 */
function installBrowserGlobals() {
  if (sandboxInstalled) return;
  sandboxInstalled = true;
  const el = () => ({
    style: {},
    setAttribute() {},
    appendChild() {},
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => null,
    getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0 }),
    querySelector: () => null,
    querySelectorAll: () => [],
    innerHTML: '',
    textContent: '',
    className: '',
    id: '',
  });
  globalThis.window = globalThis;
  globalThis.self = globalThis;
  globalThis.top = globalThis;
  globalThis.parent = globalThis;
  globalThis.location = {
    origin: ORIGIN,
    href: ORIGIN + '/',
    hostname: 'mangafire.to',
    protocol: 'https:',
    pathname: '/',
    search: '',
    hash: '',
  };
  globalThis.document = {
    createElement: el,
    createElementNS: el,
    documentElement: el(),
    body: el(),
    head: el(),
    addEventListener() {},
    removeEventListener() {},
    cookie: '',
    referrer: '',
    title: '',
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    readyState: 'complete',
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      appCodeName: 'Mozilla',
      userAgent: UA,
      language: 'en-US',
      languages: ['en-US'],
      platform: 'Win32',
      plugins: [],
      mimeTypes: [],
    },
    configurable: true,
  });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {}, key: () => null, length: 0 };
  globalThis.sessionStorage = globalThis.localStorage;
  class XMLHttpRequest {
    open() {}
    send() {}
    setRequestHeader() {}
    abort() {}
    addEventListener() {}
    removeEventListener() {}
    getAllResponseHeaders() {
      return '';
    }
  }
  globalThis.XMLHttpRequest = XMLHttpRequest;
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
}

/** Import one vendored file fresh (cache-busted) inside the sandbox. */
export async function loadSigner(file) {
  installBrowserGlobals();
  const url = pathToFileURL(file).href + '?v=' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const savedProcess = globalThis.process;
  try {
    Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true });
    const mod = await import(url);
    return mod.default;
  } finally {
    Object.defineProperty(globalThis, 'process', { value: savedProcess, configurable: true });
  }
}

// -------------------------------------------------------------------- the check

function encodeParams(params) {
  const out = [];
  const put = (k, v) => out.push(encodeURIComponent(k) + '=' + encodeURIComponent(v == null ? '' : v));
  Object.keys(params).forEach((k) => {
    const v = params[k];
    if (Array.isArray(v)) v.forEach((x) => put(k + '[]', x));
    else if (v && typeof v === 'object') Object.keys(v).forEach((s) => put(k + '[' + s + ']', v[s]));
    else put(k, v);
  });
  return out.join('&');
}

/** getUri the way axios builds it — the signed and sent query must agree. */
function getUri(cfg) {
  let uri = (cfg.baseURL || '') + (cfg.url || '');
  const qs = encodeParams(cfg.params || {});
  if (qs) uri += (uri.indexOf('?') >= 0 ? '&' : '?') + qs;
  return uri;
}

function absolute(signedUrl) {
  if (!signedUrl) return '';
  if (signedUrl.startsWith(API_PATH)) return ORIGIN + signedUrl;
  const u = new URL(signedUrl, ORIGIN);
  return ORIGIN + u.pathname + u.search;
}

/**
 * Sign one real listing request with the vendored file at `signerFile`, fetch
 * it from mangafire.to, decrypt the answer and read the first title.
 *
 * Returns `{ ok: true, status, build, count, first }` or
 * `{ ok: false, reason, status?, network? }`. Never throws for an upstream
 * or signer failure — the caller decides whether to repair.
 */
export async function checkSigner(signerFile, { fetchImpl = fetch } = {}) {
  let signer;
  try {
    signer = await loadSigner(signerFile);
  } catch (e) {
    return { ok: false, reason: `signer failed to load: ${e?.message ?? e}` };
  }
  if (!signer || typeof signer.a !== 'function') {
    return { ok: false, reason: 'signer has no .a (sign) export' };
  }
  if (typeof signer.r !== 'function') {
    return { ok: false, reason: 'signer has no .r (decode) export' };
  }

  const config = {
    url: '/titles/top',
    method: 'get',
    params: { page: 1, limit: 1 },
    headers: { Accept: 'application/json' },
    baseURL: API_PATH,
  };
  let signed;
  try {
    signed = await signer.a(config, getUri);
  } catch (e) {
    return { ok: false, reason: `signer threw while signing: ${e?.message ?? e}` };
  }
  let signedUrl = '';
  try {
    signedUrl = absolute(signed && signed.url ? String(signed.url) : '');
  } catch {
    signedUrl = '';
  }
  if (!signedUrl) return { ok: false, reason: 'signer returned no URL' };

  let res;
  try {
    res = await fetchImpl(signedUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, network: true, reason: `request failed: ${e?.message ?? e}` };
  }

  const buf = await res.arrayBuffer();
  const headers = {};
  for (const name of ['content-type', 'x-enc', 'x-build']) {
    const value = res.headers.get(name);
    if (value !== null) headers[name] = value;
  }

  if (!res.ok) {
    let detail = '';
    try {
      detail = new TextDecoder().decode(buf).replace(/\s+/g, ' ').trim().slice(0, 200);
    } catch {
      /* keep the empty detail */
    }
    return {
      ok: false,
      status: res.status,
      reason: `upstream HTTP ${res.status}${detail ? ': ' + detail : ''}`,
    };
  }

  try {
    const protectedAnswer =
      headers['x-enc'] === '1' || (headers['content-type'] || '').toLowerCase().includes('octet-stream');
    let payload;
    if (protectedAnswer) {
      // Their CORS does not expose X-Enc to browsers; the decoder checks it,
      // so supply it when the content type already said the body is protected.
      if (!headers['x-enc']) headers['x-enc'] = '1';
      const decoded = await signer.r({
        data: buf,
        status: res.status,
        statusText: res.statusText,
        headers,
        config: {
          ...(signed || {}),
          url: signedUrl,
          method: 'get',
          headers: { Accept: 'application/json' },
          baseURL: API_PATH,
          responseType: 'arraybuffer',
        },
      });
      payload = decoded && decoded.data;
    } else {
      payload = JSON.parse(new TextDecoder().decode(buf));
    }
    const items = payload && (payload.data ?? payload.items);
    if (items === undefined || items === null) {
      return { ok: false, status: res.status, reason: 'answer has no data (token or shape changed)' };
    }
    const count = Array.isArray(items) ? items.length : 0;
    const first = Array.isArray(items) && items[0] ? String(items[0].title ?? items[0].name ?? '') : '';
    return { ok: true, status: res.status, build: res.headers.get('x-build') || null, count, first };
  } catch (e) {
    return { ok: false, status: res.status, reason: `could not read the answer: ${e?.message ?? e}` };
  }
}

// ------------------------------------------------------- the browser check

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A Chrome or Edge binary on this machine, for the browser check. */
export function findBrowser() {
  const candidates = process.platform === 'win32'
    ? [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    ]
    : process.platform === 'darwin'
      ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
      : [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/opt/google/chrome/chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/microsoft-edge',
      ];
  return candidates.find((file) => fs.existsSync(file)) || '';
}

/** Wait until Chrome writes its DevTools port file, then return the browser socket URL. */
async function waitForDevtools(userDataDir, child, timeoutMs) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  let exited = null;
  child.once('exit', (code) => { exited = code; });
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`the browser exited before it was ready (code ${exited})`);
    try {
      const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
      const port = Number(lines[0]);
      const wsPath = lines[1];
      if (port > 0 && wsPath) return `ws://127.0.0.1:${port}${wsPath}`;
    } catch (e) {
      // not written yet
    }
    await sleep(150);
  }
  throw new Error('the browser did not open its DevTools port in time');
}

/** A tiny DevTools Protocol client over Node's own WebSocket (no packages). */
function makeCdp(wsUrl) {
  if (typeof WebSocket !== 'function') {
    throw new Error(`this Node (${process.version}) has no WebSocket; run the browser check on Node 22 or newer`);
  }
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  let nextId = 1;
  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch (e) {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || 'DevTools error'));
      else resolve(msg.result);
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error('the DevTools socket failed')));
  });
  const send = async (method, params = {}, sessionId) => {
    await ready;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`DevTools ${method} timed out`));
      }, 30_000);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  };
  return { send, close: () => { try { ws.close(); } catch (e) { /* already closed */ } } };
}

async function evaluateInPage(cdp, sessionId, expression, awaitPromise = false) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, sessionId);
  if (res && res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'page script failed');
  return res && res.result ? res.result.value : undefined;
}

/** A fetch for checkSigner that runs inside the loaded mangafire.to page. */
function makePageFetch(cdp, sessionId) {
  return async (url, init = {}) => {
    const headers = {};
    for (const [name, value] of Object.entries(init.headers || {})) headers[name] = String(value);
    const expr = `(async () => {
      try {
        // same-origin (mangafire.to) requests carry the cf_clearance cookie; the CDN chunks need no cookie, and 'include' would fail their CORS answer (access-control-allow-origin: *).
        const res = await fetch(${JSON.stringify(String(url))}, { headers: ${JSON.stringify(headers)}, credentials: 'same-origin' });
        const buf = new Uint8Array(await res.arrayBuffer());
        let binary = '';
        for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        const out = {};
        for (const name of ['content-type', 'x-enc', 'x-build']) out[name] = res.headers.get(name);
        return JSON.stringify({ status: res.status, statusText: res.statusText, headers: out, body: btoa(binary) });
      } catch (e) {
        return JSON.stringify({ error: String((e && e.message) || e) });
      }
    })()`;
    const raw = await evaluateInPage(cdp, sessionId, expr, true);
    const data = JSON.parse(raw);
    if (data.error) throw new Error(`page request failed: ${data.error}`);
    const outHeaders = new Headers();
    for (const [name, value] of Object.entries(data.headers || {})) {
      if (value !== null && value !== undefined) outHeaders.set(name, value);
    }
    return new Response(Buffer.from(data.body, 'base64'), {
      status: data.status,
      statusText: data.statusText || '',
      headers: outHeaders,
    });
  };
}

/**
 * Open a real Chrome on mangafire.to and wait until Cloudflare lets the page
 * load. A browser passes the challenge that stops a plain HTTP client from a
 * datacenter IP (a GitHub runner). Returns `{ fetchImpl, close }`: fetchImpl
 * makes requests from inside that page, where the cf_clearance cookie is.
 *
 * `headless: false` is the default because that is the mode known to pass;
 * the workflows run it under xvfb.
 */
export async function openBrowserPage({ browserPath = '', headless = false, challengeMs = 35_000 } = {}) {
  const exe = browserPath || process.env.SEKAI_CANARY_BROWSER || findBrowser();
  if (!exe) throw new Error('no Chrome or Edge binary found for the browser check');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sekai-mf-browser-'));
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    '--window-size=1280,900',
    '--lang=en-US',
    'about:blank',
  ];
  if (process.platform !== 'win32') args.unshift('--no-sandbox');
  if (headless) args.unshift('--headless=new');
  const child = spawn(exe, args, { stdio: 'ignore' });
  let cdp = null;
  const close = async () => {
    if (cdp) cdp.close();
    cdp = null;
    try { child.kill(); } catch (e) { /* already gone */ }
    await sleep(400);
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { /* temp dir */ }
  };
  try {
    const wsUrl = await waitForDevtools(userDataDir, child, 25_000);
    cdp = makeCdp(wsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: "Object.defineProperty(navigator, 'webdriver', { get: () => undefined });",
    }, sessionId);
    await cdp.send('Page.navigate', { url: ORIGIN + '/' }, sessionId);
    const deadline = Date.now() + challengeMs;
    let title = '';
    for (;;) {
      await sleep(1500);
      title = await evaluateInPage(cdp, sessionId, 'document.title').catch(() => '');
      // The firewall block page depends on the runner's IP address; waiting
      // does not clear it. Say so, so a red run is not read as a site change.
      if (/attention required/i.test(title)) {
        throw new Error('Cloudflare firewall blocked this runner IP ("Attention Required! | Cloudflare") for mangafire.to — re-run the job; the signer was not checked');
      }
      if (title && !/just a moment|performing security/i.test(title)) break;
      if (Date.now() > deadline) throw new Error(`Cloudflare kept the browser on "${title || 'a blank page'}" for mangafire.to`);
    }
    return {
      fetchImpl: makePageFetch(cdp, sessionId),
      evaluate: (expression, awaitPromise = false) => evaluateInPage(cdp, sessionId, expression, awaitPromise),
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

/**
 * Check the signer from a real Chrome: load mangafire.to, then make the one
 * signed API call from inside that page, where the cf_clearance cookie is.
 * The signer itself runs here in Node. Returns checkSigner's result.
 */
export async function checkSignerInBrowser(signerFile, options = {}) {
  const page = await openBrowserPage(options);
  try {
    return await checkSigner(signerFile, { fetchImpl: page.fetchImpl });
  } finally {
    await page.close();
  }
}

// ------------------------------------------------------- the web build check

function decodeBase64Text(value) {
  const binary = atob(String(value || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * GET one URL through the website Worker's manga proxy. mangafire.to and
 * s.mfcdn.nl answer a GitHub runner with a Cloudflare challenge, but the
 * Worker can read the asset CDN (s.mfcdn.nl); the origin refuses Worker
 * requests to the site itself, which is why only the manifest and chunks go
 * this way.
 */
async function fetchViaSite(fetchImpl, siteOrigin, targetUrl, accept = '*/*') {
  const res = await fetchImpl(`${siteOrigin}/api/manga/proxy`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ url: targetUrl, method: 'GET', headers: { accept, 'user-agent': UA } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = null;
  }
  if (!res.ok || !data || typeof data.status !== 'number') {
    throw new Error(`the website Worker proxy answered HTTP ${res.status}${data && data.message ? ` (${data.message})` : ''}`);
  }
  const headers = {};
  for (const [name, value] of Object.entries(data.headers || {})) headers[String(name).toLowerCase()] = value;
  return { status: data.status, headers, text: decodeBase64Text(data.body) };
}

/** The signer chunk named by the build manifest, e.g. `polyfill-mx…js`, and its URL. */
export function parseManifest(manifest) {
  const entries = manifest && typeof manifest === 'object' ? Object.values(manifest) : [];
  const entry =
    entries.find((e) => e && e.name === 'polyfill' && typeof e.file === 'string') ||
    entries.find((e) => e && typeof e.file === 'string' && /(^|\/)polyfill-[A-Za-z0-9_-]+\.js$/.test(e.file));
  if (!entry) throw new Error('the build manifest names no polyfill chunk');
  const chunk = entry.file.split('/').pop();
  if (!/^polyfill-[A-Za-z0-9_-]+\.js$/.test(chunk)) throw new Error('unexpected signer chunk name: ' + entry.file);
  return { chunk, url: new URL(entry.file, MANIFEST_URL).href };
}

/**
 * Check the vendored signer without the live API: compare it with the web
 * build the site ships now. The manifest names the build's signer chunk; when
 * that is not the chunk the vendored file was built from, the site has moved
 * on and the old key is on its way out. Used when Cloudflare challenges the
 * live API from this network (a GitHub runner).
 *
 * Returns `{ ok: true, chunk, detail }`, or throws with the reason.
 */
export async function checkSignerBuild(signerFile, { fetchImpl = fetch, siteOrigin = SITE_ORIGIN } = {}) {
  const vendor = fs.readFileSync(signerFile, 'utf8');
  const build = /^\/\/ site-build: ([A-Za-z0-9._-]+)\s*$/m.exec(vendor)?.[1] ?? null;
  const vendoredChunk = /^\/\/ signer-chunk: (polyfill-[A-Za-z0-9_-]+\.js)\s*$/m.exec(vendor)?.[1] ?? null;

  const manifestRes = await fetchViaSite(fetchImpl, siteOrigin, MANIFEST_URL, 'application/json');
  if (manifestRes.status !== 200) {
    throw new Error(`the build manifest answered HTTP ${manifestRes.status} through the website Worker`);
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestRes.text);
  } catch (e) {
    throw new Error('the build manifest is not JSON');
  }
  const current = parseManifest(manifest);

  if (vendoredChunk && vendoredChunk !== current.chunk) {
    // Which side is behind? The CDN caches the manifest for up to four hours,
    // so right after a repair it can still name the previous build's chunk.
    // The chunks' Last-Modified times tell the two apart.
    const mine = await fetchViaSite(fetchImpl, siteOrigin, new URL(vendoredChunk, current.url).href);
    const theirs = await fetchViaSite(fetchImpl, siteOrigin, current.url);
    const mineAt = Date.parse(mine.headers['last-modified'] || '');
    const theirsAt = Date.parse(theirs.headers['last-modified'] || '');
    if (mine.status === 200 && theirs.status === 200 && Number.isFinite(mineAt) && Number.isFinite(theirsAt) && mineAt > theirsAt) {
      return {
        ok: true,
        chunk: vendoredChunk,
        detail: `chunk=${vendoredChunk} (manifest still cached at the older ${current.chunk}; the vendored chunk is newer)`,
      };
    }
    throw new Error(
      `MangaFire ships signer chunk ${current.chunk}; the vendored signer is from ${vendoredChunk}`
      + `${mine.status === 200 ? '' : ` (no longer served: HTTP ${mine.status})`}`
      + ' — run: node server/scripts/mangafire-signer.mjs --repair',
    );
  }

  // Same chunk (or a file from before the chunk marker existed): rebuild the
  // module from the manifest's chunks and compare the exact text.
  const polyRes = await fetchViaSite(fetchImpl, siteOrigin, current.url);
  if (polyRes.status !== 200) throw new Error(`${current.chunk} answered HTTP ${polyRes.status} through the website Worker`);
  const imp = /^import\s*\{[^}]*\}\s*from\s*["']([^"']+)["']/.exec(polyRes.text);
  if (!imp) throw new Error(`${current.chunk} has no runtime import — chunk layout changed`);
  const runtimeUrl = new URL(imp[1], current.url).href;
  const rtRes = await fetchViaSite(fetchImpl, siteOrigin, runtimeUrl);
  if (rtRes.status !== 200) {
    throw new Error(`${runtimeUrl.split('/').pop()} answered HTTP ${rtRes.status} through the website Worker`);
  }
  const built = buildVendored(rtRes.text, polyRes.text, build, vendoredChunk ? current.chunk : null);
  if (built.text !== vendor) {
    throw new Error(
      `the vendored signer does not match the chunks of the current web build (${current.chunk})`
      + ' — run: node server/scripts/mangafire-signer.mjs --repair',
    );
  }
  return {
    ok: true,
    chunk: current.chunk,
    detail: `chunk=${current.chunk} · build=${build ?? 'unknown'} · vendored signer matches the current web build (live API not reachable from this network)`,
  };
}

// ------------------------------------------------------------------- the repair

/** Fetch the home page and the current signer chunks it names. */
export async function fetchSignerSources({ fetchImpl = fetch, log = () => {} } = {}) {
  const homeRes = await fetchImpl(ORIGIN + '/', {
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!homeRes.ok) throw new Error(`mangafire.to home page -> HTTP ${homeRes.status}`);
  const html = await homeRes.text();
  const { build, polyfillUrl } = parseHome(html);
  log(`site build ${build ?? '(no __build)'}, signer ${polyfillUrl}`);

  const polyRes = await fetchImpl(polyfillUrl, {
    headers: { 'user-agent': UA, referer: ORIGIN + '/' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!polyRes.ok) throw new Error(`${polyfillUrl} -> HTTP ${polyRes.status}`);
  const polyfillSource = await polyRes.text();

  const imp = /^import\s*\{[^}]*\}\s*from\s*["']([^"']+)["']/.exec(polyfillSource);
  if (!imp) throw new Error('polyfill chunk has no runtime import — layout changed');
  const runtimeUrl = new URL(imp[1], polyfillUrl).href;
  const rtRes = await fetchImpl(runtimeUrl, {
    headers: { 'user-agent': UA, referer: ORIGIN + '/' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!rtRes.ok) throw new Error(`${runtimeUrl} -> HTTP ${rtRes.status}`);
  const runtimeSource = await rtRes.text();

  return { build, polyfillUrl, runtimeUrl, polyfillSource, runtimeSource };
}

/** Check a candidate module from a temp file, before it can replace anything. */
export async function validateCandidate(text, { fetchImpl = fetch } = {}) {
  const tmp = path.join(
    os.tmpdir(),
    `sekai-mangafire-signer-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`,
  );
  fs.writeFileSync(tmp, text);
  try {
    return await checkSigner(tmp, { fetchImpl });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Fetch the live chunks, build the vendored module, verify it before writing,
 * write the two copies and verify the written file once more.
 */
export async function repair({ repo = REPO, log = () => {}, fetchImpl = fetch } = {}) {
  const sources = await fetchSignerSources({ fetchImpl, log });
  const chunk = sources.polyfillUrl.split('/').pop();
  const built = buildVendored(sources.runtimeSource, sources.polyfillSource, sources.build, chunk);
  log(`built candidate (runtime import ${built.runtimeImport}, exports ${built.exports.join(', ')})`);

  const candidate = await validateCandidate(built.text, { fetchImpl });
  if (!candidate.ok) {
    throw new Error(`the freshly vendored signer does not pass the check: ${candidate.reason}`);
  }
  log(`candidate OK — HTTP ${candidate.status}, build ${candidate.build ?? 'unknown'}, first title "${candidate.first}"`);

  for (const rel of TARGETS) {
    const file = path.join(repo, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, built.text);
    log(`wrote ${rel} (${Buffer.byteLength(built.text)} bytes)`);
  }

  const final = await checkSigner(path.join(repo, TARGETS[0]), { fetchImpl });
  if (!final.ok) throw new Error(`the repaired signer still fails the check: ${final.reason}`);
  return { ...final, siteBuild: sources.build, files: TARGETS };
}

// ----------------------------------------------------------------------- cli

function usage() {
  console.log(`usage: node server/scripts/mangafire-signer.mjs [--check | --repair] [--browser]

  (no flag)   check the vendored signer; if it is broken, repair it from the live site
  --check     only check; exit 1 when broken, change nothing
  --repair    re-vendor from the live site even when the check passes
  --browser   open mangafire.to in a real Chrome (headed; under xvfb in CI) and do
              the requests from inside that page, for a network Cloudflare challenges
  --help      show this text`);
}

async function run({ checkOnly, force, fetchImpl, siteFile }) {
  console.log(`mangafire-signer: checking ${TARGETS[0]} ...`);
  const first = await checkSigner(siteFile, { fetchImpl });
  if (first.ok) {
    console.log(
      `mangafire-signer: OK — HTTP ${first.status}, build ${first.build ?? 'unknown'}, first title "${first.first}"`,
    );
    if (!force) return;
    console.log('mangafire-signer: --repair given — re-vendoring from the live site ...');
  } else {
    console.log(`mangafire-signer: BROKEN — ${first.reason}`);
    if (checkOnly) {
      process.exitCode = 1;
      return;
    }
    if (first.network) {
      console.error('mangafire-signer: the request to mangafire.to failed; cannot check or repair without the network');
      process.exitCode = 1;
      return;
    }
    console.log('mangafire-signer: repairing from the live site ...');
  }

  try {
    const result = await repair({ fetchImpl, log: (m) => console.log('mangafire-signer: ' + m) });
    console.log(
      `mangafire-signer: repaired — now HTTP ${result.status}, build ${result.build ?? 'unknown'}, first title "${result.first}"`,
    );
    console.log(
      `mangafire-signer: site build ${result.siteBuild ?? 'unknown'}; wrote ${result.files.join(', ')}`,
    );
  } catch (e) {
    console.error(`mangafire-signer: repair failed — ${e?.message ?? e}`);
    process.exitCode = 1;
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    usage();
    return;
  }
  const checkOnly = args.has('--check');
  const force = args.has('--repair');
  const browser = args.has('--browser');
  const siteFile = path.join(REPO, TARGETS[0]);

  let page = null;
  if (browser) {
    console.log('mangafire-signer: opening mangafire.to in a browser ...');
    page = await openBrowserPage();
  }
  try {
    await run({ checkOnly, force, fetchImpl: page ? page.fetchImpl : fetch, siteFile });
  } finally {
    if (page) await page.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`mangafire-signer: ${e?.message ?? e}`);
    process.exitCode = 1;
  });
}
