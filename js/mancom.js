/* ============================================================================
   mancom.js — the Mancom report's numbers. Pure: plain rows in, numbers out.
   No DOM, no network (js/finance-load.js reads the tables), so every rule
   here can be checked in Node.

   The report follows the management deck, page by page:

   ACCOUNT HEALTH
     The account events logged in the Account Health table, and the ad review
     record from Boosted Ads (flagged, pushed through and flagged, rejected,
     and how the appeals went), month by month.

   DELIVERABLES (total and for the month)
     The plan is the deliverable lines of Contract Lines: each line's Qty per
     month, for every month from its From to its To. What was delivered is the
     posts marked Posted in the Posts table, one post one deliverable, in the
     line its format belongs to (MANCOM.buckets). Variance = plan - delivered:
     above zero is still to deliver, below zero is more than the plan.
     A deliverable's amount is its line's Rate: "consumed" is what was
     delivered at those rates, against the plan at those rates.

   BUDGET CONSUMPTION
     The budget is every contract line: Qty x Freq x Rate, plus ASF, less the
     discount, at the line's own rates. "Without paid media" leaves out the
     lines marked Paid Media. What is consumed is what was billed: the GP
     Ledger's actual billing rows, month by month. Each is split back into
     cost, ASF and discount with the rates of the section it is billed under.

   GROSS PROFIT
     js/finance.js (monthlyGP).

   The month's deliverables are counted period by period: the deck's own date
   splits where MANCOM.periods has them, so both read the same, and normal
   weeks (Monday to Sunday) for any other month.

   "As of" is the day the report stands on: the end of the month picked, or
   today if that is sooner.
   ========================================================================== */

import { MANCOM } from './config.js';
import { monthEnd, addDays } from './finance.js';

export const BUCKETS = MANCOM.buckets.map((b) => b.key);
const BUCKET_OF_TYPE = new Map(MANCOM.buckets.flatMap((b) => b.types.map((t) => [t, b.key])));

/** The deliverable line a post counts towards, or null (a Story, say). */
export const bucketOf = (post) => BUCKET_OF_TYPE.get(post.typeKey) || null;

const zero = () => Object.fromEntries(BUCKETS.map((k) => [k, 0]));
const monthOf = (day) => (day || '').slice(0, 7);
const sumOf = (o) => BUCKETS.reduce((n, k) => n + (o[k] || 0), 0);
const minus = (a, b) => Object.fromEntries(BUCKETS.map((k) => [k, (a[k] || 0) - (b[k] || 0)]));

/** Every 'YYYY-MM' from a to b, both included. */
export function monthsBetween(a, b) {
  const out = [];
  if (!a || !b || a > b) return out;
  for (let m = a; m <= b && out.length < 120; m = addDays(monthEnd(m), 1).slice(0, 7)) out.push(m);
  return out;
}

/** The day the report stands on: the end of the month picked, or today if sooner. */
export const asOfDay = (month, today) => {
  const end = monthEnd(month);
  return end < today ? end : today;
};

/**
 * The month's reporting periods: the Mancom deck's own date splits where
 * MANCOM.periods has them, so the dashboard and the deck read the same;
 * otherwise normal weeks, Monday to Sunday, cut at the month's edges.
 * @returns {{ start: string, end: string }[]}
 */
export function reportWeeks(month, { periods = MANCOM.periods, startsOn = MANCOM.weekStartsOn } = {}) {
  const last = monthEnd(month);
  const fixed = fromSplits(month, periods?.[month], last);
  if (fixed) return fixed;
  const out = [];
  for (let d = `${month}-01`; d <= last; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (!out.length || wd === startsOn) out.push({ start: d, end: d });
    else out[out.length - 1].end = d;
  }
  return out;
}

// Day ranges like '1-9' into days, or null unless they cover the month in order.
function fromSplits(month, splits, last) {
  if (!Array.isArray(splits) || !splits.length) return null;
  const day = (n) => `${month}-${String(n).padStart(2, '0')}`;
  const out = [];
  for (const s of splits) {
    const m = /^\s*(\d{1,2})\s*(?:-\s*(\d{1,2})\s*)?$/.exec(String(s));
    if (!m) return null;
    const a = day(m[1]), b = day(m[2] ?? m[1]);
    if (b < a || b > last) return null;
    if (a !== (out.length ? addDays(out[out.length - 1].end, 1) : `${month}-01`)) return null;
    out.push({ start: a, end: b });
  }
  return out[out.length - 1].end === last ? out : null;
}

/* -------------------------------- contract -------------------------------- */

/**
 * The plan and the budget, from the Contract Lines rows.
 * @returns {{ lines, months, plan: Map, total, unitRate, rateBy: Map, budgeted,
 *             budget, budgetNoMedia, sectionRates: Map, skipped, undated }}
 */
