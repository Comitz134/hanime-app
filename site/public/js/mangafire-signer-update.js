// mangafire-signer-update.js — the website keeps its MangaFire signer current
// by itself.
//
// The signer chunk (polyfill-*.js) belongs to the site build: when
// mangafire.to ships a new build, old `vrf` tokens answer
//   403 {"message":"This page is out of date. Reload it.","code":"key_retired"}
// and every catalogue call fails until the signer is replaced.
//
// Their CDN publishes the build's manifest, readable across origins
// (access-control-allow-origin: *), and serves the chunks the same way, so
// the browser can fetch the current chunks itself, turn them into the same
// single vendored module the repo ships (buildVendored is the twin of
// server/scripts/mangafire-signer.mjs; a test keeps the two equal), check it
// against the live API and keep it in localStorage.
//
// The manifest is the one source a browser can read: mangafire.to's home page
// — where the repo script reads the chunk name from — sends no CORS header.

export const MANIFEST_URL = 'https://s.mfcdn.nl/build/mf24/manifest.json';
export const STORAGE_KEY = 'sekai.mf.signer.v1';

const FETCH_MS = 15000;

// ------------------------------------------------------------ pure transforms

const TRAILING_EXPORT_RE = /export\s*\{([^}]*)\}\s*;?\s*$/;

/** Parse the `{ local as exported, ... }` list of a trailing export statement. */
export function parseTrailingExport(source, what = 'chunk') {
  const m = TRAILING_EXPORT_RE.exec(String(source ?? ''));
  if (!m) throw new Error(`${what}: no trailing export{...} found — chunk layout changed`);
  return m[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((spec) => {
      const parts = spec.split(/\s+as\s+/);
      if (parts.length === 1) return { local: parts[0], exported: parts[0] };
      if (parts.length === 2) return { local: parts[0], exported: parts[1] };
      throw new Error(`${what}: cannot parse export "${spec}"`);
    });
}

// The anti-tamper probe that checks "Assignment to constant variable":
//   old shape: function X(){const v=0;try{v=1}catch(e){return e}return TypeError(...)}
//   new shape: function X(){try{(function v(){return v=1,v})()}catch(e){return e}return TypeError(...)}
// Both are replaced by the same TypeError the probe returns at run time.
const PROBE_RE =
  /([A-Za-z_$][\w$]*)\(\)\{(?:const ([A-Za-z_$][\w$]*)=0;try\{\2=1\}|try\{\(function ([A-Za-z_$][\w$]*)\(\)\{return \3=1,\3\}\)\(\)\})catch\(([A-Za-z_$][\w$]*)\)\{return \4\}return TypeError\(`Assignment to constant variable\.`\)\}/g;

/**
 * Turn the site's two chunks into the single vendored ES module. Same rules
 * as server/scripts/mangafire-signer.mjs:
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
 *
 * `build` is the polyfill chunk file name the bundle was built from; it is
 * written as a marker so a later visit can tell which chunk the signer in use
 * came from. `chunk`, when given, is written as a second marker (the repo
 * script records it too, and the canary reads it).
 */
export function buildVendored(runtimeSource, polyfillSource, build = null, chunk = null) {
  const runtime = String(runtimeSource ?? '');
  const polyfill = String(polyfillSource ?? '');

  const runtimeExports = parseTrailingExport(runtime, 'rolldown runtime');
  const runtimeN = runtimeExports.find((e) => e.exported === 'n');
  if (!runtimeN) throw new Error('rolldown runtime no longer exports `n` — chunk layout changed');
  const runtimeBody = runtime.replace(TRAILING_EXPORT_RE, `return { n: ${runtimeN.local} };`);

  const importMatch = /^import\s*\{([^}]*)\}\s*from\s*["']([^"']+)[\"'];?/.exec(polyfill);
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

  const header = `// mangafire-polyfill.js — vendored from mangafire.to in the browser (site build ${build ?? 'unknown'}).\n`;
  const marker = `${build ? `// site-build: ${build}\n` : ''}${chunk ? `// signer-chunk: ${chunk}\n` : ''}`;
  const text = `${header}${marker}const mfMod = (() => {\nconst __rt = (() => {\n${runtimeBody}\n})();\nconst e = __rt.n;\n${body}\n})();\n\nexport default mfMod;\n`;
  return { text, runtimeImport, exports: polyfillExports.map((e) => e.exported) };
}

