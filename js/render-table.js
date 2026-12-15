/* ============================================================================
   render-table.js — the Table view: the postings as plain rows, one per row
   of the Posts table in Lark. Grouped (by week, month, day, brand, platform,
   type, status or owner), sorted by any column, searched, and narrowed by the
   same filter bar as every other view. A row opens the post's record card
   (js/editor.js), where every field can be changed.

   The toolbar is built once and kept, so the search box never loses its caret
   while the rows under it are redrawn.
   ========================================================================== */

import { BRAND_META, MONTH_ABBR, PLATFORM_ORDER, TYPE_ORDER, STATUS_ORDER } from './config.js';
import { escapeHtml } from './utils.js';
import { monthLabel, partsFromKey, todayKey } from './dates.js';
import { state, hasActiveFilters, TABLE_GROUPS } from './state.js';
import { getFiltered, getMonthPosts, isOverdue, visiblePlatforms } from './selectors.js';
import { brandMeta, platformMeta, statusMeta, typeMeta } from './data.js';
import { platformMark } from './render-post.js';
import { isoWeek } from './finance.js';

/* --------------------------------- columns -------------------------------- */

const COLS = [
  { key: 'date', label: 'Date', sort: 'date' },
  { key: 'time', label: 'Time' },
  { key: 'title', label: 'Post', sort: 'title' },
  { key: 'brand', label: 'Brand', sort: 'brand' },
  { key: 'platform', label: 'Platforms', sort: 'platform' },
  { key: 'type', label: 'Type', sort: 'type' },
  { key: 'status', label: 'Status', sort: 'status' },
  { key: 'owner', label: 'Owner', sort: 'owner' },
  { key: 'deadline', label: 'Approval by', sort: 'deadline' },
  { key: 'links', label: 'Links' },
];

const GROUP_LABELS = {
  none: 'No grouping', month: 'Month', week: 'Week', day: 'Day', brand: 'Brand',
  platform: 'Platform', type: 'Type of post', status: 'Status', owner: 'Owner',
};

const rankOf = (list) => { const m = new Map(list.map((k, i) => [k, i])); return (k) => m.get(k) ?? 99; };
const RANK = {
  brand: rankOf(Object.keys(BRAND_META)),
  platform: rankOf(PLATFORM_ORDER),
  type: rankOf(TYPE_ORDER),
  status: rankOf(STATUS_ORDER),
};

/** What a row is called: its Title, else the start of its description or caption. */
export function titleOf(post) {
  const t = (post.title || '').trim();
  if (t) return t;
  const d = (post.desc || post.caption || '').replace(/\s+/g, ' ').trim();
  return d ? (d.length > 90 ? `${d.slice(0, 87)}…` : d) : '';
}

/** For a row with no words at all (most of OCT-MASTERSHEET): what it is and where. */
function standIn(post) {
  const type = (post.types || []).length ? post.types.join(', ') : typeMeta(post.typeKey).label;
  const where = post.platformKeys.map((k) => platformMeta(k).label).join(', ');
  return where ? `${type} on ${where}` : type;
}

const shortDay = (key) => {
  const p = partsFromKey(key);
  return p ? `${MONTH_ABBR[p.mo]} ${p.d}` : '';
};

/* --------------------------------- search --------------------------------- */

const hay = new WeakMap();
function haystack(post) {
  let h = hay.get(post);
  if (h === undefined) {
    h = [post.title, post.desc, post.caption, post.notes, post.owner, post.files, post.brandRaw,
      brandMeta(post.brandKey).label, post.platformRaw, (post.types || []).join(' '), post.statusRaw,
      post.dateLabel, post.source].join('\n').toLowerCase();
    hay.set(post, h);
  }
  return h;
}
const termsOf = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);
const matches = (post, terms) => terms.every((t) => haystack(post).includes(t));

/* --------------------------------- sorting -------------------------------- */

const byDate = (a, b) => a.dateKey.localeCompare(b.dateKey) || a.minuteOfDay - b.minuteOfDay
  || a.seq - b.seq || a.id.localeCompare(b.id);
const text = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

const SORTS = {
  date: (a, b) => byDate(a, b),
  title: (a, b) => text(titleOf(a), titleOf(b)),
  brand: (a, b) => RANK.brand(a.brandKey) - RANK.brand(b.brandKey),
  platform: (a, b) => RANK.platform(a.platformKeys[0] || 'unspecified') - RANK.platform(b.platformKeys[0] || 'unspecified'),
  type: (a, b) => RANK.type(a.typeKey) - RANK.type(b.typeKey),
  status: (a, b) => RANK.status(a.statusKey) - RANK.status(b.statusKey),
  owner: (a, b) => text(a.owner, b.owner),
  deadline: (a, b) => a.deadlineKey.localeCompare(b.deadlineKey),
};
// Blank owners and deadlines go to the bottom whichever way the column runs.
const BLANK = { owner: (p) => !p.owner, deadline: (p) => !p.deadlineKey, title: (p) => !titleOf(p) };

