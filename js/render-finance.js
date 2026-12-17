/* ============================================================================
   render-finance.js — the Boosting & GP tab.

   Reads state.finance (filled by main.js from js/finance-load.js) and draws
   it with the same cards, charts and tables as the Stats tab. The numbers
   themselves come from js/finance.js; nothing here does arithmetic beyond
   formatting.
   ========================================================================== */

import { escapeHtml } from './utils.js';
import { state, monthKeyOfState } from './state.js';
import { todayKey } from './dates.js';
import { svgWrap, donut, legend } from './charts.js';
import { weeklyGP, boosting, isoWeek, weekSpan } from './finance.js';
import { brandKeyOf, brandMeta } from './data.js';

/* -------------------------------- format ---------------------------------- */

const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 });
const peso2 = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

const money = (n) => (Number.isFinite(n) ? peso.format(Math.round(n)) : '–');
const money2 = (n) => (Number.isFinite(n) ? peso2.format(n) : '–');
const num = (n) => (Number.isFinite(n) ? count.format(n) : '–');
const pctTxt = (n, d = 1) => (Number.isFinite(n) ? `${n.toFixed(d)}%` : '–');

/** "₱1.2M" / "₱850K" for an axis. */
function short(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return `₱${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `₱${Math.round(n / 1e3)}K`;
  return `₱${Math.round(n)}`;
}

const brandHue = (name) => {
  const k = brandKeyOf(name);
  return k ? brandMeta(k).hue : 'var(--st-unknown)';
};

const card = (title, hint, body, { wide = false, tail = '' } = {}) =>
  `<section class="card${wide ? ' card--wide' : ''}">
     <div class="card__head fin-head">
       <div>
         <h3 class="card__title">${escapeHtml(title)}</h3>
         ${hint ? `<p class="card__hint">${hint}</p>` : ''}
       </div>
       ${tail}
     </div>
     <div class="card__body">${body}</div>
   </section>`;

const larkBtn = (key, label = 'Open in Lark') =>
  `<button type="button" class="btn btn--ghost fin-lark" data-act="open-lark" data-table="${key}">${escapeHtml(label)} ↗</button>`;

/* --------------------------------- charts --------------------------------- */

function niceTop(v, steps = [1, 2, 2.5, 5, 10]) {
  if (!(v > 0)) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const s of steps) if (s * mag >= v) return s * mag;
  return 10 * mag;
}

/** Shared frame: columns per week, a y axis, the current week shaded. */
function frame(weeks, { width, height, padL = 56, padR = 14, padT = 26, padB = 36, top, fmt }) {
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const colW = plotW / Math.max(1, weeks.length);
  const xMid = (i) => padL + colW * (i + 0.5);
  const y = (v) => padT + plotH - (v / top) * plotH;
  const grid = [0, top / 2, top].map((t) => `
      <line class="grid" x1="${padL}" y1="${y(t).toFixed(1)}" x2="${width - padR}" y2="${y(t).toFixed(1)}"/>
      <text x="${padL - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end" class="t-mut">${escapeHtml(fmt(t))}</text>`).join('');
  const every = colW < 26 ? 2 : 1;
  const ticks = weeks.map((w, i) => (i % every && w.status !== 'current') ? '' : `
      <text x="${xMid(i).toFixed(1)}" y="${height - 14}" text-anchor="middle" class="t-day${w.status === 'current' ? ' t-now' : ''}">${escapeHtml(w.label)}</text>`).join('');
  const years = weeks.map((w, i) => (i && w.year !== weeks[i - 1].year) ? `
      <line class="fin-yr" x1="${(padL + colW * i).toFixed(1)}" y1="${padT - 6}" x2="${(padL + colW * i).toFixed(1)}" y2="${padT + plotH}"/>
      <text x="${(padL + colW * i + 4).toFixed(1)}" y="${padT - 10}" class="t-day">${w.year}</text>` : '').join('');
  const ci = weeks.findIndex((w) => w.status === 'current');
  const now = ci < 0 ? '' : `
      <rect class="fin-now" x="${(padL + colW * ci).toFixed(1)}" y="${padT - 6}" width="${colW.toFixed(1)}" height="${(plotH + 6).toFixed(1)}" rx="4"/>
      <text x="${xMid(ci).toFixed(1)}" y="${padT - 10}" text-anchor="middle" class="t-day t-now">This week</text>`;
  return { plotW, plotH, colW, xMid, y, base: padT + plotH, back: `${now}${grid}${years}`, ticks };
}

/** The to-date GP% per week: the headline line. */
function gpLineChart(weeks, lastFull) {
  const width = 980, height = 300;
  const maxV = Math.max(10, ...weeks.map((w) => Math.max(w.cum.gpPct ?? 0, w.cum.finalPct ?? 0)));
  const top = Math.min(100, Math.ceil((maxV + 8) / 10) * 10);
  const f = frame(weeks, { width, height, top, fmt: (v) => `${Math.round(v)}%` });
  const ci = weeks.findIndex((w) => w.status === 'current');
  const split = ci < 0 ? weeks.length - 1 : ci;   // solid up to this week, dashed after

  const series = [
    { key: 'gpPct', label: 'GP to date (before deductions)', hue: 'var(--accent)' },
    { key: 'finalPct', label: 'Final GP to date (after deductions)', hue: 'var(--st-posted)' },
  ];
  const paths = series.map((s) => {
    const pts = weeks.map((w, i) => ({ i, v: w.cum[s.key] })).filter((p) => Number.isFinite(p.v));
    const seg = (list) => list.map((p, k) => `${k ? 'L' : 'M'}${f.xMid(p.i).toFixed(1)} ${f.y(p.v).toFixed(1)}`).join(' ');
    const solid = pts.filter((p) => p.i <= split);
    const dashed = pts.filter((p) => p.i >= split);
    const dots = pts.map((p) => {
      const w = weeks[p.i];
      const tip = `${w.label} (${w.span}): ${s.label} ${pctTxt(p.v)}${w.status === 'future' ? ', on the forecast' : ''}`;
      return `<g><title>${escapeHtml(tip)}</title><circle cx="${f.xMid(p.i).toFixed(1)}" cy="${f.y(p.v).toFixed(1)}" r="${w.status === 'future' ? 3.2 : 4}"
        fill="${w.status === 'future' ? 'var(--surface)' : s.hue}" stroke="${s.hue}" stroke-width="1.8"/></g>`;
    }).join('');
    return `<path d="${seg(solid)}" fill="none" stroke="${s.hue}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      ${dashed.length > 1 ? `<path d="${seg(dashed)}" fill="none" stroke="${s.hue}" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round"/>` : ''}
      ${dots}`;
  }).join('');

  // Labels where they matter: the first week, the last full week, the end.
  const marks = new Set([0, weeks.length - 1]);
  const li = lastFull ? weeks.findIndex((w) => w.key === lastFull.key) : -1;
  if (li >= 0) marks.add(li);
  const labels = [...marks].map((i) => {
    const w = weeks[i];
    const a = w.cum.gpPct, b = w.cum.finalPct;
    const anchor = i === 0 ? 'start' : i === weeks.length - 1 ? 'end' : 'middle';
    const x = f.xMid(i) + (i === 0 ? -4 : i === weeks.length - 1 ? 4 : 0);
    return `${Number.isFinite(a) ? `<text x="${x.toFixed(1)}" y="${(f.y(a) - 10).toFixed(1)}" text-anchor="${anchor}" class="t-pt" fill="var(--accent)">${pctTxt(a)}</text>` : ''}
      ${Number.isFinite(b) ? `<text x="${x.toFixed(1)}" y="${(f.y(b) + 19).toFixed(1)}" text-anchor="${anchor}" class="t-pt" fill="var(--st-posted)">${pctTxt(b)}</text>` : ''}`;
  }).join('');

  const key = `<div class="fin-key">
      ${series.map((s) => `<span><i style="background:${s.hue}"></i>${escapeHtml(s.label)}</span>`).join('')}
      <span><i class="fin-key__dash"></i>Weeks still ahead, on the forecast</span>
    </div>`;
  return key + svgWrap(width, height, `${f.back}${f.ticks}${paths}${labels}`, 'GP to date by week');
}

