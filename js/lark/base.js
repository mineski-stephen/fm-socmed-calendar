/* ============================================================================
   lark/base.js — Lark Base (Bitable) reads and writes, and cell values.

   Reads: records/search, 500 a page, no view, 120 ms between pages, at most
   200 pages, and NEVER a partial result - a list cut short looks like missing
   rows and leads to duplicate creates, so it throws instead. Single rows come
   from records/batch_get, never GET records/{id} (which returns numbers as
   text and dates in display formats).

   Writes go through call() without `read`, so they are never retried.

   The cell helpers are pure: no DOM, no network.
   ========================================================================== */

import { LARK } from '../config.js';
import { call } from './net.js';
import { LarkError } from './errors.js';

const api = (path) => `${LARK.api}/bitable/v1/apps/${path}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_PAGES = 200;

/* ------------------------------- schema ----------------------------------- */

export const FIELD_TYPES = {
  text: 1, number: 2, select: 3, multi: 4, date: 5, checkbox: 7, person: 11,
  phone: 13, url: 15, attachment: 17, link: 18, lookup: 19, formula: 20,
  duplex: 21, location: 22, created: 1001, modified: 1002, createdBy: 1003,
  modifiedBy: 1004, autoNumber: 1005,
};
export const TYPE_NAMES = Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, v]) => [v, k]));
/** Types Lark computes; they are read, never written. */
export const COMPUTED = new Set([19, 20, 1001, 1002, 1003, 1004, 1005]);

/** Every table in the Base: [{ table_id, name }]. */
export async function listTables(app, token) {
  const out = [];
  let pageToken = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ page_size: '100' });
    if (pageToken) q.set('page_token', pageToken);
    const j = await call('GET', api(`${app}/tables?${q}`), { token, read: true });
    out.push(...(j.data?.items || []));
    if (!j.data?.has_more) return out;
    pageToken = j.data.page_token;
    if (!pageToken) break;
  }
  throw new LarkError('the table list was cut short', { code: -1 });
}

/** Every column of a table: [{ field_id, field_name, type, property, is_primary }]. */
export async function listFields(app, table, token) {
  const out = [];
  let pageToken = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ page_size: '100' });
    if (pageToken) q.set('page_token', pageToken);
    const j = await call('GET', api(`${app}/tables/${table}/fields?${q}`), { token, read: true });
    out.push(...(j.data?.items || []));
    if (!j.data?.has_more) return out;
    pageToken = j.data.page_token;
    if (!pageToken) break;
  }
  throw new LarkError('the column list was cut short', { code: -1 });
}

/**
 * Every record of a table.
 * @param {string[]} fields  column names to request (only ones that exist)
 * @param {Function} onPage  (readSoFar, total) for progress
 */
export async function searchAll(app, table, token, { fields = null, onPage = null } = {}) {
  const out = [];
  let pageToken = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ page_size: '500' });
    if (pageToken) q.set('page_token', pageToken);
    const body = { automatic_fields: false };
    // Past 50 names Lark refuses the list; asking for everything is the same read.
    if (fields && fields.length && fields.length <= 50) body.field_names = fields;
    const j = await call('POST', api(`${app}/tables/${table}/records/search?${q}`), { token, body, read: true });
    out.push(...(j.data?.items || []));
    if (onPage) onPage(out.length, j.data?.total ?? out.length);
    if (!j.data?.has_more) return out;
    pageToken = j.data.page_token;
    if (!pageToken) break;
    await sleep(120);
  }
  throw new LarkError('the list of rows was cut short', { code: -1 });
}

/** Rows by id, in the order asked. A missing row throws with notFound. */
export async function batchGet(app, table, token, ids) {
  if (!ids.length) return [];
  const j = await call('POST', api(`${app}/tables/${table}/records/batch_get`), {
    token, read: true,
    body: { record_ids: ids, automatic_fields: false, with_shared_url: false },
  });
  const byId = new Map((j.data?.records || []).map((r) => [r.record_id, r]));
  const absent = j.data?.absent_record_ids || [];
  return ids.map((id) => {
    const r = byId.get(id);
    if (!r || absent.includes(id)) {
      throw new LarkError('row not found', { notFound: true, code: 1254043 });
    }
    return r;
  });
}

/** One new row. A create that returns no record is uncertain. */
export async function createRecord(app, table, token, fields, clientToken) {
  const q = clientToken ? `?client_token=${encodeURIComponent(clientToken)}` : '';
  const j = await call('POST', api(`${app}/tables/${table}/records${q}`), { token, body: { fields } });
  const rec = j.data?.record;
  if (!rec?.record_id) throw new LarkError('no record came back', { uncertain: true });
  return rec;
}

/** Up to 500 new rows at once. */
export async function batchCreate(app, table, token, rows, clientToken) {
  const q = clientToken ? `?client_token=${encodeURIComponent(clientToken)}` : '';
  const j = await call('POST', api(`${app}/tables/${table}/records/batch_create${q}`), {
    token, body: { records: rows.map((fields) => ({ fields })) },
  });
  const recs = j.data?.records || [];
  if (recs.length !== rows.length) {
    throw new LarkError(`asked for ${rows.length} rows, Lark returned ${recs.length}`, { uncertain: true });
  }
  return recs;
}

/** Change cells on existing rows: [{ record_id, fields }]. */
export async function batchUpdate(app, table, token, records) {
  const j = await call('POST', api(`${app}/tables/${table}/records/batch_update`), {
    token, body: { records },
  });
  return j.data?.records || [];
}

export async function batchDelete(app, table, token, ids) {
  const j = await call('POST', api(`${app}/tables/${table}/records/batch_delete`), {
    token, body: { records: ids },
  });
  return j.data?.records || [];
}

/* ------------------------- structure (setup only) ------------------------- */

export async function createTable(app, token, name, fields) {
  const j = await call('POST', api(`${app}/tables`), {
    token, body: { table: { name, default_view_name: 'Grid', fields } },
  });
  return j.data;   // { table_id, default_view_id, field_id_list }
}

export async function renameTable(app, table, token, name) {
  return call('PATCH', api(`${app}/tables/${table}`), { token, body: { name } });
}

export async function createField(app, table, token, field) {
  const j = await call('POST', api(`${app}/tables/${table}/fields`), { token, body: field });
  return j.data?.field;
}

export async function updateField(app, table, token, fieldId, field) {
  const j = await call('PUT', api(`${app}/tables/${table}/fields/${fieldId}`), { token, body: field });
  return j.data?.field;
}

/* ------------------------------- links ------------------------------------ */

/** A Lark web link to a table (and a row, when given). */
export function tableLink(app, table, recordId = '') {
  const q = new URLSearchParams({ table });
  if (recordId) q.set('record', recordId);
  return `${LARK.web}/base/${app}?${q}`;
}

/* ------------------------------- cells ------------------------------------ */

/** Text out of any text-like cell: plain string, segments, links, people. */
export function plain(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    return v.map((s) => (s && typeof s === 'object')
      ? (s.text ?? s.name ?? s.link ?? s.en_name ?? '')
      : String(s ?? '')).join('');
  }
  if (typeof v === 'object') {
    if (Array.isArray(v.value)) return plain(v.value);   // lookups and formulas
    return v.text ?? v.link ?? v.name ?? '';
  }
  return String(v);
}

/** Text with Windows line endings normalised and the ends trimmed. */
export const clean = (v) => plain(v).replace(/\r\n?/g, '\n').trim();

/** A number out of a number cell, a formula or a lookup; null when blank. */
export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (Array.isArray(v)) return v.length ? num(v[0]) : null;
  if (typeof v === 'object' && Array.isArray(v.value)) return num(v.value[0]);
  const n = Number(String(plain(v)).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) && String(plain(v)).trim() !== '' ? n : null;
}

/** Names out of a select cell (single or multi). */
export function names(v) {
  if (v === null || v === undefined || v === '') return [];
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : plain(x))).filter(Boolean);
  if (typeof v === 'object' && Array.isArray(v.value)) return names(v.value);
  return [plain(v)].filter(Boolean);
}

const OFFSET_MS = () => (LARK.tzOffsetMinutes || 0) * 60000;

/** 'YYYY-MM-DD' for a date cell (a calendar day in the Base's zone), or ''. */
export function fromLarkDay(ms) {
  const n = num(ms);
  if (n === null) return '';
  return new Date(n + OFFSET_MS()).toISOString().slice(0, 10);
}

/** A date cell's value for 'YYYY-MM-DD': midnight of that day in the Base's zone. */
export function toLarkDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) - OFFSET_MS();
}

/**
 * The live option a value means, by its own name, or null. Never invents one:
 * writing a select value Lark doesn't have would quietly create an option.
 */
export function matchOption(value, options) {
  const want = String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!want) return null;
  const hit = (options || []).find((o) => String(o).trim().toLowerCase().replace(/\s+/g, ' ') === want);
  return hit ?? null;
}

/** Zero is not blank; empty text, lists and objects are. */
export function isBlank(v) {
  if (v === null || v === undefined) return true;
  if (typeof v === 'number' || typeof v === 'boolean') return false;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0 || v.every(isBlank);
  if (typeof v === 'object' && Array.isArray(v.value)) return isBlank(v.value);
  return plain(v).trim() === '';
}

/** A canonical form of a cell by column type, for comparing what was sent with what Lark has. */
export function canon(type, v) {
  switch (type) {
    case 'number': { const n = num(v); return n === null ? null : Math.round(n * 100) / 100; }
    case 'date': return fromLarkDay(v) || null;
    case 'select': return names(v)[0] || null;
    case 'multi': return names(v).slice().sort().join('\u0001') || null;
    case 'checkbox': return v === true;
    default: return clean(v) || null;
  }
}

export const sameCell = (type, a, b) => canon(type, a) === canon(type, b);
