/* ============================================================================
   editor.js — edit, add and delete posts, straight into the Posts table.

   Every write takes the same careful path:

     Save (edit)  re-read the row, check that the cells being changed still
                  hold what the page showed when the dialog opened, write ONLY
                  those cells, then read the row back and compare.
     Save (new)   one client_token per new post, kept with the draft, so Save
                  pressed again after an unclear answer can't add the post
                  twice. Posts have no natural key (a project code or similar),
                  so that token is the only guard against a duplicate.
     Delete       two steps, then batch_delete.

   Nothing here retries a write on its own, and nothing writes a blank: an
   empty field is left out, and null is written only when someone clears a
   field that had a value. Unsaved work survives a re-login: an edit is kept in
   sessionStorage and a new post's draft (with its token) in localStorage, and
   both are offered back once the posts have loaded again.
   ========================================================================== */

import { BASE, APP } from './config.js';
import { state } from './state.js';
import { escapeHtml } from './utils.js';
import { partsFromKey, fmtLongDate } from './dates.js';
import { platformKeyOf, platformMeta, brandKeyOf, brandMeta, statusKeyOf, statusMeta } from './data.js';
import { SPECS } from './lark/tables.js';
import {
  batchGet, batchUpdate, createRecord, batchDelete,
  toLarkDay, fromLarkDay, clean, names, matchOption,
} from './lark/base.js';
import { tableId, larkLink } from './lark/store.js';
import { token, ensureTime, track, startLogin } from './lark/auth.js';
import { describe, Refused } from './lark/errors.js';
import { toast } from './render-shell.js';

const EDITS_KEY = `${APP.key}.edits`;      // sessionStorage: an edit in progress
const DRAFT_KEY = `${APP.key}.draft`;      // localStorage: a new post, with its client_token
const DRAFT_MAX_MS = 2 * 24 * 3600 * 1000;

/* ------------------------------- the form --------------------------------- */

/*
 * The record card: every field of a row in the Posts table, in five groups,
 * each with an editor that fits it. `links` fields also list the addresses in
 * them as links, so a post or a Drive folder opens from the card.
 */
const GROUPS = ['Post', 'Schedule', 'Content', 'Links and files', 'Notes'];
const FORM = [
  { name: 'Title', kind: 'text', group: 'Post', wide: true, placeholder: 'What the post is, in a few words' },
  { name: 'Brand', kind: 'select', group: 'Post', required: true },
  { name: 'Status', kind: 'select', group: 'Post' },
  { name: 'Platform', kind: 'multi', group: 'Post', wide: true },
  { name: 'Type of Post', kind: 'multi', group: 'Post', wide: true },
  { name: 'Posting Date', kind: 'date', group: 'Schedule', required: true },
  { name: 'Posting Time', kind: 'time', group: 'Schedule' },
  { name: 'Approval Deadline', kind: 'date', group: 'Schedule' },
  { name: 'Owner', kind: 'text', group: 'Schedule' },
  { name: 'Approval Deck', kind: 'checkbox', group: 'Schedule', wide: true, label: 'Included in the client approval deck' },
  { name: 'Description', kind: 'area', rows: 2, group: 'Content', wide: true },
  { name: 'Caption', kind: 'area', rows: 6, group: 'Content', wide: true },
  { name: 'Post Link', kind: 'area', rows: 2, group: 'Links and files', wide: true, links: true, hint: 'The live post. One link per line when it went out on several platforms.' },
  { name: 'Drive Link', kind: 'text', group: 'Links and files', wide: true, links: true, hint: 'The asset folder or file in Drive.' },
  { name: 'Drive Files', kind: 'area', rows: 2, group: 'Links and files', wide: true, links: true, hint: 'Drive links to the creative itself, one per line. The calendar draws these.' },
  { name: 'Files', kind: 'text', group: 'Links and files', wide: true, hint: 'File names, as the team writes them.' },
  { name: 'Notes', kind: 'area', rows: 3, group: 'Notes', wide: true },
];
const KIND = Object.fromEntries(FORM.map((f) => [f.name, f.kind]));

/* ---------------------------- value conversion ---------------------------- */

const TIME_RE = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp])?\.?\s*[Mm]?\.?\s*$/;