// -------------------------------------------------------------- the live build

/**
 * The current signer chunk named by the build manifest, for example
 * `polyfill-mxwmvn0mCoA6Udqi.js`, and its absolute URL.
 */
export function findPolyfill(manifest) {
  const entries = manifest && typeof manifest === 'object' ? Object.values(manifest) : [];
  const entry =
    entries.find((e) => e && e.name === 'polyfill' && typeof e.file === 'string') ||
    entries.find((e) => e && typeof e.file === 'string' && /(^|\/)polyfill-[A-Za-z0-9_-]+\.js$/.test(e.file));
  if (!entry) throw new Error('the build manifest names no polyfill chunk');
  const file = entry.file;
  const chunk = file.split('/').pop();
  if (!/^polyfill-[A-Za-z0-9_-]+\.js$/.test(chunk)) throw new Error('unexpected signer chunk name: ' + file);
  return { chunk, url: new URL(file, MANIFEST_URL).href };
}

function deadline() {
  return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(FETCH_MS) : undefined;
}

/**
 * Fetch the build manifest and read the signer chunk from it. Cache-busted:
 * the CDN allows the manifest to be cached for four hours.
 */
export async function fetchManifestChunk(fetchImpl = fetch) {
  const url = MANIFEST_URL + (MANIFEST_URL.includes('?') ? '&' : '?') + 't=' + Date.now();
  const res = await fetchImpl(url, { cache: 'no-store', signal: deadline() });
  if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
  return findPolyfill(await res.json());
}

/** Download the polyfill chunk and the rolldown runtime it imports. */
export async function fetchChunks(polyfillUrl, fetchImpl = fetch) {
  const get = async (url) => {
    const res = await fetchImpl(url, { signal: deadline() });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return res.text();
  };
  const polyfillSource = await get(polyfillUrl);
  const imp = /^import\s*\{[^}]*\}\s*from\s*["']([^"']+)["']/.exec(polyfillSource);
  if (!imp) throw new Error('polyfill chunk has no runtime import — layout changed');
  const runtimeUrl = new URL(imp[1], polyfillUrl).href;
  const runtimeSource = await get(runtimeUrl);
  return { runtimeSource, polyfillSource, runtimeUrl };
}

// ------------------------------------------------------------- the browser side

/** Upstream's "this page is out of date": the token came from a retired build. */
export function isRetiredAnswer(text) {
  return /key_retired|out of date/i.test(String(text ?? ''));
}

/** A signer module that can sign and decode. */
export function usableSigner(s) {
  return !!s && typeof s.a === 'function' && typeof s.r === 'function';
}

/** Import a candidate bundle from its text (a blob URL, revoked right after). */
export async function importBundle(code) {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    const mod = await import(url);
    return mod && mod.default ? mod.default : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The signer kept by an earlier self-update: `{ build, code }`, or null. */
export function readStored(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    if (!rec || typeof rec.code !== 'string' || !rec.code || typeof rec.build !== 'string') return null;
    if (!/^polyfill-[A-Za-z0-9_-]+\.js$/.test(rec.build)) return null;
    return { build: rec.build, code: rec.code };
  } catch (e) {
    return null;
  }
}

/** Keep the signer for the next visit. False when storage is full or blocked. */
export function writeStored(storage, record) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...record, savedAt: Date.now() }));
    return true;
  } catch (e) {
    return false;
  }
}