function sorted(posts) {
  const { sort, dir } = state.table;
  const cmp = SORTS[sort] || SORTS.date;
  const blank = BLANK[sort];
  return posts.slice().sort((a, b) => {
    if (blank) {
      const ba = blank(a), bb = blank(b);
      if (ba !== bb) return ba ? 1 : -1;
    }
    return (dir * cmp(a, b)) || byDate(a, b);
  });
}

/* -------------------------------- grouping -------------------------------- */

function weekLabel(w) {
  const a = partsFromKey(w.monday), b = partsFromKey(w.sunday);
  const span = a.mo === b.mo ? `${MONTH_ABBR[a.mo]} ${a.d}–${b.d}` : `${MONTH_ABBR[a.mo]} ${a.d} – ${MONTH_ABBR[b.mo]} ${b.d}`;
  return `Week ${w.week} · ${span}${a.y !== b.y || a.y !== Number(todayKey().slice(0, 4)) ? `, ${b.y}` : ''}`;
}

/** The groups a post falls in, as [{ key, label, order }]. A crosspost is under each of its platforms. */
const GROUPERS = {
  month: (p) => [{ key: p.monthKey, label: monthLabel(p.dateParts.y, p.dateParts.mo), order: p.monthKey }],
  week: (p) => {
    const w = isoWeek(p.dateKey);
    return [{ key: w.key, label: weekLabel(w), order: w.monday }];
  },
  day: (p) => [{ key: p.dateKey, label: `${p.dowName}, ${p.dateLabel}`, order: p.dateKey }],
  brand: (p) => [{ key: p.brandKey, label: brandMeta(p.brandKey).label, order: RANK.brand(p.brandKey) }],
  platform: (p) => {
    const keys = visiblePlatforms(p);
    return (keys.length ? keys : ['unspecified']).map((k) => ({ key: k, label: platformMeta(k).label, order: RANK.platform(k) }));
  },
  type: (p) => [{ key: p.typeKey, label: typeMeta(p.typeKey).label, order: RANK.type(p.typeKey) }],
  status: (p) => [{ key: p.statusKey, label: statusMeta(p.statusKey).label, order: RANK.status(p.statusKey) }],
  owner: (p) => {
    const o = (p.owner || '').trim();
    return [{ key: o ? `o:${o.toLowerCase()}` : 'o:', label: o || 'No owner', order: o ? o.toLowerCase() : '￿' }];
  },
};

function grouped(posts) {
  const by = GROUPERS[state.table.group];
  if (!by) return [{ key: 'all', label: '', posts }];
  const map = new Map();
  for (const p of posts) {
    for (const g of by(p)) {
      if (!map.has(g.key)) map.set(g.key, { ...g, posts: [] });
      map.get(g.key).posts.push(p);
    }
  }
  const out = [...map.values()];
  out.sort((a, b) => (typeof a.order === 'number' ? a.order - b.order : String(a.order).localeCompare(String(b.order))));
  // Newest first when the dates run backwards.
  if (['month', 'week', 'day'].includes(state.table.group) && state.table.sort === 'date' && state.table.dir < 0) out.reverse();
  return out;
}

/* ---------------------------------- rows ---------------------------------- */

function statusChip(post) {
  const m = statusMeta(post.statusKey);
  return `<span class="spill${m.unset ? ' spill--unset' : ''}" style="--c:${m.hue}">${escapeHtml(post.statusRaw || m.label)}</span>`;
}

function linksCell(post) {
  const out = [];
  for (const url of (post.postLinkList || []).slice(0, 4)) {
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; }
    out.push(`<a class="tlink" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"
      title="Open the live post: ${escapeHtml(url)}">${escapeHtml(host.split('.').slice(-2, -1)[0] || host)} ↗</a>`);
  }
  if (/^https?:\/\//i.test(post.filesUrl || '')) {
    out.push(`<a class="tlink tlink--drive" href="${escapeHtml(post.filesUrl)}" target="_blank" rel="noopener noreferrer"
      title="Open the assets in Drive">Drive ↗</a>`);
  }
  return out.join('') || '<span class="tnil">None</span>';
}

