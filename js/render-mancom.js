/* ============================================================================
   render-mancom.js — the Mancom tab: the management deck's pages (account
   health, deliverables, budget consumption, gross profit), worked out from
   the Base for the month picked in the header.

   The numbers come from js/mancom.js and js/finance.js; this file only lays
   them out, with the Boosting & GP tab's cards and tables.
   ========================================================================== */

import { escapeHtml } from './utils.js';
import { state, monthKeyOfState } from './state.js';
import { todayKey } from './dates.js';
import { MANCOM } from './config.js';
import { monthlyGP, monthEnd } from './finance.js';
import {
  BUCKETS, asOfDay, contract, deliverables, consumption, health,
} from './mancom.js';
import { card, kpi, larkBtn, money, num, pctTxt, monthName, AD_HUES } from './render-finance.js';
import { brandKeyOf, brandMeta } from './data.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LABEL = Object.fromEntries(MANCOM.buckets.map((b) => [b.key, b.label]));
const M_PERIODS = MANCOM.periods || {};

const dayTxt = (d) => (d ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : '');
const spanTxt = (a, b) => (a === b ? `${MON[+a.slice(5, 7) - 1]} ${+a.slice(8, 10)}`
  : a.slice(0, 7) === b.slice(0, 7)
  ? `${MON[+a.slice(5, 7) - 1]} ${+a.slice(8, 10)}–${+b.slice(8, 10)}`
  : `${MON[+a.slice(5, 7) - 1]} ${+a.slice(8, 10)}–${MON[+b.slice(5, 7) - 1]} ${+b.slice(8, 10)}`);
const longMonth = (m) => `${LONG[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const sum = (o) => BUCKETS.reduce((n, k) => n + (o?.[k] || 0), 0);

/** A variance: above zero is still to deliver; below zero is past the plan. */
const varTd = (v) => `<td class="${v < 0 ? 'mc-over' : v === 0 ? 'mc-dim' : ''}">${num(v)}</td>`;
const cells = (o, fmt = num) => BUCKETS.map((k) => `<td>${fmt(o?.[k] ?? null)}</td>`).join('');
const headCells = () => BUCKETS.map((k) => `<th>${escapeHtml(LABEL[k])}</th>`).join('');
const brandDot = (name) => {
  const k = brandKeyOf(name);
  return `<span class="fin-dot" style="--c:${k ? brandMeta(k).hue : 'var(--st-unknown)'}"></span>`;
};

/* ------------------------------ account health ---------------------------- */

function eventsHTML(h) {
  if (!h.log.length) {
    return `<p class="fin-none">Nothing logged yet. Add each flag, restriction or suspension of a page to the
      Account Health table in Lark, with its date, and it shows here.</p>`;
  }
  const rows = h.log.map((e) => `<tr>
      <td class="fin-l">${escapeHtml(dayTxt(e.date))}</td>
      <td class="fin-l">${e.page ? `${brandDot(e.page)}${escapeHtml(e.page)}` : '<span class="fin-nil">–</span>'}</td>
      <td class="fin-l">${escapeHtml(e.platform || '–')}</td>
      <td class="fin-l"><b>${escapeHtml(e.event || '–')}</b></td>
      <td class="fin-l mc-wrap">${escapeHtml(e.summary || '')}${e.notes ? `<div class="fin-note">${escapeHtml(e.notes)}</div>` : ''}
        ${/^https?:\/\//i.test(e.link) ? `<div><a class="tlink" href="${escapeHtml(e.link)}" target="_blank" rel="noopener noreferrer">Open ↗</a></div>` : ''}</td>
      <td class="fin-l">${e.resolved ? escapeHtml(dayTxt(e.resolved)) : '<span class="mc-open">Open</span>'}</td>
    </tr>`).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr><th class="fin-l">Date</th><th class="fin-l">Page</th><th class="fin-l">Platform</th>
        <th class="fin-l">Event</th><th class="fin-l">What happened</th><th class="fin-l">Resolved</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

function adRecordHTML(h) {
  if (!h.months.length) return '<p class="fin-none">No ads in Boosted Ads yet.</p>';
  const rows = h.months.map((m) => `<tr>
      <td class="fin-l"><b>${m.month ? escapeHtml(monthName(m.month)) : 'No date'}</b></td>
      <td>${num(m.ads)}</td>
      ${[m.flagged, m.pushed, m.rejected].map((v) => `<td class="${v ? 'mc-flag' : 'mc-dim'}">${num(v)}</td>`).join('')}
      <td class="${m.appealLost ? '' : 'mc-dim'}">${num(m.appealLost)}</td>
      <td class="${m.appealWon ? '' : 'mc-dim'}">${num(m.appealWon)}</td>
    </tr>`).join('');
  const list = h.flagged.map((a) => `<tr>
      <td class="fin-l">${escapeHtml(dayTxt(a.start) || 'No date')}</td>
      <td class="fin-l mc-wrap">${/^https?:\/\//i.test(a.preview)
        ? `<a class="tlink" href="${escapeHtml(a.preview)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.material || 'Ad')}</a>`
        : escapeHtml(a.material || 'Ad')}</td>
      <td class="fin-l">${a.page ? `${brandDot(a.page)}${escapeHtml(a.page)}` : '–'}</td>
      <td class="fin-l">${escapeHtml(a.campaign || '–')}</td>
      <td class="fin-l"><span class="mc-pill" style="--c:${AD_HUES[a.status] || 'var(--st-unknown)'}">${escapeHtml(a.status)}</span></td>
      <td class="fin-l">${a.appeal ? escapeHtml(a.appeal === 'Completed' ? 'Won' : a.appeal === 'Rejected' ? 'Lost' : a.appeal) : '<span class="fin-nil">–</span>'}</td>
    </tr>`).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr><th class="fin-l">Started</th><th>Ads</th><th>Flagged</th><th>Pushed through, flagged</th>
        <th>Rejected</th><th>Appeals lost</th><th>Appeals won</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${h.flagged.length ? `<details class="mc-details">
      <summary>The ${h.flagged.length} flagged or rejected ad${h.flagged.length === 1 ? '' : 's'}, newest first</summary>
      <div class="fin-scroll"><table class="matrix fin-table">
        <thead><tr><th class="fin-l">Started</th><th class="fin-l">Ad</th><th class="fin-l">Page</th>
          <th class="fin-l">Campaign</th><th class="fin-l">Review</th><th class="fin-l">Appeal</th></tr></thead>
        <tbody>${list}</tbody></table></div>
    </details>` : ''}`;
}

