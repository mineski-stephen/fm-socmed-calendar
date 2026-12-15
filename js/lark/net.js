/* ============================================================================
   lark/net.js — the connection to Lark, through the shared Lark proxy.

   - The proxy is woken before use: GET / until it answers with its own JSON
     ("lark-cors-proxy"), then checked for version and allowed headers. The
     Render backup sleeps when idle; Cloudflare never does, so it goes first.
   - Two instant network failures while online almost always mean an ad
     blocker; that is reported plainly with the host to allow.
   - call() is every Base request. Reads are retried once the proxy is awake;
     writes are NEVER retried. A write whose request may have landed (network
     error after sending, timeout, a non-JSON or 5xx answer) is `uncertain`,
     and the caller re-reads instead of guessing.
   - lark() is the login code exchange: once, 45 s, never retried.

   The token only ever travels in the Authorization header, never in a URL.
   ========================================================================== */

import { SERVICES } from '../config.js';
import { LarkError, DEAD_TOKEN_CODES, incompatible } from './errors.js';

const PING_TIMEOUT_MS = 20000;
const WAKE_BUDGET_MS = 180000;
const SLOW_AFTER_MS = 1200;
const BLOCKER_MS = 600;
const READ_TIMEOUT_MS = 60000;
const WRITE_TIMEOUT_MS = 120000;
const READ_RETRY_MS = [1500, 3000, 6000, 12000, 20000];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ''; } };

/** One status object: state is unset | unknown | waking | awake | down | blocked | outdated. */
function createService({ id, label, urls, def, freshMs }) {
  const status = { state: 'unknown', detail: '', version: '', info: {}, checkedAt: 0, backup: false };
  const listeners = new Set();
  const quickFails = new Map();
  const blocked = new Set();
  let active = 0, waking = null;
  const set = (patch) => { Object.assign(status, patch); listeners.forEach((fn) => fn(status)); };
  const list = () => (urls() || []).map((u) => String(u || '').replace(/\/+$/, '')).filter(Boolean);
  const current = () => { const l = list(); if (active >= l.length) active = 0; return l[active] || ''; };

  function noteFailure(u, startedAt) {
    if (performance.now() - startedAt < BLOCKER_MS && navigator.onLine !== false) {
      const n = (quickFails.get(u) || 0) + 1;
      quickFails.set(u, n);
      if (n >= 2) blocked.add(u);
    }
    return blocked.has(u);
  }

  async function check(u) {
    const started = performance.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PING_TIMEOUT_MS);
    try {
      const res = await fetch(`${u}/`, { cache: 'no-store', signal: ctl.signal });
      quickFails.set(u, 0);
      blocked.delete(u);
      if (res.status >= 400 && res.status < 500) return { r: 'stop', state: 'down', detail: `answered HTTP ${res.status}` };
      const info = res.ok && /json/.test(res.headers.get('content-type') || '')
        ? await res.json().catch(() => null) : null;
      if (!info) return { r: 'retry' };
      if (def.service && info.service !== def.service) {
        return { r: 'stop', state: 'down', detail: 'answered, but it isn’t the Lark proxy (check the address)' };
      }
      const problem = incompatible(info, def);
      return { r: 'ok', state: problem ? 'outdated' : 'awake', detail: problem, version: String(info.version || ''), info };
    } catch {
      return noteFailure(u, started)
        ? { r: 'stop', state: 'blocked', detail: 'blocked by this browser' } : { r: 'retry' };
    } finally {
      clearTimeout(timer);
    }
  }

  const svc = {
    id, label, status, def,
    url: current,
    host: () => hostOf(current()),
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    isFresh: () => status.state === 'awake' && Date.now() - status.checkedAt < freshMs,
    worked() {
      quickFails.set(current(), 0);
      blocked.delete(current());
      if (status.state !== 'awake' && status.state !== 'outdated') set({ state: 'awake', detail: '', checkedAt: Date.now() });
      else status.checkedAt = Date.now();
    },
    threw(startedAt) {
      if (noteFailure(current(), startedAt)) set({ state: 'blocked', detail: 'blocked by this browser' });
    },
    count: () => list().length,
    failover() {
      const l = list();
      if (l.length < 2) return false;
      active = (active + 1) % l.length;
      status.backup = active > 0;
      status.checkedAt = 0;
      return true;
    },
    wake({ force = false } = {}) {
      if (!list().length) { set({ state: 'unset', detail: '' }); return Promise.resolve(false); }
      if (!force && svc.isFresh()) return Promise.resolve(true);
      if (waking) return waking;
      waking = (async () => {
        const until = Date.now() + WAKE_BUDGET_MS;
        let wait = 2000;
        const slow = setTimeout(() => { if (status.state !== 'awake') set({ state: 'waking', detail: '' }); }, SLOW_AFTER_MS);
        try {
          for (;;) {
            const c = await check(current());
            if (c.r === 'ok') {
              set({ state: c.state, detail: c.detail, version: c.version, info: c.info, checkedAt: Date.now() });
              return c.state === 'awake';
            }
            if (c.r === 'stop') { set({ state: c.state, detail: c.detail }); return false; }
            if (Date.now() > until) { set({ state: 'down', detail: 'no answer for 3 minutes' }); return false; }
            set({ state: 'waking', detail: '' });
            await sleep(wait);
            wait = Math.min(wait * 1.6, 15000);
          }
        } finally {
          clearTimeout(slow);
          waking = null;
        }
      })();
      return waking;
    },
  };
  return svc;
}

