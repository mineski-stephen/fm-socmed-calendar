/* ============================================================================
   lark/auth.js — Lark login (OAuth 2.0 + PKCE) and the session clock.

     1. "Log in with Lark" sends the browser to Lark's authorize page with a
        PKCE challenge and a random state, both kept in THIS tab's
        sessionStorage so a login finishes where it began.
     2. Lark sends the person back with ?code=…&state=…. The code leaves the
        address bar before anything is awaited, and is swapped for a token
        through the Lark proxy (which adds the app secret): once, 45 s.
     3. The token is kept by js/session.js, shared with every Mineski tool on
        this site, for about 2 hours. Lark gives no refresh token.

   The clock ticks every 20 s and on visibilitychange. Writes call
   ensureTime() first, and run inside track() so neither the clock nor another
   tab can end the session halfway through one.

   The page's own address is the redirect URL, so it must be registered on the
   Lark app, and its origin must be in the proxy's ALLOWED_ORIGINS.
   ========================================================================== */

import { APP, LARK } from '../config.js';
import { wakeLark, lark, viaProxy, setDeadTokenHandler } from './net.js';
import { describeLogin, Refused } from './errors.js';
import * as shared from '../session.js';

export const REDIRECT_URI = location.origin + location.pathname.replace(/index\.html?$/i, '');
const PENDING_KEY = `${APP.key}.auth.pending`;
const PENDING_MAX_MS = 10 * 60 * 1000;
const RETURN_TO = /^#[\w\-/%.=&,]*$/;

export const ENDED = 'Your login ended after about 2 hours. Log in again to keep going.';
export const ENDED_ELSEWHERE = 'Your login ended in another tab. Log in again to keep going.';
export const LOGGED_OUT = 'You’ve logged out of every Mineski tool in this browser. You’re still logged in to Lark itself.';

const TICK_MS = 20000;
const WARN_AT_MS = 5 * 60 * 1000;
export const LOW_AT_MS = 10 * 60 * 1000;

/* ------------------------------ the login --------------------------------- */

/** The login, if it has more than 30 s left, else null. */
export function currentToken() {
  const t = shared.readToken();
  return shared.isLive(t) ? t : null;
}
export const token = () => currentToken()?.access_token || '';
export const msLeft = () => { const t = shared.readToken(); return t ? Math.max(0, t.expires_at - Date.now()) : 0; };
export const endsAt = () => shared.readToken()?.expires_at || 0;
export const user = () => shared.readUser();

