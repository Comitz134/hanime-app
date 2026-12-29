// api/[...path].js — Vercel Function for the site's /api routes.
//
// Vercel serves the files in public/ as static files and runs this Node
// function for /api/*. The routes live in ../worker.js, which is Web-standard
// code (Request in, Response out, no Node APIs); this file only converts
// between Node's request/response objects and that interface. Non-/api paths
// never reach here: vercel.json rewrites them to /index.html for the SPA
// router after the static files are checked.

import worker from '../worker.js';

const DROP_HEADERS = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive',
  'upgrade', 'expect', 'te',
]);

function requestUrl(req) {
  const raw = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const host = String(Array.isArray(raw) ? raw[0] : raw).split(',')[0].trim();
  const protoRaw = req.headers['x-forwarded-proto'];
  const proto = (typeof protoRaw === 'string' && protoRaw.split(',')[0].trim())
    || (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http' : 'https');
  return new URL(req.url || '/', `${proto}://${host}`);
}

function toHeaders(raw) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw || {})) {
    if (value === undefined || DROP_HEADERS.has(name.toLowerCase())) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, String(item));
    } else {
      headers.set(name, String(value));
    }
  }
  return headers;
}

async function requestBody(req, method) {
  if (method === 'GET' || method === 'HEAD') return undefined;
  const body = req.body;
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return Buffer.from(body);
  // Vercel's Node runtime parses JSON bodies before the handler runs.
  if (body && typeof body === 'object') return Buffer.from(JSON.stringify(body));
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

export default async function handler(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  let response;
  try {
    const body = await requestBody(req, method);
    const request = new Request(requestUrl(req), {
      method,
      headers: toHeaders(req.headers),
      ...(body !== undefined ? { body } : {}),
    });
    const env = {
      ...process.env,
      // Non-/api paths are served by Vercel itself; the worker's fallback is
      // never the answer to a request that reaches this function.
      ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
    };
    response = await worker.fetch(request, env);
  } catch (err) {
    response = new Response(
      JSON.stringify({ error: 'upstream_error', message: String(err?.message ?? err) }),
      { status: 500, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } },
    );
  }

  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name.toLowerCase() === 'set-cookie') continue;
    res.setHeader(name, value);
  }
  const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  if (cookies.length) res.setHeader('set-cookie', cookies);

  if (method === 'HEAD' || response.status === 204 || response.status === 304) {
    res.end();
    return;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  res.setHeader('content-length', String(buffer.length));
  res.end(buffer);
}
