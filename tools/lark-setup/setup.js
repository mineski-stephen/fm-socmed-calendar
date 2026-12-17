/* ============================================================================
   tools/lark-setup/setup.js — build and fill the Base the calendar reads.

   Check  : reads every table and column, changes nothing.
   Build  : creates the tables and columns that are missing (renames and
            new options are done by hand: the proxy passes only GET and
            POST). Never deletes a column, and
            only deletes rows that are completely empty AND the only rows in
            their table (Lark adds a few to every brand-new table).
   Import : adds the rows in seed.json that Lark doesn't have yet, matched on
            each table's key columns, then reads every row back and compares.

   Everything runs as the person logged in, through the shared Lark proxy.
   ========================================================================== */

import { BASE } from '/js/config.js';
import {
  handleRedirect, currentToken, token, startLogin, loadUser, redirectProblem,
  msLeft, leftLabel, track, ensureTime, startClock, onEnd,
} from '/js/lark/auth.js';
import {
  listTables, listFields, searchAll, batchCreate, batchDelete, createTable,
  createField, toLarkDay, fromLarkDay, matchOption,
  num, names, clean, canon, isBlank,
} from '/js/lark/base.js';
import { SPECS, fieldDefinitions, checkTable } from '/js/lark/tables.js';
import { describe } from '/js/lark/errors.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APP_TOKEN = BASE.app;
const ORDER = ['posts', 'followers', 'campaigns', 'spend', 'ads', 'paid', 'ledger', 'contract', 'health'];

/* --------------------------------- log ------------------------------------ */

function log(msg, kind = '') {
  const line = document.createElement('div');
  line.textContent = msg;
  if (kind) line.className = kind;
  $('log').appendChild(line);
  $('log').scrollTop = $('log').scrollHeight;
}

let busy = false;
function setBusy(on) {
  busy = on;
  const live = !!currentToken();
  for (const id of ['btn-check', 'btn-build', 'btn-import', 'btn-verify']) $(id).disabled = on || !live;
}

async function run(label, work) {
  if (busy) return;
  setBusy(true);
  log(`— ${label} —`);
  try {
    await work();
  } catch (err) {
    log(describe(err, { write: label !== 'Check' }), 'err');
    if (err && err.uncertain) log('Run Import again: rows already in Lark are skipped, so nothing is duplicated.', 'warn');
    console.error(err);
  } finally {
    setBusy(false);
  }
}

/* ------------------------------ the tables -------------------------------- */

/** Every spec'd table as it is in Lark now: { key: { id, name, fields } | null }. */
async function resolve() {
  const tok = token();
  const list = await listTables(APP_TOKEN, tok);
  const out = {};
  for (const key of ORDER) {
    const spec = SPECS[key];
    const t = (spec.id && list.find((x) => x.table_id === spec.id)) || list.find((x) => x.name === spec.title);
    out[key] = t ? { id: t.table_id, name: t.name, fields: await listFields(APP_TOKEN, t.table_id, tok) } : null;
  }
  return { list, tables: out };
}

const kindOf = (def) => (['number', 'money', 'count', 'percent'].includes(def.type) ? 'number' : def.type);