export function contract(rows) {
  const lines = rows.filter((l) => l.line && Number.isFinite(l.qty) && Number.isFinite(l.freq) && Number.isFinite(l.rate));
  const deliverables = lines.filter((l) => BUCKETS.includes(l.deliverable));
  const dated = deliverables.filter((l) => l.from && l.to);
  const months = dated.length
    ? monthsBetween(dated.map((l) => monthOf(l.from)).sort()[0], dated.map((l) => monthOf(l.to)).sort().pop())
    : [];
  const active = (l, m) => months.includes(m)
    && (!l.from || monthOf(l.from) <= m) && (!l.to || m <= monthOf(l.to));

  const plan = new Map(months.map((m) => {
    const p = zero();
    for (const l of deliverables) if (active(l, m)) p[l.deliverable] += l.qty;
    return [m, p];
  }));
  const total = zero();
  for (const p of plan.values()) for (const k of BUCKETS) total[k] += p[k];

  // Each deliverable's rate, by section (posts are charged to their brand's
  // section) and on average (for a post whose brand has no line of its own).
  const rateBy = new Map();
  const budgeted = zero(), qtyAll = zero();
  for (const l of deliverables) {
    rateBy.set(`${l.section}|${l.deliverable}`, l.rate);
    const q = l.qty * months.filter((m) => active(l, m)).length;
    budgeted[l.deliverable] += q * l.rate;
    qtyAll[l.deliverable] += q;
  }
  const unitRate = Object.fromEntries(BUCKETS.map((k) => [k, qtyAll[k] ? budgeted[k] / qtyAll[k] : null]));

  const money = (list) => {
    let cost = 0, asf = 0, discount = 0;
    for (const l of list) {
      const c = l.qty * l.freq * l.rate;
      cost += c;
      asf += c * (l.asf || 0);
      discount += c * (l.discount || 0);
    }
    return { cost, asf, discount, total: cost + asf - discount };
  };
  const sectionRates = new Map();
  for (const l of lines) {
    if (l.section && !sectionRates.has(l.section)) sectionRates.set(l.section, { asf: l.asf || 0, discount: l.discount || 0 });
  }
  return {
    lines, months, plan, total, unitRate, rateBy, budgeted,
    budget: money(lines),
    budgetNoMedia: money(lines.filter((l) => !l.paidMedia)),
    sectionRates,
    skipped: rows.length - lines.length,
    undated: deliverables.length - dated.length,
  };
}

/* ------------------------------ deliverables ------------------------------ */

/**
 * Planned against delivered, per month and for the contract, and the month
 * picked week by week.
 * @param posts  the calendar's Post records
 * @param c      contract(...)
 * @param month  the month picked, 'YYYY-MM'
 * @param asOf   'YYYY-MM-DD': posts up to and including this day count
 */
export function deliverables(posts, c, month, asOf, periodOpts = {}) {
  const actual = new Map(c.months.map((m) => [m, zero()]));
  const consumed = zero();
  let other = 0;
  const weeks = reportWeeks(month, periodOpts).map((w) => ({ ...w, actual: zero() }));
  const notYet = zero();
  let otherFtm = 0;

  const rateFor = (p, b) => c.rateBy.get(`${MANCOM.brandSection[p.brandKey] || ''}|${b}`) ?? c.unitRate[b] ?? 0;

  for (const p of posts) {
    const day = p.dateKey;
    if (!day) continue;
    const b = bucketOf(p);
    const done = p.statusKey === 'posted' && day <= asOf;
    const m = monthOf(day);
    if (m === month) {
      if (!done) { if (b) notYet[b]++; }
      else if (!b) otherFtm++;
      else {
        const w = weeks.find((x) => day >= x.start && day <= x.end);
        if (w) w.actual[b]++;
      }
    }
    if (!done || !actual.has(m)) continue;
    if (!b) { other++; continue; }
    actual.get(m)[b]++;
    consumed[b] += rateFor(p, b);
  }

  const delivered = zero();
  for (const a of actual.values()) for (const k of BUCKETS) delivered[k] += a[k];
  const asOfMonth = monthOf(asOf);
  const planToDate = zero();
  for (const [m, p] of c.plan) if (m <= asOfMonth) for (const k of BUCKETS) planToDate[k] += p[k];

  const ftmPlan = c.plan.get(month) || zero();
  const ftmActual = zero();
  for (const w of weeks) for (const k of BUCKETS) ftmActual[k] += w.actual[k];

  const pending = minus(c.budgeted, consumed);
  const budgetedAll = sumOf(c.budgeted), consumedAll = sumOf(consumed);
  return {
    months: c.months.map((m) => ({ month: m, plan: c.plan.get(m), actual: actual.get(m), variance: minus(c.plan.get(m), actual.get(m)) })),
    total: c.total,
    delivered,
    varianceContract: minus(c.total, delivered),
    planToDate,
    varianceToDate: minus(planToDate, delivered),
    unitRate: c.unitRate,
    budgeted: c.budgeted,
    consumed,
    pending,
    amounts: { budgeted: budgetedAll, consumed: consumedAll, pending: budgetedAll - consumedAll,
      pct: budgetedAll ? (consumedAll / budgetedAll) * 100 : null },
    other,
    ftm: {
      month, inContract: c.plan.has(month), plan: ftmPlan, weeks, actual: ftmActual,
      variance: minus(ftmPlan, ftmActual), notYet, other: otherFtm,
      pct: Object.fromEntries(BUCKETS.map((k) => [k, ftmPlan[k] ? (ftmActual[k] / ftmPlan[k]) * 100 : null])),
    },
  };
}

