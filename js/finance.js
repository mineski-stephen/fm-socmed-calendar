/* ============================================================================
   finance.js — the Boosting & GP numbers. Pure: plain rows in, numbers out.
   No DOM, no network, no Lark cells (js/finance-load.js turns those into the
   plain rows below), so every rule here can be checked in Node.

   ---------------------------------------------------------------------------
   THE GP LEDGER

   Every billing, cost and deduction is one row with a Start and End date, an
   Amount, and a Basis: Actual (it happened, from the COC and the expense
   sheet) or Forecast (the plan). Both are kept, because the forecast is what
   the months still to come are measured by.

   Which one counts is decided per Kind, per Category, per month (the month
   its Start falls in):

     - a month that has ended uses its Actual rows when it has any, and the
       Forecast only when nothing actual was recorded;
     - the running month and the months ahead use whichever is larger, Actual
       or Forecast: a forecast is the floor for a month still in progress, and
       actuals that already went past it are the better number.

   The chosen rows are spread evenly over the days from Start to End, then
   added up per ISO week (Monday to Sunday, numbered the ISO way: Dec 7-13,
   2026 is week 50).

   ---------------------------------------------------------------------------
   THE METRICS, per week and to date

     GP          = billing - cost
     GP%         = GP / billing
     after interest = GP - loan interest
     final GP    = GP - every deduction (loan interest, allowances, value-add)

   "At week 50 the project is at X% GP" is the to-date figure: everything
   billed and spent from the first week up to and including week 50.
   ========================================================================== */

const DAY_MS = 86400000;

/* --------------------------------- dates ---------------------------------- */

const utc = (key) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (key, n) => keyOf(utc(key) + n * DAY_MS);

/** The last day of a 'YYYY-MM' month, as 'YYYY-MM-DD'. */
export function monthEnd(month) {
  const [y, m] = month.split('-').map(Number);
  return keyOf(Date.UTC(y, m, 0));
}