/** Billing and cost per week, side by side. */
function weekBarsChart(weeks) {
  const width = 980, height = 260;
  const top = niceTop(Math.max(1, ...weeks.map((w) => Math.max(w.billing, w.cost))));
  const f = frame(weeks, { width, height, top, fmt: short });
  const bw = Math.max(3, Math.min(14, f.colW * 0.34));
  const bars = weeks.map((w, i) => {
    const x = f.xMid(i);
    const tip = `${w.label} (${w.span}): billed ${money(w.billing)}, cost ${money(w.cost)}, GP ${money(w.gp)} (${pctTxt(w.gpPct)})`
      + `${w.deduction ? `, deductions ${money(w.deduction)}` : ''}${w.status === 'future' ? ' (forecast)' : ''}`;
    const fut = w.status === 'future' ? ' fin-bar--future' : '';
    return `<g><title>${escapeHtml(tip)}</title>
      <rect class="fin-bar${fut}" x="${(x - bw - 1).toFixed(1)}" y="${f.y(w.billing).toFixed(1)}" width="${bw.toFixed(1)}" height="${(f.base - f.y(w.billing)).toFixed(1)}" rx="2" fill="var(--accent)"/>
      <rect class="fin-bar${fut}" x="${(x + 1).toFixed(1)}" y="${f.y(w.cost).toFixed(1)}" width="${bw.toFixed(1)}" height="${(f.base - f.y(w.cost)).toFixed(1)}" rx="2" fill="var(--st-revision)"/>
    </g>`;
  }).join('');
  const key = `<div class="fin-key">
      <span><i style="background:var(--accent)"></i>Billing</span>
      <span><i style="background:var(--st-revision)"></i>Cost</span>
      <span><i class="fin-key__pale"></i>Paler: weeks still ahead, on the forecast</span>
    </div>`;
  return key + svgWrap(width, height, `${f.back}${f.ticks}${bars}`, 'Billing and cost by week');
}

