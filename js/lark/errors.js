/* ============================================================================
   lark/errors.js — failures as facts (LarkError), and one plain sentence for
   each (describe). No DOM, no network: the words live here and nowhere else.

   Layered the way the systems design asks: network facts first (blocked,
   unreachable, outdated, uncertain), then the shared Lark code table, then
   anything this tool adds. An unknown code ends as "Lark said: <msg>
   (code n)" - never a bare number, and never developer instructions.
   ========================================================================== */

/** Lark codes meaning the login itself is dead. Shared across Mineski tools. */
export const DEAD_TOKEN_CODES = new Set([20005, 99991661, 99991663, 99991668, 99991671, 99991677]);

export class LarkError extends Error {
  /**
   * @param {string} message  what happened, for logs
   * @param {object} facts    network, status, code, json, raw, uncertain,
   *                          deadToken, blocked, outdated, origin, notFound
   */
  constructor(message, facts = {}) {
    super(message);
    this.name = 'LarkError';
    Object.assign(this, {
      network: false, status: 0, code: 0, json: null, raw: '',
      uncertain: false, deadToken: false, blocked: false, outdated: false,
      origin: false, notFound: false,
    }, facts);
  }
}

/** The person's own words for an action that was refused before it started. */
export class Refused extends Error {
  constructor(message, detail = '') {
    super(message);
    this.name = 'Refused';
    this.detail = detail;
  }
}

/** True when version `a` is at least `b` (dotted numbers; missing parts are 0). */
export function versionAtLeast(a, b) {
  const x = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return true;
}

/** Does what a service's GET / reported fit what the page needs? "" when it does. */
export function incompatible(info, def) {
  const version = String((info && info.version) || '');
  if (def.min && version && !versionAtLeast(version, def.min)) {
    return `v${version.replace(/^v/i, '')}, needs ${def.min}`;
  }
  const allowed = info && info.cors && Array.isArray(info.cors.allow_headers)
    ? info.cors.allow_headers.map((h) => String(h).toLowerCase()) : null;
  if (allowed) {
    const lacking = (def.headers || []).filter((h) => !allowed.includes(h.toLowerCase()));
    if (lacking.length) {
      return `${version ? `v${version.replace(/^v/i, '')}, ` : ''}doesn't allow ${lacking.join(', ')}`;
    }
  }
  return '';
}

const TOOL = 'The calendar';

/* The shared table (systems design 5.5). `t` is the table's title when known. */
const BY_CODE = {
  91403: () => 'Lark says your account can’t open or edit this Base. Ask its owner for edit access.',
  1254302: (t) => `Your account isn’t allowed to change ${t ? `the ${t} table` : 'this table'} (its permissions are restricted). Ask the Base owner.`,
  91402: () => `${TOOL} is pointed at a Base that doesn’t exist. Tell the tool owner.`,
  1254003: () => `${TOOL} is pointed at a Base that doesn’t exist. Tell the tool owner.`,
  1254040: () => `${TOOL} is pointed at a Base that doesn’t exist. Tell the tool owner.`,
  1254004: (t) => `${TOOL} is pointed at a table that doesn’t exist${t ? ` (${t})` : ''}. Tell the tool owner.`,
  1254041: (t) => `${TOOL} is pointed at a table that doesn’t exist${t ? ` (${t})` : ''}. Tell the tool owner.`,
  1254045: (t, err) => `A column ${TOOL.toLowerCase()} needs doesn’t exist${fieldFrom(err)}. Tell the tool owner.`,
  1254006: () => 'That row isn’t in Lark any more. The list refreshed.',
  1254043: () => 'That row isn’t in Lark any more. The list refreshed.',
  1254290: () => 'Lark is getting too many requests. Wait a moment and try again.',
  99991400: () => 'Lark is getting too many requests. Wait a moment and try again.',
  1254291: () => 'Someone else is changing this table right now. Try again in a moment.',
  99991679: (t, err) => `Your login is missing a permission ${TOOL.toLowerCase()} needs${scopesFrom(err)}. Log out, then log in again.`,
};
for (let c = 1254060; c <= 1254068; c++) {
  BY_CODE[c] = (t, err) => `Lark didn’t accept a value for a column (${(err && err.json && err.json.msg) || 'invalid value'}).`;
}