/** ISO week of a 'YYYY-MM-DD' day. */
export function isoWeek(key) {
  const t = utc(key);
  if (Number.isNaN(t)) return null;
  const dow = (new Date(t).getUTCDay() + 6) % 7;            // Monday 0 .. Sunday 6
  const monday = t - dow * DAY_MS;
  const thursday = monday + 3 * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();          // the ISO year is the Thursday's
  const jan4 = Date.UTC(year, 0, 4);
  const week1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
  const week = 1 + Math.round((monday - week1) / (7 * DAY_MS));
  return {
    year, week,
    key: `${year}-W${String(week).padStart(2, '0')}`,
    monday: keyOf(monday),
    sunday: keyOf(monday + 6 * DAY_MS),
  };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 7–13" or "Nov 30–Dec 6". */
export function weekSpan(monday, sunday) {
  const a = new Date(utc(monday)), b = new Date(utc(sunday));
  const am = MON[a.getUTCMonth()], bm = MON[b.getUTCMonth()];
  return am === bm
    ? `${am} ${a.getUTCDate()}–${b.getUTCDate()}`
    : `${am} ${a.getUTCDate()}–${bm} ${b.getUTCDate()}`;
}

/** Every day from `start` to `end`, both included. A missing or earlier end is the start. */
export function days(start, end) {
  const a = utc(start);
  if (Number.isNaN(a)) return [];
  let b = utc(end);
  if (Number.isNaN(b) || b < a) b = a;
  const out = [];
  for (let t = a; t <= b; t += DAY_MS) out.push(keyOf(t));
  return out;
}

const sum = (rows, f = (r) => r.amount) => rows.reduce((n, r) => n + (Number(f(r)) || 0), 0);
const pct = (part, whole) => (whole ? (part / whole) * 100 : null);

/* --------------------------------- ledger --------------------------------- */

/**
 * The rows that count, per the rule in the header.
 * @param {{kind,category,start,end,amount,basis}[]} ledger
 * @param {string} today 'YYYY-MM-DD'
 */
export function chooseLedger(ledger, today) {
  const groups = new Map();
  const skipped = [];
  for (const r of ledger) {
    if (!r.kind || !r.start || !Number.isFinite(r.amount)) { skipped.push(r); continue; }
    const month = r.start.slice(0, 7);
    const k = `${r.kind}\u0001${r.category || ''}\u0001${month}`;
    if (!groups.has(k)) groups.set(k, { kind: r.kind, category: r.category || '', month, actual: [], forecast: [] });
    // A row someone added without a Basis is a real entry, so it counts as actual.
    (r.basis === 'Forecast' ? groups.get(k).forecast : groups.get(k).actual).push(r);
  }
  const chosen = [];
  const decisions = [];
  for (const g of groups.values()) {
    const a = sum(g.actual), f = sum(g.forecast);
    const ended = monthEnd(g.month) < today;
    let use;
    if (!g.forecast.length) use = 'Actual';
    else if (!g.actual.length) use = 'Forecast';
    else if (ended) use = 'Actual';
    else use = a >= f ? 'Actual' : 'Forecast';
    chosen.push(...(use === 'Actual' ? g.actual : g.forecast));
    decisions.push({ kind: g.kind, category: g.category, month: g.month, use, actual: a, forecast: f, ended,
      hasActual: g.actual.length > 0, hasForecast: g.forecast.length > 0 });
  }
  decisions.sort((x, y) => x.month.localeCompare(y.month) || x.kind.localeCompare(y.kind) || x.category.localeCompare(y.category));
  return { chosen, decisions, skipped };
}

const isInterest = (r) => /interest/i.test(r.category || '');

/**
 * Week-by-week GP, with running totals.
 * @returns {{ weeks, totals, decisions, skipped, current, lastFull }}
 */
export function weeklyGP(ledger, today) {
  const { chosen, decisions, skipped } = chooseLedger(ledger, today);
  const byWeek = new Map();
  const slot = (dayKey) => {
    const w = isoWeek(dayKey);
    if (!byWeek.has(w.key)) {
      byWeek.set(w.key, { ...w, billing: 0, cost: 0, interest: 0, deduction: 0, actualShare: { billing: 0, cost: 0 } });
    }
    return byWeek.get(w.key);
  };
  for (const r of chosen) {
    const span = days(r.start, r.end);
    const per = r.amount / span.length;
    for (const d of span) {
      const w = slot(d);
      if (r.kind === 'Billing') {
        w.billing += per;
        if (r.basis !== 'Forecast') w.actualShare.billing += per;
      } else if (r.kind === 'Cost') {
        w.cost += per;
        if (r.basis !== 'Forecast') w.actualShare.cost += per;
      } else if (r.kind === 'Deduction') {
        w.deduction += per;
        if (isInterest(r)) w.interest += per;
      }
    }
  }
  const weeks = [...byWeek.values()].sort((a, b) => a.monday.localeCompare(b.monday));

  // Fill any week with nothing in it, so the axis has no gaps.
  const full = [];
  for (let i = 0; i < weeks.length; i++) {
    full.push(weeks[i]);
    const next = weeks[i + 1];
    if (!next) break;
    for (let m = addDays(weeks[i].monday, 7); m < next.monday; m = addDays(m, 7)) {
      full.push({ ...isoWeek(m), billing: 0, cost: 0, interest: 0, deduction: 0, actualShare: { billing: 0, cost: 0 } });
    }
  }

  let cb = 0, cc = 0, ci = 0, cd = 0;
  for (const w of full) {
    w.label = `W${w.week}`;
    w.span = weekSpan(w.monday, w.sunday);
    w.status = w.sunday < today ? 'past' : w.monday <= today ? 'current' : 'future';
    w.gp = w.billing - w.cost;
    w.gpPct = pct(w.gp, w.billing);
    w.final = w.gp - w.deduction;
    w.finalPct = pct(w.final, w.billing);
    cb += w.billing; cc += w.cost; ci += w.interest; cd += w.deduction;
    w.cum = {
      billing: cb, cost: cc, interest: ci, deduction: cd,
      gp: cb - cc, gpPct: pct(cb - cc, cb),
      afterInterest: cb - cc - ci, afterInterestPct: pct(cb - cc - ci, cb),
      final: cb - cc - cd, finalPct: pct(cb - cc - cd, cb),
    };
  }
  const last = full[full.length - 1];
  const totals = last ? { ...last.cum } : {
    billing: 0, cost: 0, interest: 0, deduction: 0, gp: 0, gpPct: null,
    afterInterest: 0, afterInterestPct: null, final: 0, finalPct: null,
  };
  const current = full.find((w) => w.status === 'current') || null;
  const lastFull = [...full].reverse().find((w) => w.status === 'past') || null;
  return { weeks: full, totals, decisions, skipped, current, lastFull };
}

const metrics = (t) => ({
  billing: t.billing, cost: t.cost, interest: t.interest, deduction: t.deduction,
  gp: t.billing - t.cost, gpPct: pct(t.billing - t.cost, t.billing),
  afterInterest: t.billing - t.cost - t.interest, afterInterestPct: pct(t.billing - t.cost - t.interest, t.billing),
  final: t.billing - t.cost - t.deduction, finalPct: pct(t.billing - t.cost - t.deduction, t.billing),
});

/**
 * Month-by-month GP: the same rows weeklyGP counts, spread over their days the
 * same way, added up per calendar month. Also where the project stands at the
 * end of `asOf` (everything up to and including that day), which is what the
 * Mancom report's "GP to date" is.
 * @returns {{ months, asOf, decisions }}
 */
export function monthlyGP(ledger, today, asOf = today) {
  const { chosen, decisions } = chooseLedger(ledger, today);
  const blank = () => ({ billing: 0, cost: 0, interest: 0, deduction: 0 });
  const byMonth = new Map();
  const upTo = blank();
  for (const r of chosen) {
    const k = r.kind === 'Billing' ? 'billing' : r.kind === 'Cost' ? 'cost' : r.kind === 'Deduction' ? 'deduction' : '';
    if (!k) continue;
    const span = days(r.start, r.end);
    const per = r.amount / span.length;
    const interest = k === 'deduction' && isInterest(r);
    for (const d of span) {
      const m = d.slice(0, 7);
      if (!byMonth.has(m)) byMonth.set(m, blank());
      const t = byMonth.get(m);
      t[k] += per;
      if (interest) t.interest += per;
      if (d <= asOf) { upTo[k] += per; if (interest) upTo.interest += per; }
    }
  }
  const keys = [...byMonth.keys()].sort();
  const months = [];
  const cum = blank();
  if (keys.length) {
    for (let m = keys[0]; m <= keys[keys.length - 1]; m = addDays(monthEnd(m), 1).slice(0, 7)) {
      const t = byMonth.get(m) || blank();
      for (const k of Object.keys(cum)) cum[k] += t[k];
      // Which basis the month's billing and cost came from (see chooseLedger).
      const used = new Set(decisions.filter((d) => d.month === m && d.kind !== 'Deduction').map((d) => d.use));
      months.push({
        month: m, ...metrics(t), cum: metrics(cum),
        status: monthEnd(m) < today ? 'past' : `${m}-01` <= today ? 'current' : 'future',
        basis: used.size === 1 ? [...used][0] : used.size ? 'Mixed' : '',
      });
    }
  }
  return { months, asOf: metrics(upTo), decisions };
}

/* -------------------------------- boosting -------------------------------- */

/**
 * The boosting numbers.
 * @param {{campaigns, spend, ads, paid}} t   plain rows
 */
export function boosting({ campaigns = [], spend = [], ads = [], paid = [] }, today) {
  const totals = {
    budget: sum(campaigns, (c) => c.budget),
    spent: sum(campaigns, (c) => c.spent),
    impressions: sum(campaigns, (c) => c.impressions),
    reach: sum(campaigns, (c) => c.reach),
    clicks: sum(campaigns, (c) => c.clicks),
    linkClicks: sum(campaigns, (c) => c.linkClicks),
  };
  totals.utilisation = pct(totals.spent, totals.budget);
  totals.cpm = totals.impressions ? (totals.spent / totals.impressions) * 1000 : null;
  totals.cpc = totals.clicks ? totals.spent / totals.clicks : null;
  totals.ctr = pct(totals.clicks, totals.impressions);

  const byStatus = countBy(campaigns, (c) => c.status || 'No status');
  const byBrand = new Map();
  for (const c of campaigns) {
    const b = c.brand || 'No brand';
    const t = byBrand.get(b) || { budget: 0, spent: 0, campaigns: 0 };
    t.budget += c.budget || 0; t.spent += c.spent || 0; t.campaigns += 1;
    byBrand.set(b, t);
  }

  // Spend per ISO week, by brand: the daily breakdown where the tracker has
  // one, and the campaign's total spread over its dates where it doesn't.
  const brandOf = new Map(campaigns.map((c) => [c.campaign, c.brand || 'No brand']));
  const daily = new Map();
  for (const s of spend) {
    if (!s.date || !Number.isFinite(s.spend)) continue;
    const list = daily.get(s.campaign) || [];
    list.push(s);
    daily.set(s.campaign, list);
  }
  const weekly = new Map();
  const add = (dayKey, brand, amount, estimated) => {
    const w = isoWeek(dayKey);
    if (!w) return;
    if (!weekly.has(w.key)) weekly.set(w.key, { ...w, label: `W${w.week}`, span: weekSpan(w.monday, w.sunday), byBrand: new Map(), total: 0, estimated: 0 });
    const x = weekly.get(w.key);
    x.byBrand.set(brand, (x.byBrand.get(brand) || 0) + amount);
    x.total += amount;
    if (estimated) x.estimated += amount;
  };
  let spreadCampaigns = 0;
  for (const c of campaigns) {
    const rows = daily.get(c.campaign);
    if (rows?.length) {
      for (const s of rows) add(s.date, c.brand || 'No brand', s.spend, false);
    } else if (c.spent && c.start) {
      const span = days(c.start, c.end);
      for (const d of span) add(d, c.brand || 'No brand', c.spent / span.length, true);
      spreadCampaigns++;
    }
  }
  // Daily rows whose campaign isn't in the campaign table still count.
  for (const [name, rows] of daily) {
    if (brandOf.has(name)) continue;
    for (const s of rows) add(s.date, 'No brand', s.spend, false);
  }
  const weeks = [...weekly.values()].sort((a, b) => a.monday.localeCompare(b.monday));
  for (const w of weeks) w.status = w.sunday < today ? 'past' : w.monday <= today ? 'current' : 'future';

  const adStatus = countBy(ads, (a) => a.status || 'No status');
  const appeal = countBy(ads.filter((a) => a.appeal), (a) => a.appeal);
  const flagged = ads.filter((a) => /flag|reject/i.test(a.status || ''));

  const paidByMonth = new Map();
  for (const p of paid) {
    const m = (p.month || p.date || '').slice(0, 7);
    if (!m) continue;
    const t = paidByMonth.get(m) || { month: m, lines: 0, cost: 0, billed: 0, billedLines: 0 };
    t.lines += 1;
    t.cost += p.adsparkCost || 0;
    if (Number.isFinite(p.billed)) { t.billed += p.billed; t.billedLines += 1; }
    paidByMonth.set(m, t);
  }
  const paidMonths = [...paidByMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  for (const m of paidMonths) {
    m.margin = m.billedLines ? m.billed - m.cost : null;
    m.marginPct = m.billedLines ? pct(m.billed - m.cost, m.billed) : null;
  }

  return { totals, byStatus, byBrand, weeks, spreadCampaigns, adStatus, appeal, flagged, paidMonths, ads: ads.length, campaigns: campaigns.length };
}

function countBy(rows, f) {
  const m = new Map();
  for (const r of rows) { const k = f(r); m.set(k, (m.get(k) || 0) + 1); }
  return m;
}
