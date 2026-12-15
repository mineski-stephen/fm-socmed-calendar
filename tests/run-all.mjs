/*
 * Offline tests: no browser, no network, no Lark. `npm test` (or
 * `node tests/run-all.mjs`). The numbers are made up for the tests; the real
 * figures live in Lark only.
 *
 *   - js/finance.js: ISO weeks, which ledger rows count (Actual or Forecast),
 *     the even spread per day, GP / final GP to date, boosting totals.
 *   - js/editor.js: how Lark cells become form values and back (times, dates,
 *     selects), and that a blank is never written as a value.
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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
