/* ============================================================================
   lark/store.js — find each spec'd table and read it whole.

   A table is found by its id in config.js; one that has no id there yet is
   looked up by its name (the setup tool creates it under that name). Every
   read checks the columns first, so a renamed or missing column becomes a
   plain sentence instead of a blank page.
   ========================================================================== */

import { BASE } from '../config.js';
import { listTables, listFields, searchAll, tableLink } from './base.js';
import { SPECS, checkTable, columnsOf } from './tables.js';
import { token } from './auth.js';

const found = {};
let tableList = null;

/** The table's id, or '' when it doesn't exist (yet). */
export async function tableId(key) {
  const spec = SPECS[key];
  if (spec.id) return spec.id;
  if (found[key]) return found[key];
  if (!tableList) {
    tableList = listTables(BASE.app, token()).catch((err) => { tableList = null; throw err; });
  }
  const t = (await tableList).find((x) => x.name === spec.title);
  if (t) found[key] = t.table_id;
  return found[key] || '';
}

/** Forget looked-up ids (after the Base was rearranged). */
export function forgetTables() {
  tableList = null;
  for (const k of Object.keys(found)) delete found[k];
}

/**
 * Every row of one table, with its column check.
 * @returns {Promise<{ key, id, title, records, fields, check, missingTable }>}
 */
export async function readTable(key, { onPage = null } = {}) {
  const spec = SPECS[key];
  const id = await tableId(key);
  if (!id) {
    return {
      key, id: '', title: spec.title, records: [], fields: [], missingTable: true,
      check: {
        problems: [`${spec.title}: the table doesn’t exist in the Base yet.`],
        missing: columnsOf(spec), retyped: [], options: {},
      },
    };
  }
  const fields = await listFields(BASE.app, id, token());
  const check = checkTable(spec, fields);
  const present = columnsOf(spec).filter((n) => fields.some((f) => f.field_name === n));
  const records = await searchAll(BASE.app, id, token(), { fields: present, onPage });
  return { key, id, title: spec.title, records, fields, check, missingTable: false };
}

/** A link that opens the table (or one row of it) in Lark. */
export async function larkLink(key, recordId = '') {
  const id = await tableId(key).catch(() => '');
  return id ? tableLink(BASE.app, id, recordId) : BASE.wiki;
}