/** A seed value as a Lark cell, or undefined when it can't be written. */
function toCell(def, value, liveOptions, warn) {
  if (value === null || value === undefined || value === '') return undefined;
  switch (def.type) {
    case 'date': {
      const ms = toLarkDay(value);
      if (ms === null) warn(`not a date: ${value}`);
      return ms ?? undefined;
    }
    case 'number': case 'money': case 'count': case 'percent': {
      const n = Number(value);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'select': {
      const hit = matchOption(value, liveOptions);
      if (!hit) warn(`“${value}” isn’t an option`);
      return hit ?? undefined;
    }
    case 'multi': {
      const list = (Array.isArray(value) ? value : [value]).map((v) => {
        const hit = matchOption(v, liveOptions);
        if (!hit) warn(`“${v}” isn’t an option`);
        return hit;
      }).filter(Boolean);
      return list.length ? list : undefined;
    }
    case 'checkbox': return value === true ? true : undefined;
    default: return String(value);
  }
}

function seedKey(spec, row) {
  return spec.key.map((k) => {
    const v = row[k];
    if (v === undefined || v === null) return '';
    return kindOf(spec.fields[k]) === 'number' ? String(Number(v)) : String(v).trim();
  }).join('|');
}

function larkKey(spec, fields) {
  return spec.key.map((k) => {
    const def = spec.fields[k];
    const v = fields?.[k];
    switch (kindOf(def)) {
      case 'date': return fromLarkDay(v);
      case 'number': { const n = num(v); return n === null ? '' : String(n); }
      case 'select': case 'multi': return names(v)[0] || '';
      default: return clean(v);
    }
  }).join('|');
}

/* --------------------------------- check ---------------------------------- */

async function check() {
  const { list, tables } = await resolve();
  log(`The Base has ${list.length} table${list.length === 1 ? '' : 's'}: ${list.map((t) => `${t.name} (${t.table_id})`).join(', ')}`);
  for (const key of ORDER) {
    const spec = SPECS[key];
    const t = tables[key];
    if (!t) { log(`${spec.title}: not created yet.`, 'warn'); continue; }
    const res = checkTable(spec, t.fields);
    const primary = t.fields.find((x) => x.is_primary);
    const notes = [];
    if (t.name !== spec.title) notes.push(`named “${t.name}” (will be renamed)`);
    if (primary && primary.field_name !== spec.primary) notes.push(`first column is “${primary.field_name}” (will become “${spec.primary}”)`);
    const rows = await searchAll(APP_TOKEN, t.id, token());
    const blank = rows.filter((r) => Object.values(r.fields || {}).every(isBlank)).length;
    log(`${spec.title} (${t.id}): ${rows.length} rows${blank ? `, ${blank} of them empty` : ''}; `
      + `${Object.keys(spec.fields).length - res.missing.length - res.retyped.length} of ${Object.keys(spec.fields).length} columns ready`
      + `${notes.length ? `; ${notes.join('; ')}` : ''}.`, res.problems.length ? 'warn' : 'ok');
    for (const p of res.problems) {
      if (primary && p.includes(`“${spec.primary}” is missing`) && primary.field_name !== spec.primary) continue;
      log(`   ${p}`, 'warn');
    }
    for (const [name, def] of Object.entries(spec.fields)) {
      if (!def.options || !res.options[name]) continue;
      const lacking = def.options.filter((o) => !matchOption(o, res.options[name]));
      if (lacking.length) log(`   ${name}: options to add: ${lacking.join(', ')}`, 'warn');
    }
  }
}

/* --------------------------------- build ---------------------------------- */

async function build() {
  ensureTime(120000);
  await track(async () => {
    const tok = token();
    const { tables } = await resolve();
    for (const key of ORDER) {
      const spec = SPECS[key];
      let t = tables[key];
      if (!t) {
        // The first column only: the rest go in one at a time, so a display
        // format Lark refuses costs one column a plainer format, not the table.
        const first = fieldDefinitions(spec.primary, spec.fields[spec.primary])[0];
        const made = await createTable(APP_TOKEN, tok, spec.title, [first]);
        log(`Created the ${spec.title} table (${made.table_id}).`, 'ok');
        t = { id: made.table_id, name: spec.title, fields: [] };
      } else if (t.name !== spec.title) {
        // The shared proxy passes only GET and POST, and Lark renames tables
        // with PATCH: this one is done by hand in Lark.
        log(`Rename the table “${t.name}” to “${spec.title}” in Lark (the proxy can’t rename tables). The calendar finds it by its id meanwhile.`, 'warn');
      }
      t.fields = await listFields(APP_TOKEN, t.id, tok);
      const primary = t.fields.find((x) => x.is_primary);
      const primaryPending = primary && primary.field_name !== spec.primary && !t.fields.some((x) => x.field_name === spec.primary);
      if (primaryPending) {
        // Renaming a column is a PUT, which the proxy doesn’t pass either.
        log(`${spec.title}: rename the first column “${primary.field_name}” to “${spec.primary}” in Lark, then run Build again.`, 'warn');
      }

      for (const [name, def] of Object.entries(spec.fields)) {
        if (t.fields.some((x) => x.field_name === name)) continue;
        if (primaryPending && name === spec.primary) continue;
        let made = false, lastErr = null;
        const defs = fieldDefinitions(name, def);
        for (let i = 0; i < defs.length && !made; i++) {
          try {
            await createField(APP_TOKEN, t.id, tok, defs[i]);
            made = true;
            log(`${spec.title}: added “${name}” (${def.type}${i ? ', plainer format' : ''}).`, 'ok');
          } catch (err) {
            if (err.deadToken || err.network || err.uncertain) throw err;
            lastErr = err;
          }
          await sleep(150);
        }
        if (!made) log(`${spec.title}: couldn’t add “${name}”: ${describe(lastErr)}`, 'err');
      }

      t.fields = await listFields(APP_TOKEN, t.id, tok);
      for (const [name, def] of Object.entries(spec.fields)) {
        if (!def.options) continue;
        const live = t.fields.find((x) => x.field_name === name);
        if (!live || ![3, 4].includes(live.type)) continue;
        const have = live.property?.options || [];
        const lacking = def.options.filter((o) => !matchOption(o, have.map((x) => x.name)));
        if (!lacking.length) continue;
        // Adding options to an existing column is a PUT too: by hand in Lark.
        log(`${spec.title}: add these options to “${name}” in Lark: ${lacking.join(', ')}.`, 'warn');
      }

      const rows = await searchAll(APP_TOKEN, t.id, tok);
      const blank = rows.filter((r) => Object.values(r.fields || {}).every(isBlank));
      if (blank.length && blank.length === rows.length) {
        await batchDelete(APP_TOKEN, t.id, tok, blank.map((r) => r.record_id));
        log(`${spec.title}: removed ${blank.length} empty row${blank.length === 1 ? '' : 's'} (the table had nothing else).`, 'ok');
      } else if (blank.length) {
        log(`${spec.title}: left ${blank.length} empty row${blank.length === 1 ? '' : 's'} alone (the table has data too).`, 'warn');
      }
    }
    log('Build finished.', 'ok');
    const { tables: now } = await resolve();
    log(`Table ids: ${ORDER.map((k) => `${k}=${now[k]?.id || '?'}`).join(', ')}`);
  });
}

/* --------------------------------- import --------------------------------- */

async function loadSeed() {
  const res = await fetch('/tools/lark-setup/seed.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`seed.json answered HTTP ${res.status}: it has to be generated first.`);
  return res.json();
}

async function importAll() {
  const seed = await loadSeed();
  log(`Import file from ${seed.generated}.`);
  await track(async () => {
    const tok = token();
    const { tables } = await resolve();
    for (const key of ORDER) {
      const spec = SPECS[key];
      const rows = seed.tables[key] || [];
      const t = tables[key];
      if (!rows.length) continue;
      if (!t) { log(`${spec.title}: the table doesn’t exist yet. Run Build first.`, 'err'); continue; }
      const res = checkTable(spec, t.fields);
      if (res.missing.length || res.retyped.length) {
        log(`${spec.title}: ${res.problems.join(' ')} Run Build first.`, 'err');
        continue;
      }
      const existing = await searchAll(APP_TOKEN, t.id, tok, { fields: spec.key });
      const have = new Set(existing.map((r) => larkKey(spec, r.fields)));
      const todo = rows.filter((r) => !have.has(seedKey(spec, r)));
      log(`${spec.title}: ${rows.length} rows in the workbooks, ${rows.length - todo.length} already in Lark, adding ${todo.length}.`);
      const warned = new Set();
      for (let i = 0; i < todo.length; i += 100) {
        const batch = todo.slice(i, i + 100);
        const cells = batch.map((row) => {
          const out = {};
          for (const [name, value] of Object.entries(row)) {
            const def = spec.fields[name];
            if (!def) continue;
            const cell = toCell(def, value, res.options[name], (why) => {
              const k = `${name}:${why}`;
              if (!warned.has(k)) { warned.add(k); log(`   ${spec.title} › ${name}: ${why}; left blank.`, 'warn'); }
            });
            if (cell !== undefined) out[name] = cell;
          }
          return out;
        });
        ensureTime(120000);
        await batchCreate(APP_TOKEN, t.id, tok, cells, crypto.randomUUID());
        log(`   ${spec.title}: ${Math.min(i + 100, todo.length)} of ${todo.length} added.`);
        await sleep(350);
      }
    }
  });
  await verify(seed);
}

/* --------------------------------- verify --------------------------------- */

async function verify(given) {
  const seed = given || await loadSeed();
  const tok = token();
  const { tables } = await resolve();
  let allGood = true;
  for (const key of ORDER) {
    const spec = SPECS[key];
    const rows = seed.tables[key] || [];
    const t = tables[key];
    if (!rows.length || !t) continue;
    const res = checkTable(spec, t.fields);
    const recs = await searchAll(APP_TOKEN, t.id, tok);
    const byKey = new Map();
    let dupes = 0;
    for (const r of recs) {
      const k = larkKey(spec, r.fields);
      if (byKey.has(k)) dupes++;
      byKey.set(k, r);
    }
    let missing = 0, checked = 0;
    const off = [];
    for (const row of rows) {
      const rec = byKey.get(seedKey(spec, row));
      if (!rec) { missing++; continue; }
      for (const [name, value] of Object.entries(row)) {
        const def = spec.fields[name];
        if (!def) continue;
        const sent = toCell(def, value, res.options[name], () => {});
        if (sent === undefined) continue;
        checked++;
        if (canon(kindOf(def), sent) !== canon(kindOf(def), rec.fields?.[name])) {
          off.push(`${name} on “${seedKey(spec, row)}”: sent “${canon(kindOf(def), sent)}”, Lark has “${canon(kindOf(def), rec.fields?.[name])}”`);
        }
      }
    }
    const good = !missing && !off.length && !dupes;
    allGood = allGood && good;
    log(`${spec.title}: ${rows.length} rows expected, ${recs.length} in Lark${missing ? `, ${missing} missing` : ''}`
      + `${dupes ? `, ${dupes} duplicated` : ''}; ${off.length ? `${off.length} of ${checked} cells differ` : `all ${checked} cells checked`}.`,
      good ? 'ok' : 'warn');
    off.slice(0, 8).forEach((m) => log(`   ${m}`, 'warn'));
  }
  log(allGood ? 'Everything in the workbooks is in Lark, cell for cell.' : 'Some rows need a look (above).', allGood ? 'ok' : 'warn');
}

/* --------------------------------- start ---------------------------------- */

async function showLogin() {
  const t = currentToken();
  $('btn-login').hidden = !!t;
  if (!t) {
    $('who').textContent = 'Not logged in. Log in with the Lark account that can edit the Base.';
    const problem = await redirectProblem();
    if (problem) { $('login-problem').textContent = problem; $('login-problem').hidden = false; }
  } else {
    const u = await loadUser();
    $('who').textContent = `Logged in${u?.name ? ` as ${u.name}` : ''} · ${leftLabel(msLeft())} left.`;
  }
  setBusy(busy);   // repaint the buttons; never ends a task that is still running
}

async function start() {
  const back = await handleRedirect();
  if (back && !back.ok) { $('login-problem').textContent = back.message; $('login-problem').hidden = false; }
  if (currentToken()) startClock();
  onEnd((message) => { log(message, 'warn'); showLogin(); });
  setInterval(() => { if (currentToken()) showLogin(); }, 60000);

  $('btn-login').addEventListener('click', () => startLogin('').catch((e) => log(describe(e), 'err')));
  $('btn-check').addEventListener('click', () => run('Check', check));
  $('btn-build').addEventListener('click', () => run('Build', build));
  $('btn-import').addEventListener('click', () => run('Import', importAll));
  $('btn-verify').addEventListener('click', () => run('Verify', () => verify()));
  await showLogin();
}

start();
