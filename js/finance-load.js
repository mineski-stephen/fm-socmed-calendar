/* ============================================================================
   finance-load.js — read the five finance tables from Lark and turn their
   cells into the plain rows js/finance.js works on.

   Each table is read on its own: one that can't be read (missing, renamed,
   no access) is reported by name and the rest of the tab still works.
   ========================================================================== */

import { readTable } from './lark/store.js';
import { clean, num, names, fromLarkDay } from './lark/base.js';
import { hash32 } from './utils.js';

const one = (v) => names(v)[0] || '';

const MAP = {
  ledger: (c) => ({
    item: clean(c.Item), kind: one(c.Kind), category: one(c.Category), vendor: clean(c.Vendor),
    start: fromLarkDay(c.Start), end: fromLarkDay(c.End), amount: num(c.Amount), basis: one(c.Basis),
    source: clean(c.Source), notes: clean(c.Notes),
  }),
  campaigns: (c) => ({
    campaign: clean(c.Campaign), brand: one(c.Brand), placement: clean(c.Placement),
    start: fromLarkDay(c.Start), end: fromLarkDay(c.End), budget: num(c.Budget), spent: num(c.Spent),
    status: one(c.Status), impressions: num(c.Impressions), reach: num(c.Reach), clicks: num(c.Clicks),
    linkClicks: num(c['Link Clicks']), notes: clean(c.Notes),
  }),
  spend: (c) => ({
    campaign: clean(c.Campaign), date: fromLarkDay(c.Date), spend: num(c.Spend),
    impressions: num(c.Impressions), reach: num(c.Reach), clicks: num(c.Clicks), linkClicks: num(c['Link Clicks']),
  }),
  ads: (c) => ({
    material: clean(c.Material), campaign: clean(c.Campaign), page: one(c.Page), jo: clean(c.JO),
    start: fromLarkDay(c.Start), end: fromLarkDay(c.End), status: one(c.Status), appeal: one(c['Appeal Status']),
    budget: num(c.Budget), spent: num(c.Spent), impressions: num(c.Impressions), reach: num(c.Reach),
    clicks: num(c.Clicks), linkClicks: num(c['Link Clicks']), preview: clean(c['Preview Link']),
  }),
  paid: (c) => ({
    line: clean(c.Line), month: fromLarkDay(c.Month), date: fromLarkDay(c.Date), brand: one(c.Brand),
    adLink: clean(c['Ad Link']), adsparkCost: num(c['Adspark Cost']), billed: num(c.Billed), notes: clean(c.Notes),
  }),
};

export const FINANCE_TABLES = Object.keys(MAP);

/**
 * @returns {Promise<{ rows, problems: string[], failed: {key, title, error}[], ids, fingerprint }>}
 */
export async function loadFinance() {
  const rows = {}, ids = {}, problems = [], failed = [];
  let raw = '';
  // One after another rather than all at once: five tables is a handful of
  // requests, and Lark's per-app rate limit is shared with the calendar's own.
  for (const key of FINANCE_TABLES) {
    try {
      const t = await readTable(key);
      ids[key] = t.id;
      if (t.missingTable) { failed.push({ key, title: t.title, error: null }); rows[key] = []; continue; }
      problems.push(...t.check.problems);
      rows[key] = t.records.map((r) => MAP[key](r.fields || {}));
      raw += JSON.stringify(t.records.map((r) => [r.record_id, r.fields]));
    } catch (error) {
      if (error?.deadToken) throw error;
      failed.push({ key, title: key, error });
      rows[key] = [];
    }
  }
  return { rows, ids, problems, failed, fingerprint: `${raw.length}:${hash32(raw)}` };
}