/* ------------------------------ deliverables ------------------------------ */

function ftmHTML(d, asOf) {
  const f = d.ftm;
  if (!f.inContract) {
    return `<p class="fin-none">${escapeHtml(longMonth(f.month))} is outside the contract months in Contract Lines, so there is no plan for it.</p>`;
  }
  const weekRows = f.weeks.map((w) => {
    const ahead = w.start > asOf;
    return `<tr class="mc-sub${ahead ? ' mc-ahead' : ''}">
        <td>Delivered ${escapeHtml(spanTxt(w.start, w.end))}${w.end > asOf && !ahead ? ' <span class="fin-tag">so far</span>' : ''}</td>
        ${ahead ? BUCKETS.map(() => '<td class="mc-dim">·</td>').join('') : cells(w.actual)}
        <td>${ahead ? '' : num(sum(w.actual))}</td>
      </tr>`;
  }).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table mc-table">
      <thead><tr><th class="fin-l">${escapeHtml(longMonth(f.month))}</th>${headCells()}<th>All</th></tr></thead>
      <tbody>
        <tr><td>Budgeted</td>${cells(f.plan)}<td>${num(sum(f.plan))}</td></tr>
        ${weekRows}
        <tr class="mc-total"><td>Delivered</td>${cells(f.actual)}<td>${num(sum(f.actual))}</td></tr>
        <tr><td>% delivered</td>${cells(f.pct, (v) => pctTxt(v, 0))}<td>${pctTxt(sum(f.plan) ? (sum(f.actual) / sum(f.plan)) * 100 : null, 0)}</td></tr>
        <tr class="mc-sub"><td>Planned, not posted yet</td>${cells(f.notYet)}<td>${num(sum(f.notYet))}</td></tr>
        <tr class="mc-var"><td>Variance for the month</td>${BUCKETS.map((k) => varTd(f.variance[k])).join('')}${varTd(sum(f.variance))}</tr>
        <tr class="mc-var"><td>Total variance for the contract</td>${BUCKETS.map((k) => varTd(d.varianceContract[k])).join('')}${varTd(sum(d.varianceContract))}</tr>
      </tbody></table></div>
    ${f.other ? `<p class="fin-sub">${f.other} other post${f.other === 1 ? '' : 's'} this month (Story and the like) ${f.other === 1 ? 'is' : 'are'} not a contract deliverable.</p>` : ''}`;
}

function contractHTML(d, month, asOf) {
  const shown = d.months.filter((m) => m.month <= month || m.month <= asOf.slice(0, 7));
  const blocks = shown.map((m) => `
      <tr class="mc-group"><td colspan="${BUCKETS.length + 2}">${escapeHtml(longMonth(m.month))}${m.month === month ? ' <span class="fin-tag">picked</span>' : ''}</td></tr>
      <tr class="mc-sub"><td>Budgeted</td>${cells(m.plan)}<td>${num(sum(m.plan))}</td></tr>
      <tr class="mc-sub"><td>Actual</td>${cells(m.actual)}<td>${num(sum(m.actual))}</td></tr>
      <tr class="mc-sub mc-var"><td>Variance</td>${BUCKETS.map((k) => varTd(m.variance[k])).join('')}${varTd(sum(m.variance))}</tr>`).join('');
  const picked = d.months.find((m) => m.month === month);
  return `<div class="fin-scroll"><table class="matrix fin-table mc-table">
      <thead><tr><th class="fin-l">Variances on deliverables</th>${headCells()}<th>All</th></tr></thead>
      <tbody>
        ${blocks}
        <tr class="mc-total"><td>Total quantity for the contract</td>${cells(d.total)}<td>${num(sum(d.total))}</td></tr>
        <tr><td>Total delivered for the contract</td>${cells(d.delivered)}<td>${num(sum(d.delivered))}</td></tr>
        ${picked ? `<tr><td>Delivered in ${escapeHtml(monthName(month))}</td>${cells(picked.actual)}<td>${num(sum(picked.actual))}</td></tr>` : ''}
        <tr class="mc-var"><td>Total variance for the contract</td>${BUCKETS.map((k) => varTd(d.varianceContract[k])).join('')}${varTd(sum(d.varianceContract))}</tr>
        <tr class="mc-var"><td>Total variance as of ${escapeHtml(dayTxt(asOf))}</td>${BUCKETS.map((k) => varTd(d.varianceToDate[k])).join('')}${varTd(sum(d.varianceToDate))}</tr>
      </tbody></table></div>
    <div class="fin-scroll"><table class="matrix fin-table mc-table mc-amounts">
      <thead><tr><th class="fin-l">At contract rates</th>${headCells()}<th>All</th></tr></thead>
      <tbody>
        <tr class="mc-sub"><td>Unit rate</td>${cells(d.unitRate, money)}<td></td></tr>
        <tr><td>Total budgeted amount</td>${cells(d.budgeted, money)}<td>${money(d.amounts.budgeted)}</td></tr>
        <tr><td>Total consumed amount</td>${cells(d.consumed, money)}<td>${money(d.amounts.consumed)}</td></tr>
        <tr class="mc-var"><td>Total pending to consume</td>${BUCKETS.map((k) => `<td class="${d.pending[k] < 0 ? 'mc-over' : ''}">${money(d.pending[k])}</td>`).join('')}<td>${money(d.amounts.pending)}</td></tr>
        <tr class="mc-total"><td>% of budget consumed</td>${BUCKETS.map((k) => `<td>${pctTxt(d.budgeted[k] ? (d.consumed[k] / d.budgeted[k]) * 100 : null)}</td>`).join('')}<td>${pctTxt(d.amounts.pct, 2)}</td></tr>
      </tbody></table></div>`;
}

/* ---------------------------- budget consumption -------------------------- */

function consumptionHTML(b) {
  const rows = [
    ['Cost', 'cost'], ['ASF', 'asf'], ['Less discount', 'discount'], ['Total', 'total'],
  ];
  const head = `<tr><th class="fin-l"></th><th>Contract budget</th><th>Without paid media</th>
      ${b.months.map((m) => `<th>${escapeHtml(monthName(m.month))}</th>`).join('')}
      <th>Billed to date</th><th>Remaining</th><th>% used</th><th>Remaining without paid media</th><th>% used without paid media</th></tr>`;
  const body = rows.map(([label, k]) => {
    const used = b.used[k], all = b.budget[k], net = b.budgetNoMedia[k];
    return `<tr class="${k === 'total' ? 'mc-total' : 'mc-sub'}">
        <td>${label}</td>
        <td>${money(all)}</td><td>${money(net)}</td>
        ${b.months.map((m) => `<td>${money(m[k])}</td>`).join('')}
        <td class="fin-strong">${money(used)}</td>
        <td>${money(all - used)}</td><td>${pctTxt(all ? (used / all) * 100 : null, 2)}</td>
        <td>${money(net - used)}</td><td>${pctTxt(net ? (used / net) * 100 : null, 2)}</td>
      </tr>`;
  }).join('');
  const sections = b.sections.map((s) => `<tr>
      <td class="fin-l">${escapeHtml(s.section)}</td><td>${money(s.budget)}</td><td>${money(s.billed)}</td>
      <td>${s.pct === null ? '–' : `<span class="fin-use"><i style="width:${Math.min(100, s.pct).toFixed(0)}%"></i></span>${pctTxt(s.pct)}`}</td>
    </tr>`).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table mc-table">
      <thead>${head}</thead><tbody>${body}</tbody></table></div>
    ${b.used.unsplit ? `<p class="fin-sub fin-warn">${money(b.used.unsplit)} of the billing is under a GP Ledger category with no contract section, so it is counted as cost without an ASF and discount split.</p>` : ''}
    ${b.next ? `<p class="fin-sub">${escapeHtml(longMonth(b.next.month))} isn’t billed yet (no actual billing in the GP Ledger); its forecast is ${money(b.next.forecast)}.</p>` : ''}
    <p class="fin-sub">By section of the contract:</p>
    <div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr><th class="fin-l">Section</th><th>Budget</th><th>Billed to date</th><th>Used</th></tr></thead>
      <tbody>${sections}</tbody></table></div>`;
}