/** "5:00 PM" -> "17:00" for a time input; anything else is kept as typed. */
function timeIn(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  const m = TIME_RE.exec(t);
  if (!m) return t;
  let h = +m[1];
  const ap = (m[3] || '').toLowerCase();
  if (ap === 'a' && h === 12) h = 0;
  else if (ap === 'p' && h !== 12) h += 12;
  if (h > 23 || +m[2] > 59) return t;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** "17:00" -> "5:00 PM", the way the tracker writes times. */
function timeOut(value) {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return String(value).trim();
  const h = +m[1];
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A Lark cell as the form holds it. */
function fromCell(kind, v) {
  switch (kind) {
    case 'date': return fromLarkDay(v);
    case 'time': return timeIn(clean(v));
    case 'select': return names(v)[0] || '';
    case 'multi': return names(v);
    case 'checkbox': return v === true;
    default: return clean(v);
  }
}

const valuesFrom = (cells) => Object.fromEntries(FORM.map((f) => [f.name, fromCell(f.kind, cells?.[f.name])]));

const normText = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();

function same(kind, a, b) {
  switch (kind) {
    case 'multi': return [...(a || [])].sort().join('\u0001') === [...(b || [])].sort().join('\u0001');
    case 'checkbox': return !!a === !!b;
    default: return normText(a) === normText(b);
  }
}

const isEmpty = (kind, v) => (kind === 'multi' ? !(v || []).length : kind === 'checkbox' ? !v : !normText(v));

/** The form value as a Lark cell. Null means "clear it" and is only sent for a field someone emptied. */
function toCell(kind, value, options) {
  switch (kind) {
    case 'date': return value ? toLarkDay(value) : null;
    case 'time': return normText(value) ? timeOut(normText(value)) : null;
    case 'select': return value ? matchOption(value, options) : null;
    case 'multi': {
      const list = (value || []).map((v) => matchOption(v, options)).filter(Boolean);
      return list.length ? list : null;
    }
    case 'checkbox': return value === true;
    default: return normText(value) || null;
  }
}

/** How a value reads in a sentence. */
function shown(kind, v) {
  if (kind === 'multi') return (v || []).join(', ') || 'blank';
  if (kind === 'checkbox') return v ? 'ticked' : 'not ticked';
  if (kind === 'date' && v) { const p = partsFromKey(v); return p ? fmtLongDate(p) : v; }
  if (kind === 'time' && v) return timeOut(v);
  const t = normText(v);
  return t ? (t.length > 60 ? `${t.slice(0, 57)}…` : t) : 'blank';
}

/* -------------------------------- storage --------------------------------- */

function recall(area, key) {
  try { return JSON.parse(globalThis[`${area}Storage`].getItem(key)); } catch { return null; }
}
function store(area, key, value) {
  try {
    if (value === undefined) globalThis[`${area}Storage`].removeItem(key);
    else globalThis[`${area}Storage`].setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

/* --------------------------------- state ---------------------------------- */

/*
 * cur = {
 *   mode: 'edit' | 'new',
 *   recordId, title,          // edit only
 *   base,                     // what the page showed when the dialog opened
 *   values,                   // what the form holds now
 *   clientToken,              // new only, kept with the draft
 *   busy, confirmDelete, conflict, problem, note,
 * }
 */
let cur = null;
let dlg = null;
let hooks = { onSaved: () => {}, onCreated: () => {}, onDeleted: () => {} };

export function setEditorHooks(h) { hooks = { ...hooks, ...h }; }
export const editorOpen = () => !!(dlg && dlg.open);

const table = () => state.lark?.posts || null;
const columnOK = (name) => {
  const t = table();
  if (!t) return false;
  return !t.check.missing.includes(name) && !t.check.retyped.includes(name);
};
const optionsFor = (name) => table()?.check.options[name] || SPECS.posts.fields[name]?.options || [];

/* --------------------------------- open ----------------------------------- */

/** Open a post for editing. */
export function openEditor(post, { restored = null } = {}) {
  if (!post?.recordId || !table()) return;
  const base = restored?.base || valuesFrom(post.cells);
  cur = {
    mode: 'edit',
    recordId: post.recordId,
    title: post.title || post.desc || 'this post',
    cells: post.cells || {},
    base,
    values: restored?.values || structuredClone(base),
    note: restored ? 'Your unsaved changes were kept.' : '',
  };
  show();
}

/** Open an empty post, optionally on a day. */
export function openNew({ dateKey = '', restored = null } = {}) {
  if (!table()) return;
  const empty = valuesFrom({});
  if (dateKey && partsFromKey(dateKey)) empty['Posting Date'] = dateKey;
  cur = {
    mode: 'new',
    base: valuesFrom({}),
    values: restored?.values || empty,
    clientToken: restored?.clientToken || crypto.randomUUID(),
    note: restored ? 'Your unsaved new post was kept.' : '',
  };
  persist();
  show();
}

/** Offer back an edit or a draft that was open before a re-login or reload. */
export function restoreEditor() {
  if (editorOpen() || !table()) return;
  const e = recall('session', EDITS_KEY);
  if (e?.v === 1 && e.recordId) {
    const post = state.posts.find((p) => p.recordId === e.recordId);
    if (post) { openEditor(post, { restored: e }); return; }
    store('session', EDITS_KEY, undefined);
  }
  const d = recall('local', DRAFT_KEY);
  if (d?.v === 1 && d.clientToken && Date.now() - (Number(d.at) || 0) < DRAFT_MAX_MS) {
    openNew({ restored: d });
    return;
  }
  if (d) store('local', DRAFT_KEY, undefined);
}

/** Close the dialog. `keep` leaves the unsaved work in storage for after a re-login. */
export function closeEditor({ keep = false } = {}) {
  if (!keep) forgetWork();
  cur = null;
  if (dlg?.open) dlg.close();
  document.documentElement.classList.remove('modal-open');
}

/** Drop any saved edit or draft (Log out, a shared computer). */
export function forgetWork() {
  store('session', EDITS_KEY, undefined);
  store('local', DRAFT_KEY, undefined);
}

function persist() {
  if (!cur) return;
  if (cur.mode === 'edit') {
    if (changedNames().length) {
      store('session', EDITS_KEY, { v: 1, at: Date.now(), recordId: cur.recordId, base: cur.base, values: cur.values });
    } else {
      store('session', EDITS_KEY, undefined);
    }
  } else {
    store('local', DRAFT_KEY, { v: 1, at: Date.now(), clientToken: cur.clientToken, values: cur.values });
  }
}

/* -------------------------------- changes --------------------------------- */

const changedNames = () => (cur
  ? FORM.filter((f) => columnOK(f.name) && !same(f.kind, cur.values[f.name], cur.base[f.name])).map((f) => f.name)
  : []);

/** Select values that aren't options in Lark, in a field about to be written. */
function unknownValues(names_) {
  const out = [];
  for (const n of names_) {
    const kind = KIND[n];
    if (kind !== 'select' && kind !== 'multi') continue;
    const list = kind === 'multi' ? cur.values[n] : (cur.values[n] ? [cur.values[n]] : []);
    for (const v of list) if (!matchOption(v, optionsFor(n))) out.push(`“${v}” (${n})`);
  }
  return out;
}

/* --------------------------------- render --------------------------------- */

function ensureDialog() {
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.className = 'editor';
  dlg.setAttribute('aria-labelledby', 'ed-title');
  document.body.appendChild(dlg);

  dlg.addEventListener('input', onInput);
  dlg.addEventListener('change', onInput);
  dlg.addEventListener('click', onClick);
  dlg.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
  });
  // Escape: never lose typed work to a stray key press.
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (cur?.busy) return;
    if (dirty()) { cur.discarding = true; paint(); return; }
    closeEditor();
  });
  return dlg;
}

