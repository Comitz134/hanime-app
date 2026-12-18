// account.js — the SEKAI account as this website sees it: the session, the
// requests that carry it, and the profiles of the account.
//
// The account is one Supabase project shared with the desktop window and the
// phone app. The project URL and the publishable key are public by design:
// they ship inside every client, and row-level security — not key secrecy — is
// what keeps one reader's library out of another's. No secret is ever here.
//
// The session lives in this browser's localStorage (`sekai:web:account:v1`),
// so a reader stays signed in across reloads. Nothing here runs without it.

const SUPABASE_URL = 'https://hijiurhppikjgammgdmg.supabase.co';
const SUPABASE_KEY = 'sb_publishable_nr-W-nQRbUEg7pJ3ipMUxA_fwqw6t5e';

const ACCOUNT_KEY = 'sekai:web:account:v1';
const PROFILES_KEY = 'sekai:web:profiles:v1';
const CLIENT_KEY = 'sekai:web:client:v1';
const RENEW_MARGIN_MS = 60_000;
const MAX_PROFILES = 4;

const AVATAR_COLORS = ['#3185F5', '#E8A91C', '#22D37C', '#EC70A9', '#8E24AA', '#FB8C00', '#1E88E5', '#43A047'];

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : fallback;
  } catch (e) {
    return fallback;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { /* an unwritable store leaves the session for this run only */ }
}

/* ------------------------------------------------------------------ session */

function loadSession() {
  const s = read(ACCOUNT_KEY, null);
  return s && s.access ? s : null;
}

let session = loadSession();

export const configured = () => !!(SUPABASE_URL && SUPABASE_KEY);
export const signedIn = () => !!session && !!session.access;
export const accountEmail = () => String((session && session.email) || '');

/** This install's own id in the account's delta logs, minted once. */
export function clientId() {
  let id = '';
  try { id = localStorage.getItem(CLIENT_KEY) || ''; } catch (e) { id = ''; }
  if (id) return id;
  const alphabet = 'abcdef0123456789';
  let tail = '';
  try {
    const buf = new Uint8Array(8);
    window.crypto.getRandomValues(buf);
    for (let i = 0; i < 8; i += 1) tail += alphabet[buf[i] % alphabet.length];
  } catch (e) {
    for (let i = 0; i < 8; i += 1) tail += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  id = `sekai-web-${tail}`;
  try { localStorage.setItem(CLIENT_KEY, id); } catch (e) { /* minted again next time */ }
  return id;
}

function reasonOf(status, text) {
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
  const detail = body && (body.error_description || body.msg || body.message || body.error);
  return String(detail || `HTTP ${status}`);
}

async function send(path, { method = 'GET', body, token, headers = {} } = {}) {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, text };
}

function sessionFrom(body, previous) {
  const access = body && body.access_token;
  if (!access) return null;
  const expiresIn = Number(body.expires_in);
  return {
    access,
    refresh: String((body && body.refresh_token) || (previous && previous.refresh) || ''),
    expiresAt: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 3600_000),
    email: String((body && body.user && body.user.email) || (previous && previous.email) || ''),
    userId: String((body && body.user && body.user.id) || (previous && previous.userId) || ''),
  };
}

async function renew() {
  if (!session || !session.refresh) return false;
  let result;
  try {
    result = await send('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: session.refresh },
    });
  } catch (e) {
    return false;
  }
  if (result.status >= 300) {
    session = null;
    write(ACCOUNT_KEY, null);
    fire('signedOut');
    return false;
  }
  let body = null;
  try { body = JSON.parse(result.text); } catch (e) { body = null; }
  const next = sessionFrom(body, session);
  if (!next) return false;
  session = next;
  write(ACCOUNT_KEY, session);
  return true;
}

/** Renew the session when it is about to lapse; true when there is one. */
export async function ensureFresh() {
  if (!signedIn()) return false;
  if (Date.now() > session.expiresAt - RENEW_MARGIN_MS) await renew();
  return signedIn();
}