/** Boosting spend per week, stacked by brand. */
function spendChart(weeks) {
  if (!weeks.length) return '<p class="fin-none">No daily boosting spend in Lark yet.</p>';
  // A continuous run of weeks, so a quiet week shows as a gap.
  const all = [];
  for (let k = isoWeek(weeks[0].monday).monday, i = 0; k <= weeks[weeks.length - 1].monday; ) {
    const hit = weeks.find((w) => w.monday === k);
    const iw = isoWeek(k);
    all.push(hit || { ...iw, label: `W${iw.week}`, span: weekSpan(iw.monday, iw.sunday), byBrand: new Map(), total: 0, estimated: 0, status: 'past' });
    const d = new Date(`${k}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); k = d.toISOString().slice(0, 10);
    if (++i > 200) break;
  }
  const width = 980, height = 240;
  const top = niceTop(Math.max(1, ...all.map((w) => w.total)));
  const f = frame(all, { width, height, top, fmt: short });
  const bw = Math.max(4, Math.min(30, f.colW * 0.6));
  const brands = [...new Set(all.flatMap((w) => [...w.byBrand.keys()]))];
  const bars = all.map((w, i) => {
    let y0 = f.base;
    const parts = brands.filter((b) => w.byBrand.get(b)).map((b) => {
      const v = w.byBrand.get(b);
      const h = (v / top) * f.plotH;
      y0 -= h;
      return `<rect x="${(f.xMid(i) - bw / 2).toFixed(1)}" y="${y0.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${brandHue(b)}"/>`;
    }).join('');
    const tip = `${w.label} (${w.span}): ${money(w.total)}${[...w.byBrand].map(([b, v]) => `\n${b}: ${money(v)}`).join('')}${w.estimated ? '\nIncludes campaigns with no daily breakdown, spread over their dates.' : ''}`;
    return `<g><title>${escapeHtml(tip)}</title>${parts}
      ${w.total ? `<text x="${f.xMid(i).toFixed(1)}" y="${(y0 - 6).toFixed(1)}" text-anchor="middle" class="t-count">${escapeHtml(short(w.total))}</text>` : ''}</g>`;
  }).join('');
  const key = `<div class="fin-key">${brands.map((b) => `<span><i style="background:${brandHue(b)}"></i>${escapeHtml(b)}</span>`).join('')}</div>`;
  return key + svgWrap(width, height, `${f.back}${f.ticks}${bars}`, 'Boosting spend by week');
}

/* --------------------------------- pieces --------------------------------- */

const kpi = (label, value, sub = '', tone = '') =>
  `<div class="fkpi${tone ? ` fkpi--${tone}` : ''}">
     <div class="fkpi__label">${label}</div>
     <div class="fkpi__value">${value}</div>
     ${sub ? `<div class="fkpi__sub">${sub}</div>` : ''}
   </div>`;

function weekTable(weeks, month = '') {
  // The weeks of the month picked in the header are marked.
  const picked = (w) => month && (w.monday.slice(0, 7) === month || w.sunday.slice(0, 7) === month);
  const rows = weeks.map((w) => `<tr class="fin-row--${w.status}${picked(w) ? ' fin-row--picked' : ''}">
      <td class="fin-l"><b>${escapeHtml(w.label)}</b>${w.status === 'current' ? ' <span class="fin-tag">this week</span>' : ''}</td>
      <td class="fin-l">${escapeHtml(w.span)}${w.year !== weeks[0].year ? ` ${w.year}` : ''}</td>
      <td>${money(w.billing)}</td>
      <td>${money(w.cost)}</td>
      <td>${money(w.gp)}</td>
      <td>${pctTxt(w.gpPct)}</td>
      <td>${w.deduction ? money(w.deduction) : '<span class="fin-nil">–</span>'}</td>
      <td>${pctTxt(w.finalPct)}</td>
      <td class="fin-strong">${pctTxt(w.cum.gpPct)}</td>
      <td class="fin-strong fin-final">${pctTxt(w.cum.finalPct)}</td>
    </tr>`).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr>
        <th class="fin-l">Week</th><th class="fin-l">Dates</th>
        <th>Billing</th><th>Cost</th><th>GP</th><th>GP %</th><th>Deductions</th><th>Final GP %</th>
        <th title="Everything from the first week up to and including this one">GP % to date</th>
        <th title="To date, after loan interest and the other deductions">Final GP % to date</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

function campaignTable(campaigns) {
  const list = [...campaigns].sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  const rows = list.map((c) => {
    const used = c.budget ? (c.spent / c.budget) * 100 : null;
    return `<tr>
      <td class="fin-l"><span class="fin-dot" style="--c:${brandHue(c.brand)}"></span>${escapeHtml(c.campaign)}
        ${c.notes ? `<div class="fin-note">${escapeHtml(c.notes)}</div>` : ''}</td>
      <td class="fin-l">${escapeHtml(c.start ? weekSpanOf(c.start, c.end) : '')}</td>
      <td>${money(c.budget)}</td>
      <td>${money(c.spent)}</td>
      <td>${used === null ? '–' : `<span class="fin-use"><i style="width:${Math.min(100, used).toFixed(0)}%"></i></span>${pctTxt(used, 0)}`}</td>
      <td><span class="fin-status fin-status--${escapeHtml((c.status || '').toLowerCase())}">${escapeHtml(c.status || 'No status')}</span></td>
      <td>${num(c.impressions)}</td>
      <td>${num(c.reach)}</td>
      <td>${num(c.clicks)}</td>
      <td>${num(c.linkClicks)}</td>
    </tr>`;
  }).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr><th class="fin-l">Campaign</th><th class="fin-l">Dates</th><th>Budget</th><th>Spent</th><th>Used</th>
        <th>Status</th><th>Impressions</th><th>Reach</th><th>Clicks</th><th>Link clicks</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function weekSpanOf(start, end) {
  const a = start.split('-').map(Number), b = (end || start).split('-').map(Number);
  const s = `${MONTHS[a[1] - 1]} ${a[2]}`;
  if (!end || end === start) return s;
  return a[1] === b[1] && a[0] === b[0] ? `${s}–${b[2]}` : `${s}–${MONTHS[b[1] - 1]} ${b[2]}`;
}
const monthName = (m) => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;

function paidTable(months) {
  if (!months.length) return '<p class="fin-none">No paid ad lines in Lark yet.</p>';
  const rows = months.map((m) => `<tr>
      <td class="fin-l">${monthName(m.month)}</td>
      <td>${m.lines}</td>
      <td>${money2(m.cost)}</td>
      <td>${m.billedLines ? money2(m.billed) : '<span class="fin-nil">not billed yet</span>'}</td>
      <td>${m.margin === null ? '–' : money2(m.margin)}</td>
      <td>${pctTxt(m.marginPct)}</td>
    </tr>`).join('');
  return `<div class="fin-scroll"><table class="matrix fin-table">
      <thead><tr><th class="fin-l">Month</th><th>Ads</th><th>Adspark cost</th><th>Billed</th><th>Margin</th><th>Margin %</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

const AD_HUES = {
  'Completed': 'var(--st-posted)', 'Active': 'var(--accent)', 'Flagged': 'var(--st-needs)',
  'Pushed Through & Flagged': 'var(--st-revision)', 'Rejected': 'var(--danger)',
};

function rulesHTML(model) {
  const mixed = model.decisions.filter((d) => d.hasActual && d.hasForecast && Math.round(d.actual) !== Math.round(d.forecast));
  const items = mixed.map((d) => `<li><b>${monthName(d.month)} · ${escapeHtml(d.kind)} · ${escapeHtml(d.category || 'No category')}</b>:
      ${d.use === 'Actual' ? 'actual' : 'forecast'} used (actual ${money(d.actual)}, forecast ${money(d.forecast)})${
      d.ended ? '' : d.use === 'Forecast' ? ', because the month is still running and the forecast is higher' : ', because the month is still running and actuals already passed the forecast'}.</li>`).join('');
  return `<ul class="fin-rules">
      <li>Every row of the <b>GP Ledger</b> is spread evenly over the days from its Start to its End, then added up per week (Monday to Sunday, ISO week numbers).</li>
      <li>Per month, per kind and category: a month that has ended counts its <b>Actual</b> rows; the running month and the months ahead count whichever is larger, Actual or <b>Forecast</b>.</li>
      <li><b>GP</b> is billing minus cost. <b>Final GP</b> also takes off the deductions (loan interest, allowances, value-add spend). <b>To date</b> adds up every week from the first one.</li>
      ${model.skipped.length ? `<li class="fin-warn">${model.skipped.length} ledger row${model.skipped.length === 1 ? ' has' : 's have'} no Kind, Start or Amount, so ${model.skipped.length === 1 ? 'it is' : 'they are'} left out.</li>` : ''}
    </ul>
    ${items ? `<p class="fin-sub">Months where the two differ:</p><ul class="fin-rules fin-rules--small">${items}</ul>` : ''}`;
}

/* --------------------------------- render --------------------------------- */

export function renderFinance(container) {
  const fin = state.finance;
  if (!fin || fin.status === 'idle' || (fin.status === 'loading' && !fin.rows)) {
    container.innerHTML = `<div class="viewhead"><div class="viewhead__title">Boosting &amp; GP<small>Reading the finance tables from Lark…</small></div></div>
      <div class="fkpis">${'<div class="fkpi skel"></div>'.repeat(4)}</div>
      <div class="charts"><div class="card card--wide skel" style="height:300px"></div></div>`;
    return;
  }
  if (fin.status === 'error' && !fin.rows) {
    container.innerHTML = `<div class="statepanel statepanel--error">
        <h2>The finance tables couldn’t be read</h2>
        <p>${escapeHtml(fin.message || 'Something went wrong while reading Lark.')}</p>
        <div class="statepanel__actions"><button class="btn btn--primary" data-act="reload-finance">Try again</button></div>
      </div>`;
    return;
  }

  const today = todayKey();
  const model = weeklyGP(fin.rows.ledger || [], today);
  const boost = boosting(fin.rows, today);
  const t = model.totals;
  const lf = model.lastFull, cur = model.current;
  const end = model.weeks[model.weeks.length - 1];

  const notes = [];
  for (const x of fin.failed || []) notes.push(`${escapeHtml(x.title)}: ${x.error ? escapeHtml(x.error.message || 'couldn’t be read') : 'the table isn’t in the Base'}.`);
  for (const p of fin.problems || []) notes.push(escapeHtml(p));
  const callout = notes.length
    ? `<div class="fin-callout">Some numbers may be missing: ${notes.join(' ')}</div>` : '';

  const head = `<div class="viewhead">
      <div class="viewhead__title">Boosting &amp; GP
        <small>From the GP Ledger and the boosting tables in Lark${fin.loadedAt ? ` · read ${new Date(fin.loadedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</small>
      </div>
      <div class="viewhead__nav">${larkBtn('ledger', 'GP Ledger in Lark')}</div>
    </div>`;

  const kpis = `<div class="fkpis">
      ${kpi(lf ? `GP to date · ${escapeHtml(lf.label)} <span>${escapeHtml(lf.span)}</span>` : 'GP to date',
        pctTxt(lf?.cum.finalPct), lf ? `after deductions · ${pctTxt(lf.cum.gpPct)} before` : 'no full week yet', 'good')}
      ${kpi(cur ? `This week · ${escapeHtml(cur.label)} <span>${escapeHtml(cur.span)}</span>` : 'This week',
        pctTxt(cur?.cum.finalPct), cur ? `to date if the week goes to plan · week alone ${pctTxt(cur.finalPct)}` : 'outside the project dates')}
      ${kpi(end ? `At the end · ${escapeHtml(end.label)} <span>${escapeHtml(end.span)} ${end.year}</span>` : 'At the end',
        pctTxt(t.finalPct), `${pctTxt(t.gpPct)} before deductions · ${pctTxt(t.afterInterestPct)} after interest`)}
      ${kpi('Billed to date', lf ? money(lf.cum.billing) : '–', `of ${money(t.billing)} over the project · cost to date ${lf ? money(lf.cum.cost) : '–'}`)}
    </div>`;

  const gpCards = [
    card('GP to date, week by week',
      'Where the project stands at the end of each week: everything billed and spent from the first week up to that one. Hover a point for the week.',
      gpLineChart(model.weeks, lf), { wide: true }),
    card('Billing and cost per week', 'What each week brings in and what it costs, from the ledger rows that count for its month.',
      weekBarsChart(model.weeks), { wide: true }),
    card('Week by week', `Project total: billing ${money(t.billing)}, cost ${money(t.cost)}, deductions ${money(t.deduction)}.`,
      weekTable(model.weeks, monthKeyOfState()), { wide: true, tail: larkBtn('ledger') }),
  ];

  const b = boost.totals;
  const boostKpis = `<div class="fkpis">
      ${kpi('Boosting spent', money(b.spent), `of ${money(b.budget)} budgeted · ${pctTxt(b.utilisation, 0)} used`)}
      ${kpi('Impressions', num(b.impressions), `reach ${num(b.reach)}`)}
      ${kpi('Clicks', num(b.clicks), `${num(b.linkClicks)} link clicks · CTR ${pctTxt(b.ctr, 2)}`)}
      ${kpi('Cost per result', b.cpm === null ? '–' : money2(b.cpm), `per 1,000 impressions · ${b.cpc === null ? '–' : money2(b.cpc)} per click`)}
    </div>`;

  const adData = [...boost.adStatus].sort((a, b2) => b2[1] - a[1])
    .map(([label, value]) => ({ label, value, hue: AD_HUES[label] || 'var(--st-unknown)' }));
  const appealTxt = boost.appeal.size
    ? `<p class="fin-sub">Appeals: ${[...boost.appeal].map(([k, v]) => `${v} ${escapeHtml(k.toLowerCase())}`).join(', ')}.</p>` : '';

  const boostCards = [
    card('Boosting spend per week', `From the daily spend in Lark${boost.spreadCampaigns ? `; ${boost.spreadCampaigns} campaign${boost.spreadCampaigns === 1 ? ' has' : 's have'} no daily breakdown and ${boost.spreadCampaigns === 1 ? 'is' : 'are'} spread over ${boost.spreadCampaigns === 1 ? 'its' : 'their'} dates` : ''}.`,
      spendChart(boost.weeks), { wide: true, tail: larkBtn('spend') }),
    card('Campaigns', `${boost.campaigns} campaigns · ${[...boost.byStatus].map(([k, v]) => `${v} ${escapeHtml(k.toLowerCase())}`).join(', ')}`,
      campaignTable(fin.rows.campaigns || []), { wide: true, tail: larkBtn('campaigns') }),
    card('Ad review', `${boost.ads} ads in the Meta Ads tracker`,
      `<div class="donutwrap">${donut(adData, { centre: String(boost.ads), sub: 'ads' })}${legend(adData)}</div>${appealTxt}`,
      { tail: larkBtn('ads') }),
    card('Paid ads margin', 'What Adspark charged against what was billed to the client, per month.',
      paidTable(boost.paidMonths), { tail: larkBtn('paid') }),
  ];

  container.innerHTML = `${head}${callout}
    <h2 class="fin-section">Gross profit</h2>
    ${kpis}
    <div class="charts">${gpCards.join('')}</div>
    <h2 class="fin-section">Boosting</h2>
    ${boostKpis}
    <div class="charts">${boostCards.join('')}
      ${card('How these numbers are worked out', '', rulesHTML(model), { wide: true })}
    </div>`;
}

// Shared with the Mancom tab (js/render-mancom.js), so both read the same.
export { card, kpi, larkBtn, money, money2, num, pctTxt, monthName, AD_HUES };