const dirty = () => !!cur && (cur.mode === 'edit'
  ? changedNames().length > 0
  : FORM.some((f) => !isEmpty(f.kind, cur.values[f.name]) && !(f.name === 'Posting Date' && cur.values[f.name] && Object.keys(cur.values).every((k) => k === 'Posting Date' || isEmpty(KIND[k], cur.values[k])))));

function show() {
  ensureDialog();
  paint();
  if (!dlg.open) dlg.showModal();
  document.documentElement.classList.add('modal-open');
  const first = dlg.querySelector(cur.mode === 'new' ? '[data-name="Title"]' : '.editor__x');
  first?.focus();
}

/** A value in full, for a field that can't be edited here. */
function readable(kind, v) {
  if (kind === 'checkbox') return v ? 'Ticked' : 'Not ticked';
  if (kind === 'multi') return (v || []).join(', ') || 'Empty';
  if (kind === 'date' && v) { const p = partsFromKey(v); return p ? fmtLongDate(p) : v; }
  if (kind === 'time' && v) return timeOut(v);
  return normText(v) || 'Empty';
}

/** The web addresses in a value, as links that open in a new tab. */
function linksHTML(v) {
  const urls = (String(v || '').match(/https?:\/\/[^\s<>"')]+/g) || []).slice(0, 6);
  const out = urls.map((u) => {
    let host = '';
    try { host = new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; }
    return `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(u)}">${escapeHtml(host)} ↗</a>`;
  }).filter(Boolean);
  return out.length ? `<div class="docf__links">${out.join('')}</div>` : '';
}

function controlHTML(f, id) {
  const v = cur.values[f.name];
  const dis = cur.busy ? ' disabled' : '';
  const attrs = `id="${id}" data-name="${escapeHtml(f.name)}"${dis}`;
  switch (f.kind) {
    case 'text':
      return `<input class="docf__input" type="text" ${attrs} value="${escapeHtml(v)}"
        ${f.placeholder ? `placeholder="${escapeHtml(f.placeholder)}"` : ''} autocomplete="off">`;
    case 'area':
      return `<textarea class="docf__input" rows="${f.rows || 3}" ${attrs}>${escapeHtml(v)}</textarea>`;
    case 'date':
      return `<input class="docf__input" type="date" ${attrs} value="${escapeHtml(v)}">`;
    case 'time': {
      // A time someone typed as words ("after the match") stays words.
      const isTime = !v || /^\d{2}:\d{2}$/.test(v);
      return `<input class="docf__input" type="${isTime ? 'time' : 'text'}" ${attrs} value="${escapeHtml(v)}">`;
    }
    case 'select': {
      const opts = optionsFor(f.name);
      const kept = v && !matchOption(v, opts)
        ? `<option value="${escapeHtml(v)}" selected>${escapeHtml(v)} (not an option in Lark)</option>` : '';
      return `<select class="docf__input" ${attrs}>
          <option value=""${v ? '' : ' selected'}>${f.required ? 'Choose…' : 'None'}</option>
          ${kept}
          ${opts.map((o) => `<option value="${escapeHtml(o)}"${o === v ? ' selected' : ''}>${escapeHtml(o)}</option>`).join('')}
        </select>`;
    }
    case 'multi': {
      const opts = optionsFor(f.name);
      const extra = (v || []).filter((x) => !matchOption(x, opts));
      const chip = (o, unknown = false) => {
        const on = (v || []).includes(o);
        const pk = f.name === 'Platform' ? platformKeyOf(o) : '';
        const icon = pk && platformMeta(pk).icon ? `<img src="${platformMeta(pk).icon}" alt="">` : '';
        return `<label class="edchip${unknown ? ' edchip--unknown' : ''}"
            ${unknown ? 'title="Not an option in Lark: untick it, or add the option in Lark first"' : ''}>
          <input type="checkbox" data-name="${escapeHtml(f.name)}" value="${escapeHtml(o)}"${on ? ' checked' : ''}${dis}>
          <span>${icon}${escapeHtml(o)}</span></label>`;
      };
      return `<div class="edchips" id="${id}" role="group" aria-labelledby="${id}-l">
          ${opts.map((o) => chip(o)).join('')}${extra.map((o) => chip(o, true)).join('')}</div>`;
    }
    case 'checkbox':
      return `<label class="edcheck"><input type="checkbox" ${attrs}${v ? ' checked' : ''}>
          <span>${escapeHtml(f.label || f.name)}</span></label>`;
    default:
      return '';
  }
}

/**
 * One field, as Polaris lays out a row: the column's name over its value.
 * A field someone changed is marked, with what Lark has under it; a column
 * the Posts table doesn't have (or has as another type) is shown locked.
 */
function fieldHTML(f) {
  const v = cur.values[f.name];
  const ok = columnOK(f.name);
  const id = `ed-${f.name.replace(/\W+/g, '-').toLowerCase()}`;
  const changed = cur.mode === 'edit' && ok && !same(f.kind, v, cur.base[f.name]);
  const cls = `docf${f.wide ? ' docf--wide' : ''}${changed ? ' is-change' : ''}${ok ? '' : ' is-locked'}`;
  const req = f.required ? '<span class="docf__req" title="Needed to place the post on the calendar">*</span>' : '';
  const tag = ok ? '' : '<span class="docf__tag">Fix in Lark</span>';
  const labelFor = f.kind === 'multi' || f.kind === 'checkbox' ? '' : ` for="${id}"`;
  const dt = `<dt class="docf__label"><label id="${id}-l"${labelFor}>${escapeHtml(f.name)}</label>${req}${tag}</dt>`;
  const hint = f.hint ? `<p class="docf__hint">${escapeHtml(f.hint)}</p>` : '';
  if (!ok) {
    return `<div class="${cls}" data-field="${escapeHtml(f.name)}">${dt}
        <dd class="docf__val docf__val--locked" title="The “${escapeHtml(f.name)}” column needs fixing in Lark before it can be changed here.">${escapeHtml(readable(f.kind, v))}</dd>
      </div>`;
  }
  const base = cur.base[f.name];
  const was = cur.mode === 'edit'
    ? `<p class="docf__was"${changed ? '' : ' hidden'}>Was: ${escapeHtml(isEmpty(f.kind, base) && f.kind !== 'checkbox' ? '(empty)' : readable(f.kind, base))}</p>` : '';
  return `<div class="${cls}" data-field="${escapeHtml(f.name)}">${dt}
      <dd class="docf__val">${controlHTML(f, id)}</dd>${was}${f.links ? linksHTML(v) : ''}${hint}
    </div>`;
}

/** The card's name: the Title, else the description's first line. */
function titleText() {
  const t = normText(cur.values.Title);
  if (t) return t;
  const d = normText(cur.values.Description).split('\n')[0];
  if (d) return d.length > 90 ? `${d.slice(0, 87)}…` : d;
  return cur.mode === 'new' ? 'New post' : 'Untitled post';
}

/** Under the name: brand, status, when it goes out, and the way to Lark. */
function metaHTML() {
  const v = cur.values;
  const bk = brandKeyOf(v.Brand);
  const b = bk ? brandMeta(bk) : null;
  const sm = v.Status ? statusMeta(statusKeyOf(v.Status)) : null;
  const p = partsFromKey(v['Posting Date']);
  const when = [p ? fmtLongDate(p) : '', normText(v['Posting Time']) ? timeOut(normText(v['Posting Time'])) : ''].filter(Boolean).join(' · ');
  return [
    b ? `<span class="rc__brand"><img src="${escapeHtml(b.avatar || '')}" alt="">${escapeHtml(b.label)}</span>` : '',
    v.Status ? `<span class="spill" style="--c:${sm?.hue || 'var(--st-unknown)'}">${escapeHtml(v.Status)}</span>` : '',
    when ? `<span class="rc__when">${escapeHtml(when)}</span>`
      : '<span class="rc__when rc__when--none">Pick a date and a brand to place it on the calendar</span>',
    cur.mode === 'edit' ? '<button type="button" class="rc__lark" data-ed="lark">Open in Lark ↗</button>' : '',
  ].join('');
}

/** Where the row came from, as Suppliers lists a record's details. Read-only. */
function recordHTML() {
  if (cur.mode !== 'edit') return '';
  const c = cur.cells || {};
  const src = clean(c.Source);
  const row = c['Source Row'] == null ? '' : String(c['Source Row']);
  return `<section class="rc__group">
      <h3 class="rc__subhead">Where it’s from</h3>
      <dl class="dlist">
        <div class="dlist__row"><dt>Source</dt><dd>${src ? escapeHtml(src) : 'Added on the calendar'}</dd></div>
        ${row ? `<div class="dlist__row"><dt>Sheet row</dt><dd>${escapeHtml(row)}</dd></div>` : ''}
        <div class="dlist__row"><dt>Lark record</dt><dd><button type="button" class="dcopy" data-ed="copy"
          data-copy="${escapeHtml(cur.recordId)}" title="Copy the record ID">${escapeHtml(cur.recordId)}</button></dd></div>
      </dl>
    </section>`;
}

function noticeHTML() {
  const parts = [];
  const t = table();
  const blocked = FORM.filter((f) => !columnOK(f.name)).map((f) => f.name);
  if (blocked.length) {
    parts.push(`<div class="ednote ednote--warn">These can’t be edited until the Posts table is fixed in Lark:
      ${escapeHtml(t.check.problems.filter((p) => blocked.some((b) => p.includes(`“${b}”`))).join(' '))}</div>`);
  }
  if (cur.note) parts.push(`<div class="ednote">${escapeHtml(cur.note)}</div>`);
  for (const f of FORM) {
    if (f.kind !== 'select') continue;
    const v = cur.base[f.name];
    if (cur.mode === 'edit' && v && !matchOption(v, optionsFor(f.name)) && same('select', cur.values[f.name], v)) {
      parts.push(`<div class="ednote">Note: ${escapeHtml(f.name)} “${escapeHtml(v)}” isn’t an option in Lark,
        so it stays as it is unless you pick another.</div>`);
    }
  }
  if (cur.problem) {
    parts.push(`<div class="ednote ednote--error" role="alert">
        <b>${escapeHtml(cur.problem.title)}</b>${cur.problem.detail ? ` ${escapeHtml(cur.problem.detail)}` : ''}
        ${cur.problem.relogin ? '<div class="ednote__actions"><button type="button" class="btn btn--primary" data-ed="relogin">Log in again</button></div>' : ''}
        ${cur.problem.link ? `<div class="ednote__actions"><a class="btn" href="${escapeHtml(cur.problem.link)}" target="_blank" rel="noopener noreferrer">Open in Lark ↗</a></div>` : ''}
      </div>`);
  }
  if (cur.conflict) {
    const list = cur.conflict.fields.map((n) => `${n}: you opened “${shown(KIND[n], cur.base[n])}”, Lark now has “${shown(KIND[n], cur.conflict.fresh[n])}”`);
    parts.push(`<div class="ednote ednote--warn" role="alert">
        <b>“${escapeHtml(cur.title)}” changed in Lark since you opened it. Nothing was written.</b>
        <ul>${list.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
        <div class="ednote__actions">
          <button type="button" class="btn" data-ed="reload">Reload it</button>
          <button type="button" class="btn btn--primary" data-ed="force">Save anyway</button>
        </div>
      </div>`);
  }
  if (cur.discarding) {
    parts.push(`<div class="ednote ednote--warn" role="alert"><b>Close without saving?</b>
        Your changes${cur.mode === 'new' ? ' to this new post' : ''} will be lost.
        <div class="ednote__actions">
          <button type="button" class="btn" data-ed="keep-editing">Keep editing</button>
          <button type="button" class="btn btn--danger" data-ed="discard">Discard changes</button>
        </div></div>`);
  }
  if (cur.confirmDelete) {
    parts.push(`<div class="ednote ednote--danger" role="alert">
        <b>Delete “${escapeHtml(cur.title)}”?</b> The row is removed from the Posts table in Lark for everyone.
        This page can’t bring it back.
        <div class="ednote__actions">
          <button type="button" class="btn" data-ed="keep">Keep it</button>
          <button type="button" class="btn btn--danger" data-ed="really-delete">Yes, delete it</button>
        </div></div>`);
  }
  return parts.join('');
}

function paint() {
  if (!cur || !dlg) return;
  const n = changedNames().length;
  const saveLabel = cur.busy === 'save' ? 'Saving…'
    : cur.mode === 'new' ? 'Add post'
    : n ? `Save ${n} change${n === 1 ? '' : 's'}` : 'Save';
  const keepFocus = document.activeElement && dlg.contains(document.activeElement)
    ? { name: document.activeElement.dataset.name, value: document.activeElement.value, type: document.activeElement.type,
        start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }
    : null;
  const keepScroll = dlg.querySelector('.rc__body')?.scrollTop || 0;

  dlg.innerHTML = `<div class="editor__box">
      <header class="rc__head">
        <div class="rc__heading">
          <p class="rc__kicker">Posts · ${cur.mode === 'new' ? 'New post' : 'Editing'}</p>
          <h2 class="rc__title" id="ed-title">${escapeHtml(titleText())}</h2>
          <div class="rc__meta">${metaHTML()}</div>
        </div>
        <button type="button" class="editor__x" data-ed="close" aria-label="Close" title="Close (Esc)"${cur.busy ? ' disabled' : ''}>✕</button>
      </header>
      <div class="editor__notices">${noticeHTML()}</div>
      <div class="rc__body">
        ${GROUPS.map((g) => `<section class="rc__group">
            <h3 class="rc__subhead">${escapeHtml(g)}</h3>
            <dl class="docf-grid">${FORM.filter((f) => f.group === g).map(fieldHTML).join('')}</dl>
          </section>`).join('')}
        ${recordHTML()}
      </div>
      <footer class="editor__foot">
        <div class="editor__meta">
          ${cur.mode === 'edit' ? `<button type="button" class="btn btn--dangerghost" data-ed="delete"${cur.busy ? ' disabled' : ''}>
              ${cur.busy === 'delete' ? 'Deleting…' : 'Delete post'}</button>` : ''}
          <span class="editor__src">${cur.mode === 'edit'
            ? 'Only the fields you change are written to Lark.' : 'Added to the Posts table in Lark.'}</span>
        </div>
        <div class="editor__btns">
          <button type="button" class="btn" data-ed="close"${cur.busy ? ' disabled' : ''}>Cancel</button>
          <button type="button" class="btn btn--primary" data-ed="save"${cur.busy || (cur.mode === 'edit' && !n) ? ' disabled' : ''}>${saveLabel}</button>
        </div>
      </footer>
    </div>`;

  const body = dlg.querySelector('.rc__body');
  if (body) body.scrollTop = keepScroll;
  if (keepFocus?.name) {
    const sel = keepFocus.type === 'checkbox'
      ? `[data-name="${CSS.escape(keepFocus.name)}"][value="${CSS.escape(keepFocus.value)}"]`
      : `[data-name="${CSS.escape(keepFocus.name)}"]`;
    const el = dlg.querySelector(sel);
    if (el) {
      el.focus({ preventScroll: true });
      try { if (keepFocus.start != null) el.setSelectionRange(keepFocus.start, keepFocus.end); } catch { /* not a text field */ }
    }
  }
}

/* -------------------------------- events ---------------------------------- */

function readField(name) {
  const kind = KIND[name];
  if (kind === 'multi') {
    return [...dlg.querySelectorAll(`input[type="checkbox"][data-name="${CSS.escape(name)}"]`)]
      .filter((x) => x.checked).map((x) => x.value);
  }
  const el = dlg.querySelector(`[data-name="${CSS.escape(name)}"]`);
  if (!el) return cur.values[name];
  return kind === 'checkbox' ? el.checked : el.value;
}

let paintTimer = 0;
function onInput(e) {
  const name = e.target?.dataset?.name;
  if (!cur || !name || !(name in KIND)) return;
  cur.values[name] = readField(name);
  cur.problem = null;
  cur.discarding = false;
  persist();
  // Typing doesn't redraw the card (that would fight the caret); the changed
  // marks, the heading and the Save label catch up a moment later.
  const field = e.target.closest('.docf');
  if (field && cur.mode === 'edit') {
    const ch = !same(KIND[name], cur.values[name], cur.base[name]);
    field.classList.toggle('is-change', ch);
    const was = field.querySelector('.docf__was');
    if (was) was.hidden = !ch;
  }
  if (field && e.type === 'change' && FORM.find((f) => f.name === name)?.links) {
    const old = field.querySelector('.docf__links');
    const html = linksHTML(cur.values[name]);
    if (old) old.outerHTML = html;
    else if (html) field.querySelector('.docf__val')?.insertAdjacentHTML('afterend', html);
  }
  clearTimeout(paintTimer);
  paintTimer = setTimeout(() => {
    if (!cur || !dlg?.open) return;
    const n = changedNames().length;
    const btn = dlg.querySelector('[data-ed="save"]');
    if (btn && !cur.busy) {
      btn.disabled = cur.mode === 'edit' && !n;
      btn.textContent = cur.mode === 'new' ? 'Add post' : n ? `Save ${n} change${n === 1 ? '' : 's'}` : 'Save';
    }
    const title = dlg.querySelector('.rc__title');
    if (title && (name === 'Title' || name === 'Description')) title.textContent = titleText();
    if (['Brand', 'Status', 'Posting Date', 'Posting Time'].includes(name)) {
      const meta = dlg.querySelector('.rc__meta');
      if (meta) meta.innerHTML = metaHTML();
    }
  }, 120);
}

async function onClick(e) {
  // A click on the dimmed page around the card closes it, like Close.
  if (e.target === dlg && cur && !cur.busy) {
    if (dirty()) { cur.discarding = true; paint(); return; }
    closeEditor();
    return;
  }
  const el = e.target.closest('[data-ed]');
  if (!el || !cur) return;
  const act = el.dataset.ed;
  e.preventDefault();
  switch (act) {
    case 'close':
      if (cur.busy) return;
      if (dirty()) { cur.discarding = true; paint(); return; }
      closeEditor();
      return;
    case 'keep-editing': cur.discarding = false; paint(); return;
    case 'discard': closeEditor(); return;
    case 'save': save(); return;
    case 'force': save({ force: true }); return;
    case 'reload': reloadFromConflict(); return;
    case 'delete': cur.confirmDelete = true; cur.problem = null; paint(); return;
    case 'keep': cur.confirmDelete = false; paint(); return;
    case 'really-delete': remove(); return;
    case 'relogin': startLogin(location.hash).catch((err) => { cur.problem = { title: describe(err) }; paint(); }); return;
    case 'lark': {
      const url = await larkLink('posts', cur.recordId);
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    case 'copy': {
      const text = el.dataset.copy || '';
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = false; }
      el.textContent = ok ? 'Copied' : 'Couldn’t copy: select it by hand';
      el.classList.toggle('is-copied', ok);
      setTimeout(() => { if (el.isConnected) { el.textContent = text; el.classList.remove('is-copied'); } }, 1400);
      return;
    }
    default:
  }
}

function setBusy(what) {
  cur.busy = what;
  paint();
}

function fail(err, { write = true } = {}) {
  if (!cur) return;
  cur.busy = false;
  if (err instanceof Refused) {
    cur.problem = { title: err.message, detail: err.detail || '', relogin: /log in again/i.test(err.detail || '') };
  } else if (err?.deadToken) {
    cur.problem = { title: 'Lark ended your login, so nothing was written.', detail: 'Log in again, then save.', relogin: true };
  } else {
    cur.problem = { title: describe(err, { write, table: 'Posts' }) };
  }
  paint();
}

/* --------------------------------- save ----------------------------------- */

function save(opts = {}) {
  if (!cur || cur.busy) return;
  cur.problem = null;
  cur.discarding = false;
  if (cur.mode === 'new') return saveNew();
  return saveEdit(opts);
}

function validate() {
  const missing = FORM.filter((f) => f.required && columnOK(f.name) && isEmpty(f.kind, cur.values[f.name])).map((f) => f.name);
  if (missing.length) {
    return `Pick ${missing.map((m) => (m === 'Posting Date' ? 'a posting date' : `a ${m.toLowerCase()}`)).join(' and ')}: the calendar places every post by them.`;
  }
  return '';
}

async function saveEdit({ force = false } = {}) {
  const changed = changedNames();
  if (!changed.length) { closeEditor(); return; }
  const why = validate();
  if (why) { cur.problem = { title: why }; paint(); return; }
  const unknown = unknownValues(changed);
  if (unknown.length) {
    cur.problem = { title: `${unknown.join(', ')} ${unknown.length === 1 ? 'isn’t an option' : 'aren’t options'} in Lark.`, detail: 'Untick it, or add the option in Lark first. Nothing was written.' };
    paint();
    return;
  }
  const mine = cur;
  try {
    ensureTime(60000);
  } catch (err) { fail(err); return; }
  setBusy('save');

  let outcome = null;
  try {
    outcome = await track(async () => {
      const app = BASE.app;
      const id = await tableId('posts');
      const [fresh] = await batchGet(app, id, token(), [mine.recordId]);
      const freshVals = valuesFrom(fresh.fields);
      if (!force) {
        const moved = changed.filter((n) => !same(KIND[n], freshVals[n], mine.base[n]));
        if (moved.length) return { conflict: { fields: moved, fresh: freshVals, freshCells: fresh.fields } };
      }
      const fields = {};
      for (const n of changed) fields[n] = toCell(KIND[n], mine.values[n], optionsFor(n));
      ensureTime(60000);
      try {
        await batchUpdate(app, id, token(), [{ record_id: mine.recordId, fields }]);
      } catch (err) {
        if (!err.uncertain) throw err;
        // Lark may have taken it: look before saying anything.
        const [again] = await batchGet(app, id, token(), [mine.recordId]).catch(() => [null]);
        if (!again) throw Object.assign(err, { checkInLark: true });
        const still = changed.filter((n) => !same(KIND[n], fromCell(KIND[n], again.fields?.[n]), mine.values[n]));
        if (still.length) throw Object.assign(new Error('not saved'), { notSaved: true });
        return { record: again, changed, late: true };
      }
      let back = null;
      try { [back] = await batchGet(app, id, token(), [mine.recordId]); } catch { back = null; }
      return { record: back, changed };
    });
  } catch (err) {
    if (cur !== mine) return;
    if (err?.notSaved) {
      mine.busy = false;
      mine.problem = { title: 'Lark didn’t confirm the save, and the post in Lark doesn’t have your changes.', detail: 'It’s safe to press Save again.' };
      paint();
      return;
    }
    if (err?.checkInLark) {
      mine.busy = false;
      mine.problem = { title: 'The calendar couldn’t confirm the save.', detail: 'Check the post in Lark before saving again.', link: await larkLink('posts', mine.recordId) };
      paint();
      return;
    }
    if (err?.notFound) {
      mine.busy = false;
      mine.problem = { title: 'This post isn’t in Lark any more: someone deleted it. Nothing was written.' };
      paint();
      return;
    }
    fail(err);
    return;
  }

  if (cur !== mine) return;
  if (outcome.conflict) {
    mine.busy = false;
    mine.conflict = outcome.conflict;
    paint();
    return;
  }

  // Compare what Lark stored with what was sent.
  const title = normText(mine.values.Title) || mine.title;
  closeEditor();
  if (!outcome.record) {
    toast('Saved, but not checked', `The calendar couldn’t read “${title}” back to check it. Check it in Lark.`, 'warn', 9000,
      { action: { label: 'Open in Lark', run: async () => window.open(await larkLink('posts', mine.recordId), '_blank', 'noopener,noreferrer') } });
    hooks.onSaved(null, mine.recordId);
    return;
  }
  const backVals = valuesFrom(outcome.record.fields);
  const off = outcome.changed.filter((n) => !same(KIND[n], backVals[n], mine.values[n]));
  if (off.length) {
    toast('Check these in Lark',
      off.map((n) => `${n}: sent “${shown(KIND[n], mine.values[n])}”, Lark has “${shown(KIND[n], backVals[n])}”`).join('; '),
      'warn', 12000,
      { action: { label: 'Open in Lark', run: async () => window.open(await larkLink('posts', mine.recordId), '_blank', 'noopener,noreferrer') } });
  } else {
    const n = outcome.changed.length;
    toast(`Saved “${title}”`, `${n === 1 ? 'The changed field was' : `All ${n} changed fields were`} checked in Lark.`, 'ok', 4000);
  }
  hooks.onSaved(outcome.record, mine.recordId);
}

function reloadFromConflict() {
  if (!cur?.conflict) return;
  const { fresh } = cur.conflict;
  const next = {};
  for (const f of FORM) {
    const mineChanged = !same(f.kind, cur.values[f.name], cur.base[f.name]);
    const theirsChanged = !same(f.kind, fresh[f.name], cur.base[f.name]);
    // Lark's version wins where it moved; your other changes stay.
    next[f.name] = theirsChanged || !mineChanged ? fresh[f.name] : cur.values[f.name];
  }
  cur.base = fresh;
  cur.values = next;
  cur.conflict = null;
  cur.note = 'Reloaded from Lark. Your changes to the other fields are still here.';
  persist();
  paint();
}

async function saveNew() {
  const why = validate();
  if (why) { cur.problem = { title: why }; paint(); return; }
  const filled = FORM.filter((f) => columnOK(f.name) && !isEmpty(f.kind, cur.values[f.name])).map((f) => f.name);
  const unknown = unknownValues(filled);
  if (unknown.length) {
    cur.problem = { title: `${unknown.join(', ')} ${unknown.length === 1 ? 'isn’t an option' : 'aren’t options'} in Lark.`, detail: 'Nothing was written.' };
    paint();
    return;
  }
  const mine = cur;
  try { ensureTime(60000); } catch (err) { fail(err); return; }
  setBusy('save');

  // Blanks are left out entirely: a new row only gets the cells someone filled.
  const fields = {};
  for (const n of filled) {
    const c = toCell(KIND[n], mine.values[n], optionsFor(n));
    if (c !== null) fields[n] = c;
  }

  let record = null;
  try {
    record = await track(async () => {
      const app = BASE.app;
      const id = await tableId('posts');
      // Same token as any earlier attempt at this draft: if Lark already made
      // the row, it hands that one back instead of adding a second.
      const made = await createRecord(app, id, token(), fields, mine.clientToken);
      let [back] = await batchGet(app, id, token(), [made.record_id]);
      // A replay returns the row as it was first sent. Bring it up to date.
      const differ = filled.filter((n) => !same(KIND[n], fromCell(KIND[n], back.fields?.[n]), mine.values[n]));
      if (differ.length) {
        ensureTime(60000);
        await batchUpdate(app, id, token(), [{ record_id: made.record_id, fields: Object.fromEntries(differ.map((n) => [n, fields[n] ?? null])) }]);
        [back] = await batchGet(app, id, token(), [made.record_id]);
      }
      return back;
    });
  } catch (err) {
    if (cur !== mine) return;
    if (err?.uncertain) {
      mine.busy = false;
      mine.problem = { title: 'The calendar couldn’t confirm the new post was added.', detail: 'Press Add post again: it goes with the same token, so Lark won’t add it twice.' };
      paint();
      return;
    }
    fail(err);
    return;
  }
  if (cur !== mine) return;
  const title = normText(mine.values.Title) || normText(mine.values.Description) || 'the new post';
  const backVals = valuesFrom(record.fields);
  const off = filled.filter((n) => !same(KIND[n], backVals[n], mine.values[n]));
  closeEditor();
  if (off.length) {
    toast('Added, but check these in Lark',
      off.map((n) => `${n}: sent “${shown(KIND[n], mine.values[n])}”, Lark has “${shown(KIND[n], backVals[n])}”`).join('; '),
      'warn', 12000);
  } else {
    toast(`Added “${title}”`, `All ${filled.length} filled fields were checked in Lark.`, 'ok', 4000);
  }
  hooks.onCreated(record);
}

/* -------------------------------- delete ---------------------------------- */

async function remove() {
  if (!cur || cur.busy || cur.mode !== 'edit') return;
  const mine = cur;
  try { ensureTime(60000); } catch (err) { mine.confirmDelete = false; fail(err); return; }
  mine.confirmDelete = false;
  setBusy('delete');
  try {
    await track(async () => {
      const app = BASE.app;
      const id = await tableId('posts');
      ensureTime(60000);
      try {
        await batchDelete(app, id, token(), [mine.recordId]);
      } catch (err) {
        if (!err.uncertain) throw err;
        // Gone means it worked; still there means it's safe to try again.
        const there = await batchGet(app, id, token(), [mine.recordId]).then(() => true, (e) => (e.notFound ? false : null));
        if (there === false) return;
        if (there === true) throw Object.assign(new Error('still there'), { stillThere: true });
        throw err;
      }
    });
  } catch (err) {
    if (cur !== mine) return;
    if (err?.stillThere) {
      mine.busy = false;
      mine.problem = { title: 'Lark didn’t confirm the delete, and the post is still there.', detail: 'It’s safe to try again.' };
      paint();
      return;
    }
    if (err?.notFound) {
      // Someone else already deleted it: the outcome is the one asked for.
      closeEditor();
      toast('Already deleted', `“${mine.title}” had already been removed in Lark.`, 'ok', 4000);
      hooks.onDeleted(mine.recordId);
      return;
    }
    if (err?.code === 1254302 || err?.code === 91403) {
      mine.busy = false;
      mine.problem = { title: 'You aren’t allowed to delete rows in this Base. Nothing was deleted.', detail: 'Change its Status instead, or ask the Base’s owner.' };
      paint();
      return;
    }
    fail(err);
    return;
  }
  if (cur !== mine) return;
  closeEditor();
  toast(`Deleted “${mine.title}”`, 'It’s gone from the Posts table in Lark.', 'ok', 4000);
  hooks.onDeleted(mine.recordId);
}

/* Exposed for the offline tests. */
export const _test = { timeIn, timeOut, fromCell, toCell, same, valuesFrom, FORM };