async function authed(path, { body } = {}) {
  if (!signedIn()) throw new Error('not signed in');
  if (Date.now() > session.expiresAt - RENEW_MARGIN_MS) await renew();
  let result = await send(path, { method: 'POST', body, token: session && session.access });
  if (result.status === 401 && session) {
    if (await renew()) result = await send(path, { method: 'POST', body, token: session && session.access });
  }
  if (result.status >= 300) throw new Error(reasonOf(result.status, result.text));
  return result;
}

/** One of the account's own functions (`sync_*` in accounts/sql). */
export async function accountRpc(name, params) {
  const result = await authed(`/rest/v1/rpc/${name}`, { body: params || {} });
  try {
    return result.text ? JSON.parse(result.text) : null;
  } catch (e) {
    return null;
  }
}

/* --------------------------------------------------------------- auth flow */

export async function signIn(email, password) {
  if (!configured()) throw new Error('this build has no account backend');
  const result = await send('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  });
  if (result.status >= 300) throw new Error(reasonOf(result.status, result.text));
  let body = null;
  try { body = JSON.parse(result.text); } catch (e) { body = null; }
  const next = sessionFrom(body, null);
  if (!next) throw new Error('the server sent no session');
  session = next;
  write(ACCOUNT_KEY, session);
  await fire('signedIn');
  return session;
}

/**
 * Create an account and sign in when the project allows it. A project with
 * email confirmation on answers a user and no session; that is not a failure,
 * it is a confirmation waiting to be used.
 */
export async function signUp(email, password) {
  if (!configured()) throw new Error('this build has no account backend');
  const result = await send('/auth/v1/signup', { method: 'POST', body: { email, password } });
  if (result.status >= 300) throw new Error(reasonOf(result.status, result.text));
  let body = null;
  try { body = JSON.parse(result.text); } catch (e) { body = null; }
  const next = sessionFrom(body, null);
  if (!next) return false;
  session = next;
  write(ACCOUNT_KEY, session);
  await fire('signedIn');
  return true;
}

export async function signOut() {
  const token = session && session.access;
  session = null;
  write(ACCOUNT_KEY, null);
  write(PROFILES_KEY, null);
  profilesCache = [];
  await fire('signedOut');
  if (token) {
    try { await send('/auth/v1/logout', { method: 'POST', token }); } catch (e) { /* already gone */ }
  }
}

/* ----------------------------------------------------------------- profiles */

function normalizeProfile(row) {
  const index = Math.max(1, Number(row && row.profile_index) || 1);
  return {
    id: String((row && row.id) || ''),
    profile_index: index,
    name: String((row && row.name) || `Profile ${index}`),
    avatar_color_hex: String((row && row.avatar_color_hex) || AVATAR_COLORS[(index - 1) % AVATAR_COLORS.length]),
    avatar_id: (row && row.avatar_id) || null,
    avatar_url: (row && row.avatar_url) || null,
    profile_background_id: (row && row.profile_background_id) || null,
    profile_background_url: (row && row.profile_background_url) || null,
    uses_primary_addons: !!(row && row.uses_primary_addons),
    uses_primary_plugins: !!(row && row.uses_primary_plugins),
  };
}

const SIGNED_OUT_PROFILE = {
  id: '', profile_index: 1, name: 'Profile 1', avatar_color_hex: '#3185F5',
  avatar_id: null, avatar_url: null, profile_background_id: null, profile_background_url: null,
  uses_primary_addons: false, uses_primary_plugins: false,
};

let profilesCache = Array.isArray(read(PROFILES_KEY, null)) ? read(PROFILES_KEY, null).map(normalizeProfile) : [];

/** Profiles of the signed-in account, cached in localStorage for offline UI. */
export function profiles() {
  if (!signedIn()) return [SIGNED_OUT_PROFILE];
  if (!profilesCache.length) return [SIGNED_OUT_PROFILE];
  return profilesCache.slice().sort((a, b) => a.profile_index - b.profile_index);
}

export function activeProfile() {
  const id = Number(read('sekai:web:profile:v1', {}).id) || 1;
  const list = profiles();
  return list.find((p) => p.profile_index === id) || list[0] || SIGNED_OUT_PROFILE;
}

export async function loadProfiles() {
  if (!signedIn()) return profiles();
  const rows = await accountRpc('sync_pull_profiles', {});
  const list = (Array.isArray(rows) ? rows : []).map(normalizeProfile).filter((p) => p.profile_index >= 1);
  if (list.length) {
    profilesCache = list;
    write(PROFILES_KEY, list);
    // A profile picked on this browser may have been removed in the window.
    const active = Number(read('sekai:web:profile:v1', {}).id) || 1;
    if (!list.some((p) => p.profile_index === active)) write('sekai:web:profile:v1', { id: list[0].profile_index });
  }
  return profiles();
}

async function pushProfiles(list) {
  const rows = list.map((p) => ({
    profile_index: p.profile_index,
    name: p.name,
    avatar_color_hex: p.avatar_color_hex,
    avatar_id: p.avatar_id,
    avatar_url: p.avatar_url,
    profile_background_id: p.profile_background_id,
    profile_background_url: p.profile_background_url,
    uses_primary_addons: !!p.uses_primary_addons,
    uses_primary_plugins: !!p.uses_primary_plugins,
  }));
  await accountRpc('sync_push_profiles', {
    p_client_max_profiles: MAX_PROFILES,
    p_profiles: rows,
    p_origin_client_id: clientId(),
  });
  await loadProfiles();
}

/** Add a profile (up to 4) and make it the active one. */
export async function createProfile(name) {
  if (!signedIn()) throw new Error('not signed in');
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Give the profile a name.');
  let list = profiles();
  if (list.length >= MAX_PROFILES) throw new Error(`An account can have up to ${MAX_PROFILES} profiles.`);
  const used = new Set(list.map((p) => p.profile_index));
  let index = 1;
  while (used.has(index) && index <= MAX_PROFILES) index += 1;
  if (index > MAX_PROFILES) throw new Error(`An account can have up to ${MAX_PROFILES} profiles.`);
  const next = normalizeProfile({
    profile_index: index, name: clean,
    avatar_color_hex: AVATAR_COLORS[(index - 1) % AVATAR_COLORS.length],
  });
  await pushProfiles([...list, next]);
  list = await loadProfiles();
  setActiveProfile(index);
  return index;
}

/** Rename a profile on the account. */
export async function renameProfile(index, name) {
  if (!signedIn()) throw new Error('not signed in');
  const clean = String(name || '').trim();
  if (!clean) throw new Error('Give the profile a name.');
  const list = profiles().map((p) => (p.profile_index === Number(index) ? { ...p, name: clean } : p));
  await pushProfiles(list);
}

/** Switch the local profile and announce it (account-sync listens). */
export function setActiveProfile(index) {
  const list = profiles();
  const found = list.find((p) => p.profile_index === Number(index)) || list[0];
  const next = found ? found.profile_index : 1;
  write('sekai:web:profile:v1', { id: next });
  try {
    window.dispatchEvent(new CustomEvent('sekai:profile'));
    window.dispatchEvent(new CustomEvent('sekai:profile-switch', { detail: { index: next } }));
  } catch (e) { /* no window */ }
  return next;
}

/** Plain words for an account error, so the card never shows JSON. */
export function plainReason(message) {
  const text = String(message || '');
  if (/invalid login credentials|invalid_grant|invalid email or password/i.test(text)) {
    return 'That email and password were not accepted.';
  }
  if (/email not confirmed/i.test(text)) {
    return "That account's email address has not been confirmed yet.";
  }
  if (/already registered|already been registered/i.test(text)) {
    return 'That email already has an account — sign in instead.';
  }
  if (/fetch|network|failed to fetch/i.test(text)) {
    return 'The account server could not be reached.';
  }
  return text || 'That did not work.';
}

/* ------------------------------------------------------------------ events */

const hooks = { signedIn: [], signedOut: [], sync: [], profile: [] };

export function onAccountEvent(kind, fn) {
  if (!hooks[kind] || typeof fn !== 'function') return;
  hooks[kind].push(fn);
}

export function fire(kind) {
  try {
    window.dispatchEvent(new CustomEvent('sekai:account', { detail: { kind } }));
  } catch (e) { /* no window */ }
  const results = (hooks[kind] || []).map((fn) => {
    try {
      return Promise.resolve(fn());
    } catch (e) {
      return Promise.reject(e);
    }
  });
  return Promise.allSettled(results);
}