/* ------------------------------ gross profit ------------------------------ */

function gpHTML(g, month) {
  if (!g.months.length) return '<p class="fin-none">No rows in the GP Ledger yet.</p>';
  const rows = g.months.map((m) => `<tr class="fin-row--${m.status}${m.month === month ? ' fin-row--picked' : ''}">
      <td class="fin-l"><b>${escapeHtml(monthName(m.month))}</b>${m.status === 'current' ? ' <span class="fin-tag">this month</span>' : ''}</td>
      <td>${money(m.billing)}</td><td>${money(m.cost)}</td><td>${money(m.gp)}</td><td>${pctTxt(m.gpPct)}</td>
      <td>${m.deduction ? money(m.deduction) : '<span class="fin-nil">–</span>'}</td>
      <td>${money(m.final)}</td><td>${pctTxt(m.finalPct)}</td>
      <td class="fin-strong">${pctTxt(m.cum.gpPct)}</td><td class="fin-strong fin-final">${pctTxt(m.cum.finalPct)}</td>
      <td class="fin-l">${escapeHtml(m.basis === 'Mixed' ? 'Actual and forecast' : m.basis)}</td>
    </tr>`).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr><th class="fin-l">Month</th><th>Billing</th><th>Cost</th><th>GP</th><th>GP %</th><th>Deductions</th>
        <th>Final GP</th><th>Final GP %</th><th>GP % to date</th><th>Final GP % to date</th><th class="fin-l">From</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

/* --------------------------------- render --------------------------------- */

export function renderMancom(container) {
  const fin = state.finance;
  if (!fin || fin.status === 'idle' || (fin.status === 'loading' && !fin.rows)) {
    container.innerHTML = `<div class="viewhead"><div class="viewhead__title">Mancom report<small>Reading the tables from Lark…</small></div></div>
      <div class="fkpis">${'<div class="fkpi skel"></div>'.repeat(4)}</div>
      <div class="charts"><div class="card card--wide skel" style="height:300px"></div></div>`;
    return;
  }
  if (fin.status === 'error' && !fin.rows) {
    container.innerHTML = `<div class="statepanel statepanel--error">
        <h2>The report’s tables couldn’t be read</h2>
        <p>${escapeHtml(fin.message || 'Something went wrong while reading Lark.')}</p>
        <div class="statepanel__actions"><button class="btn btn--primary" data-act="reload-finance">Try again</button></div>
      </div>`;
    return;
  }

  const today = todayKey();
  const month = monthKeyOfState();
  // The day the report stands on: the month's end or today, or an earlier day
  // of the month picked under "As of" (the deck is as of the day before Mancom).
  const latest = asOfDay(month, today);
  const picked = state.mancomAsOf;
  const asOf = picked && picked.slice(0, 7) === month && picked <= latest ? picked : latest;
  const started = `${month}-01` <= today;
  const c = contract(fin.rows.contract || []);
  const d = deliverables(state.posts || [], c, month, asOf);
  const b = consumption(c, fin.rows.ledger || [], asOf);
  const h = health(fin.rows.ads || [], fin.rows.health || [], asOf);
  const g = monthlyGP(fin.rows.ledger || [], today, asOf);
  const mediaCost = c.budget.cost - c.budgetNoMedia.cost;

  const notes = [];
  for (const x of fin.failed || []) {
    if (['contract', 'health', 'ledger', 'ads'].includes(x.key)) {
      notes.push(`${escapeHtml(x.title)}: ${x.error ? escapeHtml(x.error.message || 'couldn’t be read') : 'the table isn’t in the Base'}.`);
    }
  }
  for (const p of fin.problems || []) if (/^(Contract Lines|Account Health)/.test(p)) notes.push(escapeHtml(p));
  if (!c.lines.length) notes.push('Contract Lines has no lines, so there is no plan or budget to measure against.');
  if (c.skipped) notes.push(`${c.skipped} contract line${c.skipped === 1 ? ' has' : 's have'} no Qty, Freq or Rate and ${c.skipped === 1 ? 'is' : 'are'} left out.`);
  if (c.undated) notes.push(`${c.undated} deliverable line${c.undated === 1 ? ' has' : 's have'} no From or To month, so ${c.undated === 1 ? 'it isn’t' : 'they aren’t'} in the monthly plan.`);
  const callout = notes.length ? `<div class="fin-callout">Some numbers may be missing: ${notes.join(' ')}</div>` : '';

  const ftm = d.ftm;
  const ftmSplit = BUCKETS.map((k) => `${escapeHtml(LABEL[k].split(' ')[0])} ${pctTxt(ftm.pct[k], 0)}`).join(' · ');

  const head = `<div class="viewhead">
      <div class="viewhead__title">Mancom report · ${escapeHtml(longMonth(month))}
        <small>As of ${escapeHtml(dayTxt(asOf))} · from the Posts, Contract Lines, GP Ledger, Boosted Ads and Account Health tables in Lark</small>
      </div>
      <div class="viewhead__nav">
        ${started ? `<label class="mc-asof" title="The day the report stands on: posts, billing and GP up to this day">As of
          <input type="date" data-act="mancom-asof" min="${month}-01" max="${latest}" value="${asOf}">
        </label>
        ${asOf !== latest ? `<button type="button" class="btn btn--ghost" data-act="mancom-asof" title="Back to ${escapeHtml(dayTxt(latest))}">Latest</button>` : ''}` : ''}
        ${larkBtn('contract', 'Contract Lines in Lark')}
      </div>
    </div>`;

  const kpis = `<div class="fkpis">
      ${kpi(`Delivered in ${escapeHtml(monthName(month))}`, ftm.inContract ? `${num(sum(ftm.actual))} <span class="mc-of">of ${num(sum(ftm.plan))}</span>` : '–',
        ftm.inContract ? ftmSplit : 'outside the contract months')}
      ${kpi('Deliverables budget consumed', pctTxt(d.amounts.pct, 1),
        `${money(d.amounts.consumed)} of ${money(d.amounts.budgeted)} at contract rates`)}
      ${kpi('Budget consumed', pctTxt(b.pct, 2),
        `${money(b.used.total)} billed of ${money(b.budget.total)} · ${pctTxt(b.pctNoMedia, 2)} leaving out the ${money(mediaCost)} paid media`)}
      ${kpi(`GP to date`, pctTxt(g.asOf.finalPct), `after deductions · ${pctTxt(g.asOf.gpPct)} before · as of ${escapeHtml(dayTxt(asOf))}`, 'good')}
    </div>`;

  const healthCards = [
    card('Account events', 'Flags, restrictions and suspensions of the pages, from the Account Health table. Newest first.',
      eventsHTML(h), { wide: true, tail: larkBtn('health', h.log.length ? 'Open in Lark' : 'Add in Lark') }),
    card('Ad review record', 'Ads Meta flagged or rejected, by the month they started, from Boosted Ads.',
      adRecordHTML(h), { wide: true, tail: larkBtn('ads') }),
  ];
  const deliverableCards = [
    card(`${monthName(month)}: deliverables for the month`,
      `Posts marked Posted in the Posts table, one post one deliverable, ${M_PERIODS[month] ? 'in the date splits the Mancom deck uses for this month' : 'week by week, Monday to Sunday'}.`,
      ftmHTML(d, asOf), { wide: true, tail: larkBtn('posts', 'Posts in Lark') }),
    card('Total contract deliverables', `The plan is the deliverable lines in Contract Lines. Variance is the plan less what was delivered: <span class="mc-over">below zero</span> is more than the plan.`,
      contractHTML(d, month, asOf), { wide: true, tail: larkBtn('contract') }),
  ];
  const budgetCards = [
    card('Budget consumption', `The contract budget (every line, plus ASF, less the discount) against what was billed: the GP Ledger’s actual billing rows, up to ${escapeHtml(dayTxt(asOf))}.`,
      consumptionHTML(b), { wide: true, tail: larkBtn('ledger', 'GP Ledger in Lark') }),
  ];
  const gpCards = [
    card('Gross profit, month by month', 'The months still ahead are the forecast. Week by week is on the Boosting &amp; GP tab.',
      gpHTML(g, month), { wide: true, tail: '<button type="button" class="btn btn--ghost fin-lark" data-act="set-view" data-view="finance">Week by week</button>' }),
  ];

  const rules = `<ul class="fin-rules">
      <li><b>Deliverables</b>: every post marked Posted in the Posts table, dated in the month, counts once (a crosspost too) towards the line its type belongs to:
        Static Post to Static; Reels/Shorts and Dynamic/Moving to Reels / Motion; Album/Carousels to Carousel; a post tagged KOL/UGC Shares to KOL / UGC, whatever its format.
        Stories and other types aren’t contract deliverables.</li>
      <li><b>The plan</b> is the Qty of each deliverable line in Contract Lines, every month from its From to its To. To change the plan from some month on, end the old line (To) and add a new one (From), so the months before keep their plan.</li>
      <li><b>Consumed amount</b> is each delivered post at its line’s Rate, for the section its brand is charged to.</li>
      <li><b>Budget</b> is Qty × Freq × Rate for every contract line, plus its ASF, less its discount. <i>Without paid media</i> leaves out the lines ticked Paid Media.</li>
      <li><b>Billed</b> is the GP Ledger’s actual billing, the monthly charge with ASF in and the discount out. It is split back into cost, ASF and discount at the rates of the section it’s billed under.</li>
      <li><b>Periods</b>: a month the Mancom deck splits by date (December 2026: 1–9, 10–16, 17–23, 24–31) shows the deck’s own splits. Any other month is shown in normal weeks, Monday to Sunday, the weeks on the Boosting &amp; GP tab.</li>
      <li><b>As of</b>: the report stands on the last day of the month picked in the header, or today if that’s sooner. Pick an earlier day under <i>As of</i> to see the report as it stood then, like the deck (as of the day before Mancom).</li>
    </ul>`;

  container.innerHTML = `${head}${callout}${kpis}
    <h2 class="fin-section">Account health</h2>
    <div class="charts">${healthCards.join('')}</div>
    <h2 class="fin-section">Deliverables</h2>
    <div class="charts">${deliverableCards.join('')}</div>
    <h2 class="fin-section">Budget consumption</h2>
    <div class="charts">${budgetCards.join('')}</div>
    <h2 class="fin-section">Gross profit</h2>
    <div class="charts">${gpCards.join('')}
      ${card('How these numbers are worked out', '', rules, { wide: true })}
    </div>`;
}