function rowHTML(post) {
  const late = isOverdue(post);
  const b = brandMeta(post.brandKey);
  const sub = post.title ? (post.desc || post.caption || '').replace(/\s+/g, ' ').trim() : '';
  const types = (post.types || []).length ? post.types.join(', ') : typeMeta(post.typeKey).label;
  const plats = post.platformKeys.length
    ? post.platformKeys.map((k) => `<span class="tplat" title="${escapeHtml(platformMeta(k).label)}">${platformMark(k, 'tplat__logo')}</span>`).join('')
    : '<span class="tnil">None</span>';
  const deadlineLate = post.deadlineKey && post.deadlineKey < todayKey() && post.statusKey !== 'posted'
    && !['approved', 'scheduled'].includes(post.statusKey);
  const name = titleOf(post);
  return `<tr class="trow${late ? ' is-late' : ''}" tabindex="0" data-act="open-card" data-post="${escapeHtml(post.id)}"
      aria-label="Open ${escapeHtml(name || standIn(post))}, ${escapeHtml(shortDay(post.dateKey))}">
    <td class="tc-date"><b>${escapeHtml(shortDay(post.dateKey))}</b><span>${escapeHtml(post.dowName.slice(0, 3))}${late ? ' · late' : ''}</span></td>
    <td class="tc-time">${post.timeKnown ? escapeHtml(post.timeLabel) : '<span class="tnil">No time</span>'}</td>
    <td class="tc-post">${name
      ? `<div class="tc-title">${escapeHtml(name)}</div>
        ${sub ? `<div class="tc-sub">${escapeHtml(sub.length > 120 ? `${sub.slice(0, 117)}…` : sub)}</div>` : ''}`
      : `<div class="tc-title tc-title--none">${escapeHtml(standIn(post))}</div><div class="tc-sub">No title yet</div>`}</td>
    <td class="tc-brand"><span class="tbrand"><img src="${escapeHtml(b.avatar || '')}" alt="" loading="lazy">${escapeHtml(b.label)}</span></td>
    <td class="tc-plat">${plats}</td>
    <td class="tc-type">${escapeHtml(types)}</td>
    <td class="tc-status">${statusChip(post)}</td>
    <td class="tc-owner">${post.owner ? escapeHtml(post.owner) : '<span class="tnil">None</span>'}</td>
    <td class="tc-deadline${deadlineLate ? ' is-late' : ''}">${post.deadlineKey ? escapeHtml(shortDay(post.deadlineKey)) : '<span class="tnil">None</span>'}</td>
    <td class="tc-links">${linksCell(post)}</td>
  </tr>`;
}