function recall(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}
function store(key, value) {
  try {
    if (value === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

function b64url(bytes) {
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Send the browser to Lark. `returnTo` (a #hash) is restored after login. */
export async function startLogin(returnTo = '') {
  if (!window.crypto || !crypto.subtle) {
    throw new Refused('Logging in needs https or http://127.0.0.1. Open the page from its normal address.');
  }
  // PKCE: the proxy adds the app secret for anyone, so the verifier is what
  // stops an intercepted login code being used by someone else.
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const back = RETURN_TO.test(returnTo || '') ? returnTo : '';
  if (!store(PENDING_KEY, { state, verifier, returnTo: back, createdAt: Date.now() })) {
    throw new Refused('This browser is blocking site storage, so the login can’t finish. Allow it for this site.');
  }
  const q = new URLSearchParams({
    client_id: LARK.appId, redirect_uri: REDIRECT_URI, scope: LARK.scopes, state,
    code_challenge: b64url(new Uint8Array(digest)), code_challenge_method: 'S256',
  });
  location.assign(`${LARK.authorize}?${q.toString().replace(/\+/g, '%20')}`);
}

/**
 * Handle Lark's redirect back. Resolves null when this page load isn't one,
 * else { ok, returnTo, message? }. The code leaves the address bar first.
 */
export async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return null;
  const pending = recall(PENDING_KEY);
  store(PENDING_KEY, undefined);
  const returnTo = RETURN_TO.test(pending?.returnTo || '') ? pending.returnTo : '';
  history.replaceState(null, '', location.pathname + returnTo);

  if (params.has('error')) {
    return {
      ok: false, returnTo,
      message: params.get('error') === 'access_denied'
        ? `Login cancelled. ${APP.name} needs your OK on Lark’s page to read and edit the Base.`
        : `Lark couldn’t log you in (${params.get('error_description') || params.get('error')}). Try again.`,
    };
  }
  if (!pending || pending.state !== params.get('state')) {
    return { ok: false, returnTo, message: 'That login started in another tab. Log in again here.' };
  }
  if (!(Date.now() - (Number(pending.createdAt) || 0) < PENDING_MAX_MS)) {
    return { ok: false, returnTo, message: 'That login took too long. Log in again.' };
  }
  try {
    if (!await wakeLark()) throw Object.assign(new Error('not answering'), { network: true });
    const j = await lark('POST', `${LARK.api}/authen/v2/oauth/token`, {
      body: {
        grant_type: 'authorization_code',
        client_id: LARK.appId,              // no client_secret: the proxy adds it
        code: params.get('code'),
        redirect_uri: REDIRECT_URI,
        code_verifier: pending.verifier,
      },
    });
    if (!j.access_token) throw new Error('Lark didn’t send a login back. Try again.');
    shared.writeUser(undefined);   // another account may be logging in: never keep the old name
    shared.writeToken({
      access_token: j.access_token, scope: j.scope || '',
      expires_at: Date.now() + (Number(j.expires_in) || 7200) * 1000,
    });
    lastToken = shared.readToken()?.access_token || '';
    return { ok: true, returnTo };
  } catch (err) {
    return { ok: false, returnTo, message: describeLogin(err) };
  }
}

/** The signed-in person, cached with the shared login. Null when unreadable. */
export async function loadUser() {
  const cached = shared.readUser();
  if (cached) return cached;
  const t = currentToken();
  if (!t) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (!await wakeLark()) return null;
      const j = await lark('GET', `${LARK.api}/authen/v1/user_info`, { token: t.access_token, timeout: 20000 });
      const u = j.data || {};
      const person = { name: u.name || u.en_name || '', avatar: u.avatar_thumb || u.avatar_url || '', email: u.email || '' };
      const now = currentToken();
      if (now && now.access_token === t.access_token) shared.writeUser(person);
      return person;
    } catch (err) {
      if (err.deadToken) return null;
    }
  }
  return null;
}

/**
 * Can this page log in from here? Checks the proxy lets this page use it, and
 * that this address is a registered redirect URL. Null when fine or unknown.
 */
export async function redirectProblem() {
  if (!/^https?:$/.test(location.protocol)) {
    return 'The page is open as a file, so Lark can’t send you back to it. Open it from its web address.';
  }
  if (!await wakeLark()) return null;
  const probe = `${LARK.api}/authen/v1/authorize?client_id=${encodeURIComponent(LARK.appId)}`
    + `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=${encodeURIComponent(LARK.scopes)}`;
  try {
    const res = await fetch(viaProxy(probe), { cache: 'no-store' });
    const html = await res.text();
    if (res.status === 403 && /origin not allowed/i.test(html)) {
      return `This address (${location.origin}) isn’t allowed to use the Lark connection yet, so logging in can’t finish. `
        + 'Ask the admin to add it to the Lark proxy’s allowed origins.';
    }
    const code = (html.match(/"code":\s*(\d+)/) || [])[1];
    if (code === '20029') {
      return `This address (${REDIRECT_URI}) isn’t registered on the Lark app, so login would stop on a Lark error page. `
        + 'Ask the admin to add it to the app’s Redirect URLs.';
    }
  } catch { /* can't tell; the button still works */ }
  return null;
}

/* ---------------------------- work in flight ------------------------------ */

let inFlight = 0;
let deferredEnd = null;

/** Run `work` (an async function) as a write: the session can't end under it. */
export async function track(work) {
  inFlight++;
  try {
    return await work();
  } finally {
    inFlight--;
    if (!inFlight && deferredEnd) {
      const d = deferredEnd;
      deferredEnd = null;
      end(d.message, d.opts);
    }
  }
}
export const busyWorking = () => inFlight > 0;

/** Throw a Refused when the login has less than `ms` left. */
export function ensureTime(ms = 60000) {
  if (msLeft() >= ms + 30000) return;
  throw new Refused('Your login is about to end, so this wasn’t sent.', 'Log in again, then try it.');
}

/* ------------------------------ the clock --------------------------------- */

const handlers = { end: new Set(), tick: new Set(), warn: new Set(), shared: new Set() };
export const onEnd = (fn) => { handlers.end.add(fn); return () => handlers.end.delete(fn); };
export const onTick = (fn) => { handlers.tick.add(fn); return () => handlers.tick.delete(fn); };
export const onWarn = (fn) => { handlers.warn.add(fn); return () => handlers.warn.delete(fn); };
export const onShared = (fn) => { handlers.shared.add(fn); return () => handlers.shared.delete(fn); };

let ended = false;
let warnedFor = 0;
let lastToken = shared.readToken()?.access_token || '';

/**
 * End the session in this tab. Waits for work in flight. Clears the shared
 * login unless it already went elsewhere.
 */
export function end(message = ENDED, opts = {}) {
  if (busyWorking()) { deferredEnd = { message, opts }; return; }
  if (ended) return;
  ended = true;
  if (!opts.elsewhere) shared.clear();
  lastToken = '';
  warnedFor = 0;
  handlers.end.forEach((fn) => fn(message, opts));
}

/** Log out of every Mineski tool in this browser (local only: Lark has no revoke). */
export function logout() {
  shared.clear();
  ended = false;
  end(LOGGED_OUT, { loggedOut: true, elsewhere: true });
}

/** Mark the session as live again (after a login in this tab). */
export function resumed() {
  ended = false;
  warnedFor = 0;
  lastToken = shared.readToken()?.access_token || '';
}

function tick() {
  const t = shared.readToken();
  if (!t) return;
  const left = t.expires_at - Date.now();
  if (left <= 30000) { end(ENDED); return; }
  handlers.tick.forEach((fn) => fn(left));
  if (left <= WARN_AT_MS && warnedFor !== t.expires_at) {
    warnedFor = t.expires_at;
    handlers.warn.forEach((fn) => fn(t.expires_at));
  }
}

let clockStarted = false;
export function startClock() {
  if (clockStarted) return;
  clockStarted = true;
  setInterval(tick, TICK_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  // Lark refused the token somewhere in this tab.
  setDeadTokenHandler(() => end(ENDED));

  // Another tab (of any Mineski tool) changed the login.
  shared.onChange((t) => {
    if (t && shared.isLive(t)) {
      const renewed = !!lastToken && t.access_token !== lastToken;
      const wasOut = !lastToken || ended;
      lastToken = t.access_token;
      ended = false;
      warnedFor = 0;
      if (wasOut || renewed) handlers.shared.forEach((fn) => fn({ renewed: !wasOut }));
      return;
    }
    if (!lastToken || ended) return;
    // Gone with time still on it: someone logged out, or Lark refused it there.
    end(ENDED_ELSEWHERE, { elsewhere: true });
  });
  tick();
}

/** "1h 42m" / "8m" for the pill. */
export function leftLabel(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m >= 60) return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  return `${m}m`;
}