/* ---------------------------- budget consumption -------------------------- */

/**
 * The contract budget against what was billed, month by month, up to asOf.
 * @param c       contract(...)
 * @param ledger  GP Ledger rows
 */
export function consumption(c, ledger, asOf) {
  const asOfMonth = monthOf(asOf);
  const byMonth = new Map();
  const forecast = new Map();
  // Each section's budget, and what it billed.
  const sections = new Map();
  const section = (name) => {
    if (!sections.has(name)) sections.set(name, { section: name, budget: 0, billed: 0 });
    return sections.get(name);
  };
  for (const l of c.lines) section(l.section || 'No section').budget += l.qty * l.freq * l.rate * (1 + (l.asf || 0) - (l.discount || 0));
  for (const r of ledger) {
    if (r.kind !== 'Billing' || !r.start || !Number.isFinite(r.amount)) continue;
    const m = monthOf(r.start);
    if (r.basis === 'Forecast') { forecast.set(m, (forecast.get(m) || 0) + r.amount); continue; }
    if (m > asOfMonth) continue;
    const t = byMonth.get(m) || { month: m, cost: 0, asf: 0, discount: 0, total: 0, unsplit: 0 };
    const sec = MANCOM.billingSection[r.category] || '';
    const rates = c.sectionRates.get(sec);
    section(sec || r.category || 'Other').billed += r.amount;
    t.total += r.amount;
    if (rates) {
      const cost = r.amount / (1 + rates.asf - rates.discount);
      t.cost += cost;
      t.asf += cost * rates.asf;
      t.discount += cost * rates.discount;
    } else {
      // A category with no section: counted in full, not split.
      t.cost += r.amount;
      t.unsplit += r.amount;
    }
    byMonth.set(m, t);
  }
  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  const used = { cost: 0, asf: 0, discount: 0, total: 0, unsplit: 0 };
  for (const t of months) for (const k of Object.keys(used)) used[k] += t[k];
  const last = months.length ? months[months.length - 1].month : '';
  // The next month on the plan that hasn't been billed yet, for a footnote.
  const nextKey = [...forecast.keys()].sort().find((m) => m > last && m <= asOfMonth) || '';
  const pct = (a, b) => (b ? (a / b) * 100 : null);
  return {
    months, used,
    sections: [...sections.values()].map((s) => ({ ...s, pct: pct(s.billed, s.budget) })),
    budget: c.budget, budgetNoMedia: c.budgetNoMedia,
    remaining: c.budget.total - used.total,
    remainingNoMedia: c.budgetNoMedia.total - used.total,
    pct: pct(used.total, c.budget.total),
    pctNoMedia: pct(used.total, c.budgetNoMedia.total),
    next: nextKey ? { month: nextKey, forecast: forecast.get(nextKey) } : null,
  };
}

/* ------------------------------ account health ---------------------------- */

/**
 * The account events and the ad review record, up to asOf.
 * @param ads     Boosted Ads rows
 * @param events  Account Health rows
 */
export function health(ads, events, asOf) {
  const flaggedSet = new Set(MANCOM.flaggedAds);
  const seen = ads.filter((a) => !a.start || a.start <= asOf);
  const byMonth = new Map();
  for (const a of seen) {
    const m = monthOf(a.start) || '';
    const t = byMonth.get(m) || { month: m, ads: 0, flagged: 0, pushed: 0, rejected: 0, appealLost: 0, appealWon: 0 };
    t.ads++;
    if (a.status === 'Flagged') t.flagged++;
    if (a.status === 'Pushed Through & Flagged') t.pushed++;
    if (a.status === 'Rejected') t.rejected++;
    if (a.appeal === 'Rejected') t.appealLost++;
    if (a.appeal === 'Completed') t.appealWon++;
    byMonth.set(m, t);
  }
  const months = [...byMonth.values()].sort((a, b) => (a.month || '9999').localeCompare(b.month || '9999'));
  const flagged = seen.filter((a) => flaggedSet.has(a.status))
    .sort((a, b) => (b.start || '').localeCompare(a.start || '') || (a.material || '').localeCompare(b.material || ''));
  const log = events.filter((e) => e.date && e.date <= asOf).sort((a, b) => b.date.localeCompare(a.date));
  return { months, flagged, log, open: log.filter((e) => !e.resolved).length, undated: events.filter((e) => !e.date).length };
}
