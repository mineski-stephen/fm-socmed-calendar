/*
 * Offline tests: no browser, no network, no Lark. `npm test` (or
 * `node tests/run-all.mjs`). The numbers are made up for the tests; the real
 * figures live in Lark only.
 *
 *   - js/finance.js: ISO weeks, which ledger rows count (Actual or Forecast),
 *     the even spread per day, GP / final GP to date, boosting totals.
 *   - js/editor.js: how Lark cells become form values and back (times, dates,
 *     selects), and that a blank is never written as a value.
 *   - js/mancom.js and monthlyGP: the Mancom report (reporting weeks, the
 *     contract plan and budget, deliverables, budget consumption, account
 *     health, GP by month).
 */
import assert from 'node:assert/strict';

// The modules expect a browser around them; give them just enough of one.
const store = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
};
globalThis.location = { origin: 'http://127.0.0.1:9128', pathname: '/', search: '', hash: '', protocol: 'http:' };
globalThis.localStorage = store();
globalThis.sessionStorage = store();
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let passed = 0, failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err.message.split('\n').join('\n       ')}`);
  }
}
const near = (a, b, eps = 1e-6, what = '') => assert.ok(Math.abs(a - b) < eps, `${what} expected ${b}, got ${a}`);

const F = await import('../js/finance.js');

console.log('finance.js');

await test('ISO weeks: W50 is Dec 7-13, 2026 has a W53, Jan 4 2027 starts W1', () => {
  const w50 = F.isoWeek('2026-12-09');
  assert.equal(w50.key, '2026-W50');
  assert.equal(w50.monday, '2026-12-07');
  assert.equal(w50.sunday, '2026-12-13');
  assert.equal(F.isoWeek('2026-12-28').key, '2026-W53');
  assert.equal(F.isoWeek('2027-01-03').key, '2026-W53');
  assert.equal(F.isoWeek('2027-01-04').key, '2027-W01');
});

await test('days(): every day from Start to End, and a bad End means one day', () => {
  assert.deepEqual(F.days('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(F.days('2026-12-30', ''), ['2026-12-30']);
  assert.deepEqual(F.days('2026-12-30', '2026-12-01'), ['2026-12-30']);
});

const row = (kind, category, start, end, amount, basis) => ({ item: `${kind} ${category} ${start} ${basis}`, kind, category, start, end, amount, basis });

await test('chooseLedger: ended month uses Actual, running month the larger, lone groups their only basis', () => {
  const today = '2026-12-15';
  const ledger = [
    row('Billing', 'Retainer', '2026-11-01', '2026-11-30', 900, 'Actual'),
    row('Billing', 'Retainer', '2026-11-01', '2026-11-30', 1000, 'Forecast'),   // ended: Actual (900) wins
    row('Cost', 'Paid ads', '2026-12-01', '2026-12-31', 200, 'Actual'),
    row('Cost', 'Paid ads', '2026-12-01', '2026-12-31', 300, 'Forecast'),       // running: larger (Forecast 300)
    row('Cost', 'Talent', '2026-12-01', '2026-12-31', 500, 'Actual'),
    row('Cost', 'Talent', '2026-12-01', '2026-12-31', 400, 'Forecast'),         // running: larger (Actual 500)
    row('Billing', 'Event', '2027-01-01', '2027-01-31', 700, 'Forecast'),       // no actual: Forecast
    row('Deduction', 'Allowance', '2026-10-01', '2026-10-31', 50, ''),          // no basis counts as Actual
    { kind: 'Cost', category: 'Broken', start: '', end: '', amount: 10, basis: 'Actual' },   // skipped
  ];
  const { decisions, skipped } = F.chooseLedger(ledger, today);
  const use = (k, c, m) => decisions.find((d) => d.kind === k && d.category === c && d.month === m)?.use;
  assert.equal(use('Billing', 'Retainer', '2026-11'), 'Actual');
  assert.equal(use('Cost', 'Paid ads', '2026-12'), 'Forecast');
  assert.equal(use('Cost', 'Talent', '2026-12'), 'Actual');
  assert.equal(use('Billing', 'Event', '2027-01'), 'Forecast');
  assert.equal(use('Deduction', 'Allowance', '2026-10'), 'Actual');
  assert.equal(skipped.length, 1);
});

await test('weeklyGP: amounts spread evenly per day, GP and final GP to date', () => {
  // One week, Mon Dec 7 to Sun Dec 13 2026 (W50): billing 7,000, cost 2,800,
  // loan interest 70, allowance 630. And W51 billing 700 for one day only.
  const ledger = [
    row('Billing', 'Retainer', '2026-12-07', '2026-12-13', 7000, 'Actual'),
    row('Cost', 'Talent', '2026-12-07', '2026-12-13', 2800, 'Actual'),
    row('Deduction', 'Loan interest', '2026-12-07', '2026-12-13', 70, 'Actual'),
    row('Deduction', 'Allowance', '2026-12-07', '2026-12-13', 630, 'Actual'),
    row('Billing', 'Retainer', '2026-12-14', '2026-12-14', 700, 'Actual'),
  ];
  const m = F.weeklyGP(ledger, '2026-12-15');
  assert.deepEqual(m.weeks.map((w) => w.label), ['W50', 'W51']);
  const [w50, w51] = m.weeks;
  near(w50.billing, 7000, 1e-6, 'W50 billing');
  near(w50.gp, 4200, 1e-6, 'W50 GP');
  near(w50.gpPct, 60, 1e-9, 'W50 GP%');
  near(w50.final, 3500, 1e-6, 'W50 final');
  near(w50.finalPct, 50, 1e-9, 'W50 final %');
  near(w50.cum.afterInterestPct, (4200 - 70) / 7000 * 100, 1e-9, 'after interest %');
  assert.equal(w50.status, 'past');
  assert.equal(w51.status, 'current');
  assert.equal(m.lastFull.label, 'W50');
  assert.equal(m.current.label, 'W51');
  near(m.totals.billing, 7700, 1e-6, 'total billing');
  near(m.totals.finalPct, (7700 - 2800 - 700) / 7700 * 100, 1e-9, 'total final %');
});

await test('weeklyGP: a row across two weeks is split by its days', () => {
  // Sat Dec 12 to Tue Dec 15: 2 days in W50, 2 days in W51.
  const m = F.weeklyGP([row('Billing', 'Retainer', '2026-12-12', '2026-12-15', 400, 'Actual')], '2026-12-31');
  near(m.weeks[0].billing, 200, 1e-9, 'W50 share');
  near(m.weeks[1].billing, 200, 1e-9, 'W51 share');
});

await test('weeklyGP: empty weeks between rows are filled in, so the chart has no gaps', () => {
  const m = F.weeklyGP([
    row('Billing', 'A', '2026-11-02', '2026-11-02', 100, 'Actual'),
    row('Billing', 'A', '2026-11-23', '2026-11-23', 100, 'Actual'),
  ], '2026-12-31');
  assert.deepEqual(m.weeks.map((w) => w.label), ['W45', 'W46', 'W47', 'W48']);
});

await test('boosting: totals, utilisation and cost per click', () => {
  const b = F.boosting({
    campaigns: [
      { campaign: 'A', brand: 'FUNaloMAX', status: 'Completed', start: '2026-11-01', end: '2026-11-07', budget: 1000, spent: 800, impressions: 100000, reach: 50000, clicks: 400, linkClicks: 100 },
      { campaign: 'B', brand: 'Solaire Online', status: 'Ongoing', start: '2026-12-10', end: '2026-12-20', budget: 1000, spent: 200, impressions: 20000, reach: 9000, clicks: 100, linkClicks: 20 },
    ],
  }, '2026-12-15');
  near(b.totals.budget, 2000, 1e-9, 'budget');
  near(b.totals.spent, 1000, 1e-9, 'spent');
  near(b.totals.utilisation, 50, 1e-9, 'utilisation');
  near(b.totals.cpc, 1000 / 500, 1e-9, 'CPC');
  near(b.totals.cpm, 1000 / 120000 * 1000, 1e-9, 'CPM');
});

console.log('editor.js');

const { _test: E } = await import('../js/editor.js');

await test('times: "5:00 PM" <-> "17:00", words stay words', () => {
  assert.equal(E.timeIn('5:00 PM'), '17:00');
  assert.equal(E.timeIn('12:30 am'), '00:30');
  assert.equal(E.timeIn('12:00 PM'), '12:00');
  assert.equal(E.timeIn('9:05'), '09:05');
  assert.equal(E.timeIn('after the match'), 'after the match');
  assert.equal(E.timeOut('17:00'), '5:00 PM');
  assert.equal(E.timeOut('00:30'), '12:30 AM');
  assert.equal(E.timeOut('after the match'), 'after the match');
});

await test('cells -> form: dates are Manila days, selects are names', () => {
  // Midnight Dec 15 2026 in UTC+8 is 16:00 UTC on Dec 14.
  assert.equal(E.fromCell('date', Date.UTC(2026, 11, 14, 16, 0)), '2026-12-15');
  assert.equal(E.fromCell('select', 'Posted'), 'Posted');
  assert.deepEqual(E.fromCell('multi', ['Facebook', 'Instagram']), ['Facebook', 'Instagram']);
  assert.equal(E.fromCell('checkbox', true), true);
  assert.equal(E.fromCell('checkbox', undefined), false);
});

await test('form -> cells: blanks become null (only sent when someone cleared a field)', () => {
  assert.equal(E.toCell('text', '   ', []), null);
  assert.equal(E.toCell('date', '', []), null);
  assert.equal(E.toCell('multi', [], ['Facebook']), null);
  assert.equal(E.toCell('time', '17:00', []), '5:00 PM');
  assert.equal(E.toCell('date', '2026-12-15', []), Date.UTC(2026, 11, 14, 16, 0));
});

await test('form -> cells: selects use Lark’s own spelling of the option', () => {
  assert.equal(E.toCell('select', 'posted', ['Posted', 'Scheduled']), 'Posted');
  assert.deepEqual(E.toCell('multi', ['facebook', 'INSTAGRAM'], ['Facebook', 'Instagram']), ['Facebook', 'Instagram']);
});

await test('same(): order of a multi-select and line endings don’t count as changes', () => {
  assert.ok(E.same('multi', ['Instagram', 'Facebook'], ['Facebook', 'Instagram']));
  assert.ok(E.same('area', 'a\r\nb ', 'a\nb'));
  assert.ok(!E.same('text', 'a', 'b'));
});

await test('every form field has a group, and the required ones are Posting Date and Brand', () => {
  for (const f of E.FORM) assert.ok(f.group, `${f.name} has no group`);
  assert.deepEqual(E.FORM.filter((f) => f.required).map((f) => f.name).sort(), ['Brand', 'Posting Date']);
});

const M = await import('../js/mancom.js');

console.log('mancom.js');

await test('reportWeeks: the deck’s own splits (Dec 2026 = 1-9, 10-16, 17-23, 24-31), else Monday to Sunday', () => {
  const span = (m, o) => M.reportWeeks(m, o).map((w) => `${+w.start.slice(8)}-${+w.end.slice(8)}`);
  assert.deepEqual(span('2026-12'), ['1-9', '10-16', '17-23', '24-31']);
  assert.deepEqual(span('2026-11'), ['1-1', '2-8', '9-15', '16-22', '23-29', '30-30']);
  assert.deepEqual(span('2027-02'), ['1-7', '8-14', '15-21', '22-28']);
  // Splits that leave a gap are not used: the month falls back to normal weeks.
  assert.deepEqual(span('2026-12', { periods: { '2026-12': ['1-9', '12-31'] } }), ['1-6', '7-13', '14-20', '21-27', '28-31']);
  for (const m of ['2026-09', '2026-10', '2026-12', '2027-01', '2027-02']) {
    const w = M.reportWeeks(m);
    assert.equal(w[0].start, `${m}-01`, `${m} starts on the 1st`);
    assert.equal(w[w.length - 1].end, F.monthEnd(m), `${m} ends on its last day`);
    for (let i = 1; i < w.length; i++) assert.equal(w[i].start, F.addDays(w[i - 1].end, 1), `${m} has no gaps`);
  }
});

await test('asOfDay: the end of the month picked, or today if sooner', () => {
  assert.equal(M.asOfDay('2026-11', '2026-12-17'), '2026-11-30');
  assert.equal(M.asOfDay('2026-12', '2026-12-17'), '2026-12-17');
  assert.equal(M.asOfDay('2027-01', '2026-12-17'), '2026-12-17');
});

// A made-up contract: Static and Reel lines from September, a KOL line from
// October, a paid media line, and a line with no rate (left out).
const line = (o) => ({ asf: 0.125, discount: 0.05, paidMedia: false, from: '2026-09-01', to: '2026-11-01', ...o });
const LINES = [
  line({ line: 'A static', section: 'FUNaloMAX & Studios', deliverable: 'Static', qty: 2, freq: 3, rate: 100 }),
  line({ line: 'B reels', section: 'Solaire Online', deliverable: 'Reel', qty: 1, freq: 3, rate: 300 }),
  line({ line: 'A KOL', section: 'FUNaloMAX & Studios', deliverable: 'KOL', qty: 1, freq: 2, rate: 200, from: '2026-10-01', to: '2026-11-30' }),
  line({ line: 'Paid media', section: 'Paid ads & boosting', deliverable: null, qty: 1, freq: 1, rate: 1000, discount: 0.025, paidMedia: true, from: null, to: null }),
  line({ line: 'No rate', section: 'Solaire Online', deliverable: 'Carousel', qty: 1, freq: 3, rate: null }),
];

await test('contract: the monthly plan, the budget with and without paid media', () => {
  const c = M.contract(LINES);
  assert.deepEqual(c.months, ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(c.plan.get('2026-09'), { Static: 2, Reel: 1, Carousel: 0, KOL: 0 });
  assert.deepEqual(c.plan.get('2026-11'), { Static: 2, Reel: 1, Carousel: 0, KOL: 1 });
  assert.deepEqual(c.total, { Static: 6, Reel: 3, Carousel: 0, KOL: 2 });
  assert.deepEqual(c.budgeted, { Static: 600, Reel: 900, Carousel: 0, KOL: 400 });
  assert.equal(c.unitRate.Carousel, null);
  assert.equal(c.skipped, 1);
  near(c.budget.cost, 2900, 1e-9, 'cost');
  near(c.budget.asf, 362.5, 1e-9, 'ASF');
  near(c.budget.discount, 120, 1e-9, 'discount');
  near(c.budget.total, 3142.5, 1e-9, 'total');
  near(c.budgetNoMedia.total, 2042.5, 1e-9, 'total without paid media');
});

await test('deliverables: posted posts by line, variance, consumed amount, the month week by week', () => {
  const post = (dateKey, typeKey, statusKey = 'posted', brandKey = 'funalomax') => ({ dateKey, typeKey, statusKey, brandKey });
  const posts = [
    post('2026-09-03', 'static'), post('2026-09-10', 'static'),
    post('2026-09-12', 'reels', 'posted', 'solaire-online'),
    post('2026-09-15', 'story'),                                   // not a deliverable
    post('2026-10-01', 'static'), post('2026-10-02', 'static'), post('2026-10-03', 'static'),
    post('2026-10-09', 'ugc', 'posted', 'solaire-online'),         // KOL, whatever its format
    post('2026-11-05', 'static'), post('2026-11-12', 'dynamic'),   // dynamic counts as Reel
    post('2026-11-20', 'static', 'scheduled'),                     // planned, not posted yet
  ];
  const d = M.deliverables(posts, M.contract(LINES), '2026-11', '2026-11-15');
  assert.deepEqual(d.months.map((m) => m.actual), [
    { Static: 2, Reel: 1, Carousel: 0, KOL: 0 },
    { Static: 3, Reel: 0, Carousel: 0, KOL: 1 },
    { Static: 1, Reel: 1, Carousel: 0, KOL: 0 },
  ]);
  assert.deepEqual(d.months[1].variance, { Static: -1, Reel: 1, Carousel: 0, KOL: 0 });
  assert.deepEqual(d.delivered, { Static: 6, Reel: 2, Carousel: 0, KOL: 1 });
  assert.deepEqual(d.varianceContract, { Static: 0, Reel: 1, Carousel: 0, KOL: 1 });
  assert.deepEqual(d.varianceToDate, { Static: 0, Reel: 1, Carousel: 0, KOL: 1 });
  // Each post at its line's rate; a brand with no line of its own uses the average rate.
  assert.deepEqual(d.consumed, { Static: 600, Reel: 600, Carousel: 0, KOL: 200 });
  near(d.amounts.pct, 1400 / 1900 * 100, 1e-9, '% consumed');
  assert.equal(d.other, 1);
  const f = d.ftm;
  assert.deepEqual(f.weeks.map((w) => w.actual.Static + w.actual.Reel), [0, 1, 1, 0, 0, 0]);
  assert.deepEqual(f.actual, { Static: 1, Reel: 1, Carousel: 0, KOL: 0 });
  assert.deepEqual(f.notYet, { Static: 1, Reel: 0, Carousel: 0, KOL: 0 });
  assert.deepEqual(f.variance, { Static: 1, Reel: 0, Carousel: 0, KOL: 1 });
  assert.equal(f.pct.Static, 50);
  assert.equal(f.pct.Carousel, null);
});

await test('consumption: actual billing split back by section rates, up to the as-of month', () => {
  const bill = (category, start, amount, basis = 'Actual') => ({ kind: 'Billing', category, start, end: start, amount, basis });
  const ledger = [
    bill('FUNaloMAX & Studios SMM', '2026-09-01', 1075),   // cost 1,000 + 12.5% ASF - 5% discount
    bill('Paid ads', '2026-10-01', 1100),                  // cost 1,000 + 12.5% ASF - 2.5% discount
    bill('Mystery', '2026-10-01', 50),                     // no section: counted, not split
    bill('FUNaloMAX & Studios SMM', '2026-11-01', 999, 'Forecast'),
    bill('Solaire Online SMM', '2026-12-01', 500),         // after the as-of month
    { kind: 'Cost', category: 'Talent', start: '2026-09-01', end: '2026-09-30', amount: 400, basis: 'Actual' },
  ];
  const b = M.consumption(M.contract(LINES), ledger, '2026-11-15');
  assert.deepEqual(b.months.map((m) => m.month), ['2026-09', '2026-10']);
  near(b.months[0].cost, 1000, 1e-9, 'Sep cost');
  near(b.months[0].asf, 125, 1e-9, 'Sep ASF');
  near(b.months[0].discount, 50, 1e-9, 'Sep discount');
  near(b.used.total, 2225, 1e-9, 'billed');
  near(b.used.unsplit, 50, 1e-9, 'unsplit');
  near(b.remaining, 3142.5 - 2225, 1e-9, 'remaining');
  near(b.pctNoMedia, 2225 / 2042.5 * 100, 1e-9, '% without paid media');
  assert.deepEqual(b.next, { month: '2026-11', forecast: 999 });
  const sec = Object.fromEntries(b.sections.map((x) => [x.section, x]));
  near(sec['FUNaloMAX & Studios'].budget, 1000 * 1.075, 1e-9, 'section budget');
  near(sec['Paid ads & boosting'].pct, 100, 1e-9, 'paid media used');
  assert.equal(sec['Solaire Online'].billed, 0);
});

await test('health: ad review by month, flagged ads newest first, the account log up to as-of', () => {
  const ads = [
    { material: 'A', start: '2026-10-05', status: 'Rejected', appeal: 'Rejected' },
    { material: 'B', start: '2026-10-07', status: 'Pushed Through & Flagged', appeal: 'Completed' },
    { material: 'C', start: '2026-11-02', status: 'Completed', appeal: '' },
    { material: 'D', start: '2026-12-20', status: 'Flagged', appeal: '' },        // after as-of
  ];
  const events = [
    { date: '2026-10-01', event: 'Flagged', resolved: '2026-10-03' },
    { date: '2026-11-10', event: 'Restricted', resolved: '' },
    { date: '2026-12-05', event: 'Suspended', resolved: '' },                    // after as-of
    { date: '', event: 'Other', resolved: '' },                                  // no date
  ];
  const h = M.health(ads, events, '2026-11-30');
  assert.deepEqual(h.months.map((m) => [m.month, m.ads, m.pushed, m.rejected, m.appealLost, m.appealWon]),
    [['2026-10', 2, 1, 1, 1, 1], ['2026-11', 1, 0, 0, 0, 0]]);
  assert.deepEqual(h.flagged.map((a) => a.material), ['B', 'A']);
  assert.deepEqual(h.log.map((e) => e.date), ['2026-11-10', '2026-10-01']);
  assert.equal(h.open, 1);
  assert.equal(h.undated, 1);
});

await test('monthlyGP: GP by month, the basis used, and GP to an as-of day', () => {
  const ledger = [
    row('Billing', 'Retainer', '2026-11-01', '2026-11-30', 3000, 'Actual'),
    row('Cost', 'Talent', '2026-11-01', '2026-11-30', 1200, 'Actual'),
    row('Deduction', 'Allowance', '2026-11-01', '2026-11-30', 300, 'Actual'),
    row('Billing', 'Retainer', '2026-12-01', '2026-12-31', 3100, 'Forecast'),
    row('Cost', 'Talent', '2026-12-01', '2026-12-31', 1240, 'Forecast'),
  ];
  const g = F.monthlyGP(ledger, '2026-12-16', '2026-11-30');
  assert.deepEqual(g.months.map((m) => [m.month, m.status, m.basis]), [['2026-11', 'past', 'Actual'], ['2026-12', 'current', 'Forecast']]);
  const [nov, dec] = g.months;
  near(nov.gpPct, 60, 1e-9, 'Nov GP %');
  near(nov.finalPct, 50, 1e-9, 'Nov final GP %');
  near(dec.cum.billing, 6100, 1e-9, 'billing to the end of Dec');
  near(g.asOf.billing, 3000, 1e-9, 'billing as of Nov 30');
  near(g.asOf.finalPct, 50, 1e-9, 'final GP % as of Nov 30');
  const mid = F.monthlyGP(ledger, '2026-12-16', '2026-12-16');
  near(mid.asOf.billing, 3000 + 3100 * 16 / 31, 1e-6, 'billing as of Dec 16');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