function headHTML() {
  const { sort, dir } = state.table;
  return `<thead><tr>${COLS.map((c) => {
    if (!c.sort) return `<th class="th-${c.key}" scope="col">${escapeHtml(c.label)}</th>`;
    const on = sort === c.sort;
    return `<th class="th-${c.key}" scope="col"${on ? ` aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}>
      <button type="button" class="tsort${on ? ' is-on' : ''}" data-act="table-sort" data-sort="${c.sort}"
        title="Sort by ${escapeHtml(c.label.toLowerCase())}">${escapeHtml(c.label)}<span class="tsort__dir" aria-hidden="true">${on ? (dir > 0 ? '▲' : '▼') : '↕'}</span></button></th>`;
  }).join('')}</tr></thead>`;
}

/* -------------------------------- the view -------------------------------- */

function scaffold() {
  return `<div data-thead></div>
    <div class="tbar" role="toolbar" aria-label="Table options">
      <label class="tbar__search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/>
          <path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        <input type="search" data-act="table-search" placeholder="Search titles, captions, notes, owners"
          aria-label="Search the posts" autocomplete="off" spellcheck="false">
      </label>
      <label class="tbar__field">Show
        <select data-act="table-range">
          <option value="month">The month picked</option>
          <option value="all">Every month</option>
        </select>
      </label>
      <label class="tbar__field">Group by
        <select data-act="table-group">
          ${TABLE_GROUPS.map((g) => `<option value="${g}">${escapeHtml(GROUP_LABELS[g])}</option>`).join('')}
        </select>
      </label>
      <button type="button" class="btn btn--ghost tbar__fold" data-act="table-fold-all"></button>
    </div>
    <div class="tbl-wrap" data-tbody></div>`;
}

export function renderTable(container) {
  if (!container.querySelector('[data-tbody]')) container.innerHTML = scaffold();
  const t = state.table;
  const monthly = t.range === 'month';

  const terms = termsOf(t.q);
  const base = monthly ? getMonthPosts() : getFiltered();
  const posts = sorted(terms.length ? base.filter((p) => matches(p, terms)) : base);
  const groups = grouped(posts);
  const late = posts.filter(isOverdue).length;

  // Header: the month (with its arrows) or "Every month".
  const { y, mo } = state.month;
  container.querySelector('[data-thead]').innerHTML = `<div class="viewhead">
      <div class="viewhead__title">${monthly ? escapeHtml(monthLabel(y, mo)) : 'Every month'}
        <small>${posts.length} post${posts.length === 1 ? '' : 's'}${late ? ` · ${late} late` : ''}${terms.length ? ` matching “${escapeHtml(t.q.trim())}”` : ''}</small>
      </div>
      <div class="viewhead__nav">
        ${monthly ? `<button class="btn btn--sq" data-act="prev-month" aria-label="Previous month">‹</button>
        <button class="btn" data-act="today">Today</button>
        <button class="btn btn--sq" data-act="next-month" aria-label="Next month">›</button>` : ''}
        <button class="btn btn--primary" data-act="new-post"${monthly && y === Number(todayKey().slice(0, 4)) && mo === Number(todayKey().slice(5, 7)) - 1 ? ` data-key="${todayKey()}"` : ''}>New post</button>
      </div>
    </div>`;

  // Toolbar: only touched where it disagrees, so typing is never interrupted.
  const search = container.querySelector('[data-act="table-search"]');
  if (search && document.activeElement !== search && search.value !== t.q) search.value = t.q;
  const range = container.querySelector('[data-act="table-range"]');
  if (range) range.value = t.range;
  const group = container.querySelector('[data-act="table-group"]');
  if (group) group.value = t.group;
  const fold = container.querySelector('[data-act="table-fold-all"]');
  const grouping = t.group !== 'none' && groups.length > 1;
  if (fold) {
    fold.hidden = !grouping;
    const allClosed = groups.every((g) => t.closed.has(g.key));
    fold.textContent = allClosed ? 'Open all groups' : 'Fold all groups';
  }

  const body = container.querySelector('[data-tbody]');
  if (!posts.length) {
    body.innerHTML = emptyHTML(terms.length, monthly);
    return;
  }

  const n = COLS.length;
  const tbodies = groups.map((g) => {
    if (!grouping && t.group === 'none') return `<tbody>${g.posts.map(rowHTML).join('')}</tbody>`;
    const closed = t.closed.has(g.key);
    const gl = g.posts.filter(isOverdue).length;
    return `<tbody class="tgroup${closed ? ' is-closed' : ''}">
      <tr class="tgroup__head"><th colspan="${n}" scope="rowgroup">
        <button type="button" class="tgroup__btn" data-act="table-fold" data-group="${escapeHtml(g.key)}" aria-expanded="${!closed}">
          <span class="tgroup__caret" aria-hidden="true">▾</span>
          <span class="tgroup__label">${escapeHtml(g.label)}</span>
          <span class="tgroup__n">${g.posts.length} post${g.posts.length === 1 ? '' : 's'}</span>
          ${gl ? `<span class="tgroup__late">${gl} late</span>` : ''}
        </button></th></tr>
      ${closed ? '' : g.posts.map(rowHTML).join('')}
    </tbody>`;
  }).join('');

  const note = t.group === 'platform'
    ? '<p class="tbl-note">A post that goes out on several platforms is listed under each of them.</p>' : '';
  body.innerHTML = `${note}<div class="tbl-scroll"><table class="ptable">${headHTML()}${tbodies}</table></div>`;
}

function emptyHTML(searching, monthly) {
  if (searching) {
    return `<div class="empty"><strong>No posts match “${escapeHtml(state.table.q.trim())}”</strong>
      <button class="btn btn--ghost" data-act="table-clear-search">Clear the search</button></div>`;
  }
  if (hasActiveFilters()) {
    return `<div class="empty"><strong>No posts match these filters</strong>
      <button class="btn btn--ghost" data-act="clear-filters">Clear filters</button></div>`;
  }
  return `<div class="empty"><strong>No posts ${monthly ? `in ${escapeHtml(monthLabel(state.month.y, state.month.mo))}` : 'yet'}</strong>
    <button class="btn btn--ghost" data-act="new-post">Add one</button></div>`;
}

/** The group keys on screen now, for "Fold all". */
export function tableGroupKeys() {
  const t = state.table;
  const terms = termsOf(t.q);
  const base = t.range === 'month' ? getMonthPosts() : getFiltered();
  return grouped(terms.length ? base.filter((p) => matches(p, terms)) : base).map((g) => g.key);
}