/** Every code the table above answers, for a coverage check. */
export const MAPPED_CODES = Object.keys(BY_CODE).map(Number);

function fieldFrom(err) {
  const msg = String((err && err.json && err.json.msg) || '');
  const m = msg.match(/field[_ ]?name[^A-Za-z0-9]*([^,;]+)/i) || msg.match(/"([^"]+)"/);
  return m ? `: ${m[1].trim()}` : '';
}

function scopesFrom(err) {
  const v = err && err.json && err.json.error && err.json.error.permission_violations;
  const list = Array.isArray(v) ? v.map((p) => p.subject).filter(Boolean) : [];
  return list.length ? ` (${list.join(', ')})` : '';
}

/**
 * One sentence for a failure.
 * @param {*} err
 * @param {object} o  { host, table, write }
 */
export function describe(err, o = {}) {
  if (!err) return 'Something went wrong. Try again.';
  if (err instanceof Refused) return err.message;
  if (err.origin) {
    return `This address (${location.origin}) isn’t allowed to use the Lark connection yet. Ask the admin to add it to the Lark proxy’s allowed origins.`;
  }
  if (err.blocked) {
    return `${TOOL} can’t reach its connection service. An ad blocker or privacy extension is probably blocking it. Allow ${o.host || 'the Lark proxy'} in your blocker (or pause it on this page), then reload.`;
  }
  if (err.outdated) {
    return `The connection service is out of date (${err.message}). Ask the admin to redeploy it.`;
  }
  if (err.uncertain) {
    return `${TOOL} couldn’t confirm the save. Refresh before trying again.`;
  }
  if (err.network) {
    return `${TOOL} can’t reach its connection service${o.host ? ` (${o.host})` : ''}. It may still be waking up; try again in a moment.`;
  }
  if (err.deadToken) return 'Your login ended. Log in again to keep going.';

  const code = Number(err.code) || 0;
  const said = BY_CODE[code];
  let text;
  if (said) text = said(o.table, err);
  else if (code) text = `Lark said: ${(err.json && err.json.msg) || err.message} (code ${code}).`;
  else if (err.status) text = `The connection service answered with an error (HTTP ${err.status}). Try again in a moment.`;
  else text = err.message || 'Something went wrong. Try again.';

  // A write Lark refused outright left nothing behind: say so, it is the
  // first thing the person wants to know.
  if (o.write && (code || err.status)) text = `Nothing was written. ${text}`;
  return text;
}

/* -------------------------------- login ---------------------------------- */

/** Messages for a failed code exchange (systems design 4.6). */
const LOGIN_BY_CODE = {
  20001: 'The connection service couldn’t complete the login. Try again; if it keeps happening, tell the admin.',
  20002: 'The connection service couldn’t complete the login. Try again; if it keeps happening, tell the admin.',
  20063: 'The connection service couldn’t complete the login. Try again; if it keeps happening, tell the admin.',
  20003: 'That login code expired or was already used. Log in again.',
  20004: 'That login code expired or was already used. Log in again.',
  20065: 'That login code expired or was already used. Log in again.',
  20049: 'The login check failed, probably because it started in another tab. Log in again here.',
  20071: 'Lark sent the login back to a different address. Log in again from this page.',
  20010: 'Your Lark account isn’t allowed to use this app yet. Ask the app admin to add you.',
};

export function describeLogin(err) {
  if (!err) return 'Logging in didn’t finish. Try again.';
  if (err.origin || err.blocked || err.network || err.outdated) return describe(err);
  if (err.json && err.json.error === 'not found') {
    return 'The connection service doesn’t support logging in yet. Ask the admin to update it.';
  }
  const code = Number(err.code) || 0;
  if (LOGIN_BY_CODE[code]) return LOGIN_BY_CODE[code];
  if (code === 20029) return 'This address isn’t registered on the Lark app.';
  const msg = err.json && (err.json.error_description || err.json.msg);
  return `Lark refused the login${msg ? ` (${msg})` : ''}. Try again.`;
}