export const larkService = createService({
  id: 'lark', label: 'Lark connection', def: SERVICES.lark, freshMs: 60000,
  urls: () => SERVICES.lark.urls,
});

/** Wake the Lark proxy, moving to the backup if the first is down. True when one is awake. */
export async function wakeLark() {
  for (let i = 0; i < larkService.count(); i++) {
    if (await larkService.wake()) return true;
    if (['outdated', 'blocked'].includes(larkService.status.state) || !larkService.failover()) return false;
  }
  return false;
}

export const viaProxy = (url) => `${larkService.url()}/proxy?url=${encodeURIComponent(url)}`;

/* ------------------------------ dead logins ------------------------------- */

let deadHandler = null;
/** fn() runs when Lark says the login is dead. The call still throws. */
export const setDeadTokenHandler = (fn) => { deadHandler = fn; };

/* ------------------------------- requests --------------------------------- */

async function ready() {
  if (larkService.isFresh()) return;
  if (await wakeLark()) return;
  const s = larkService.status;
  throw new LarkError(s.detail || 'not answering', {
    network: true, outdated: s.state === 'outdated', blocked: s.state === 'blocked',
  });
}

async function once(method, url, { token, body, read, timeout }) {
  await ready();
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const started = performance.now();
  let res, text;
  try {
    res = await fetch(viaProxy(url), {
      method, headers, cache: 'no-store', signal: ctl.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    text = await res.text();
    larkService.worked();
  } catch {
    const timedOut = ctl.signal.aborted;
    if (!timedOut) larkService.threw(started);
    const blocked = larkService.status.state === 'blocked';
    // The widest rule: unless the browser refused to send it at all, a
    // write that failed in flight may still have landed.
    throw new LarkError(timedOut ? 'timed out' : 'network error',
      { network: true, blocked, uncertain: !read && !blocked });
  } finally {
    clearTimeout(timer);
  }

  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }

  if (res.status === 403 && j && j.error === 'origin not allowed') {
    throw new LarkError('origin not allowed', { status: 403, origin: true, json: j });
  }
  if (!j || typeof j !== 'object') {
    throw new LarkError(`HTTP ${res.status}`, {
      status: res.status, raw: String(text || '').slice(0, 300),
      uncertain: !read && (res.status >= 500 || res.ok),
    });
  }
  const code = typeof j.code === 'number' ? j.code : 0;
  if (DEAD_TOKEN_CODES.has(code)) {
    if (deadHandler) deadHandler(code);
    throw new LarkError(j.msg || 'login ended', { status: res.status, code, json: j, deadToken: true });
  }
  if (code !== 0 || !res.ok) {
    throw new LarkError(j.msg || `HTTP ${res.status}`, {
      status: res.status, code, json: j,
      // A 5xx with no Lark code came from the proxy or a gateway, not from
      // Lark refusing the write - so it may have gone through.
      uncertain: !read && !code && res.status >= 500,
    });
  }
  return j;
}

/**
 * One Base request. `read: true` marks it safe to repeat.
 * Resolves Lark's JSON (code 0); throws LarkError.
 */
export async function call(method, url, { token = '', body, read = false, timeout } = {}) {
  const t = timeout ?? (read ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  if (!read) return once(method, url, { token, body, read, timeout: t });

  let rateLimited = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(method, url, { token, body, read, timeout: t });
    } catch (err) {
      if (err.deadToken || err.blocked || err.outdated || err.origin) throw err;
      const rate = err.code === 1254290 || err.code === 99991400;
      const transient = err.network || [502, 503, 504].includes(err.status);
      if (rate) { if (++rateLimited > 2) throw err; } else if (!transient) throw err;
      if (attempt >= READ_RETRY_MS.length) throw err;
      await sleep(READ_RETRY_MS[attempt]);
      if (transient && !await wakeLark()) throw err;
    }
  }
}

/**
 * The login code exchange (and the profile read). Never retried: a login code
 * works once. Resolves the JSON; throws LarkError.
 */
export async function lark(method, url, { token = '', body, timeout = 45000 } = {}) {
  await ready();
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res, text;
  try {
    res = await fetch(viaProxy(url), {
      method, headers, cache: 'no-store', signal: ctl.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    text = await res.text();
  } catch {
    throw new LarkError('network error', { network: true });
  } finally {
    clearTimeout(timer);
  }
  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (res.status === 403 && j && j.error === 'origin not allowed') {
    throw new LarkError('origin not allowed', { status: 403, origin: true, json: j });
  }
  const code = j && (typeof j.code === 'number' ? j.code : (j.error && typeof j.error.code === 'number' ? j.error.code : 0));
  if (!res.ok || code) {
    throw new LarkError((j && (j.error_description || j.msg)) || `HTTP ${res.status}`,
      { status: res.status, code: code || 0, json: j });
  }
  return j || {};
}
