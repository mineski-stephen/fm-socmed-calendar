/* ============================================================================
   render-shell.js — app bar (sync label, session pill), filter bar, the
   login screen, loading/error panels, toasts. Everything outside the views.
   ========================================================================== */

import { APP, PLATFORM_ORDER, TYPE_ORDER, STATUS_ORDER } from './config.js';
import { describe } from './lark/errors.js';
import { msLeft, endsAt, leftLabel, LOW_AT_MS } from './lark/auth.js';
import { escapeHtml, orderedEntries } from './utils.js';
import { sinceLabel, todayKey, monthLabel } from './dates.js';
import { state, hasActiveFilters, FILTER_FIELDS, monthKeyOfState } from './state.js';
import { getFiltered, getOverdue, getUpcoming, countPosts } from './selectors.js';
import { brandMeta, platformMeta, typeMeta, statusMeta } from './data.js';

const $id = (id) => document.getElementById(id);

/* -------------------------------- app bar --------------------------------- */

export function syncShell() {
  document.documentElement.dataset.view = state.view;
  document.documentElement.dataset.mode = state.mode;
  document.documentElement.dataset.auth = state.auth.live ? 'in' : 'out';

  const ver = $id('appVersion');
  if (ver && !ver.textContent) {
    ver.textContent = `v${APP.version}`;
    ver.title = `${APP.name} version ${APP.version}`;
  }
  renderSession();

  document.querySelectorAll('.tab').forEach((el) => {
    el.setAttribute('aria-selected', String(el.dataset.view === state.view));
  });
  document.querySelectorAll('[data-act="set-mode"]').forEach((el) => {
    el.setAttribute('aria-pressed', String(el.dataset.mode === state.mode));
  });
  document.querySelectorAll('[data-act="set-theme"]').forEach((el) => {
    el.setAttribute('aria-pressed', String(el.dataset.theme === state.themePref));
  });

  document.querySelectorAll('.view').forEach((el) => {
    el.hidden = (el.id !== `view-${state.view}`) || state.status !== 'ready';
  });
  $id('filterbar').hidden = state.status !== 'ready';
  syncMonthNav();
}

/* ------------------------------ month picker ------------------------------ */

const nextMonth = (m) => {
  let y = +m.slice(0, 4), mo = +m.slice(5, 7) + 1;
  if (mo > 12) { mo = 1; y += 1; }
  return `${y}-${String(mo).padStart(2, '0')}`;
};
const labelOf = (m) => monthLabel(+m.slice(0, 4), +m.slice(5, 7) - 1);

/**
 * The header's month: its label, and the list behind it of every month from
 * the first post (or the contract's first month) to the last, today's month
 * and the one on show included.
 */
export function syncMonthNav() {
  const label = $id('month-label');
  const sel = $id('month-select');
  if (!label || !sel || !state.month) return;
  const cur = monthKeyOfState();
  label.textContent = labelOf(cur);

  let lo = cur, hi = cur;
  const take = (m) => { if (m) { if (m < lo) lo = m; if (m > hi) hi = m; } };
  take(todayKey().slice(0, 7));
  for (const p of state.posts || []) take(p.dateKey?.slice(0, 7));
  for (const l of state.finance?.rows?.contract || []) { take(l.from?.slice(0, 7)); take(l.to?.slice(0, 7)); }
  const all = [];
  for (let m = lo; m <= hi && all.length < 120; m = nextMonth(m)) all.push(m);

  const sig = `${lo}|${hi}`;
  if (sel.dataset.sig !== sig) {
    sel.innerHTML = all.map((m) => `<option value="${m}">${escapeHtml(labelOf(m))}</option>`).join('');
    sel.dataset.sig = sig;
  }
  sel.value = cur;
}

export function syncSyncLabel() {
  const el = $id('sync-label');
  const btn = $id('btn-refresh');
  if (!el) return;

  if (state.status === 'login') { el.textContent = 'Log in with Lark to see the calendar'; return; }
  if (state.status === 'loading') { el.textContent = 'Reading the Posts table in Lark\u2026'; return; }
  if (state.status === 'error') { el.textContent = 'Couldn\u2019t read the Posts table'; return; }

  // The page reads Lark again every minute on its own, so this line is a
  // reassurance that it is current rather than a warning that it is not.
  el.innerHTML = state.refreshing
    ? 'Checking Lark\u2026'
    : `<b>${countPosts(state.posts)}</b> posts \u00b7 synced ${escapeHtml(sinceLabel(state.syncedAt))}`;

  if (btn) {
    btn.classList.toggle('is-busy', state.refreshing);
    btn.disabled = state.refreshing;
  }

  // A red dot while a read is in flight, including the silent minute poll, so
  // there is always a visible sign that the page is talking to Lark.
  const dot = document.getElementById('refresh-dot');
  if (dot) dot.hidden = !state.refreshing;

  const chk = document.getElementById('chk-auto');
  if (chk) chk.checked = state.autoRefresh;
}

/* ------------------------------ notifications ------------------------------ */

/*
 * Two notices share one component and one corner of the screen: work whose
 * date has gone by without being posted, and work whose date is about to
 * arrive. They stack bottom-right, past due on top, because a missed deadline
 * outranks an approaching one.
 *
 * Dismissing either is "not now", not "never". Each comes back when its count
 * rises, when a refresh brings changed data, or after ALERT_SNOOZE_MS - so
 * closing the box cannot quietly make a real backlog disappear for the rest of
 * the day.
 */

const WARN_ICON = `
  <svg class="notice__icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3.6 1.8 20.4h20.4L12 3.6Z" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linejoin="round"/>
    <path d="M12 9.6v4.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="12" cy="17.4" r="1.25" fill="currentColor"/>
  </svg>`;

const CLOCK_ICON = `
  <svg class="notice__icon" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>
    <path d="M12 6.8V12l3.4 2.1" fill="none" stroke="currentColor" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

/** Which brands a set of postings belongs to, as a phrase. */
function whoFrom(list) {
  const brands = Array.from(new Set(list.map((p) => brandMeta(p.brandKey).label)));
  return brands.length === 1 ? brands[0] : `${brands.length} brands`;
}

const dayGap = (aKey, bKey) => Math.round(
  (Date.parse(`${bKey}T00:00:00`) - Date.parse(`${aKey}T00:00:00`)) / 86400000);

/** True when a notice is currently allowed to be on screen. */
function noticeLive(n, ackCount, snoozeUntil) {
  if (!n) return false;
  if (n > ackCount) return true;          // it got worse since it was dismissed
  return snoozeUntil > 0 && Date.now() >= snoozeUntil;
}

function noticeHTML({ kind, icon, title, detail, action, act, dismiss }) {
  return `<div class="notice notice--${kind}">
      ${icon}
      <div class="notice__body">
        <b>${title}</b>
        <span>${detail}</span>
        <button class="btn btn--primary" data-act="${act}">${escapeHtml(action)}</button>
      </div>
      <button class="notice__x" data-act="${dismiss}" aria-label="Dismiss">\u2715</button>
    </div>`;
}

/*
 * The rendered markup, so an unchanged notice is left completely alone.
 *
 * This runs on a timer as well as on every filter change, and rewriting the
 * innerHTML restarts the entry and nudge animations - so a notice that had
 * nothing new to say would twitch every fifteen seconds.
 */
let noticeSig = '';

export function renderAlert() {
  const bar = $id('alertbar');
  if (!bar) return;

  const ready = state.status === 'ready';
  const overdue = ready ? getOverdue() : [];
  const upcoming = ready ? getUpcoming() : [];

  const cards = [];

  if (noticeLive(countPosts(overdue), state.alertAckCount, state.alertSnoozeUntil)) {
    const n = countPosts(overdue);
    const days = Math.max(1, dayGap(overdue[0].dateKey, todayKey()));
    cards.push(noticeHTML({
      kind: 'late',
      icon: WARN_ICON,
      title: `${n} post${n === 1 ? '' : 's'} past due`,
      detail: `${n === 1 ? 'Its date has' : 'Their dates have'} gone by without being marked
        Posted \u00b7 ${escapeHtml(whoFrom(overdue))} \u00b7 oldest is ${days}
        day${days === 1 ? '' : 's'} ago`,
      action: `Review ${n === 1 ? 'it' : 'them'}`,
      act: 'show-overdue',
      dismiss: 'dismiss-alert',
    }));
  }

  if (noticeLive(countPosts(upcoming), state.upcomingAckCount, state.upcomingSnoozeUntil)) {
    const n = countPosts(upcoming);
    const next = upcoming[0];
    const gap = dayGap(todayKey(), next.dateKey);
    // "at 12:00 AM" on a row nobody actually set a time on would be noise, so
    // the time is only named when the sheet really carries one.
    const when = gap === 0 ? 'today' : (gap === 1 ? 'tomorrow' : `in ${gap} days`);
    const at = next.timeKnown && next.minuteOfDay ? ` at ${escapeHtml(next.timeLabel)}` : '';
    cards.push(noticeHTML({
      kind: 'soon',
      icon: CLOCK_ICON,
      title: `${n} post${n === 1 ? '' : 's'} coming up`,
      detail: `Due today or tomorrow and not posted yet ·
        ${escapeHtml(whoFrom(upcoming))} · next is ${when}${at}`,
      action: `Review ${n === 1 ? 'it' : 'them'}`,
      act: 'show-upcoming',
      dismiss: 'dismiss-upcoming',
    }));
  }

  const html = cards.join('');
  if (html === noticeSig) return;
  noticeSig = html;

  bar.hidden = !cards.length;
  bar.innerHTML = html;
}

/* ---------------------------------------------------------------------------
   The mock-up notice.

   A modal that has to be acknowledged, not a banner. The day view and the
   spotlight now show real creative in platform-accurate chrome, which is
   exactly what makes them easy to mistake for a proof - so the point is made
   once, in the way, and then got out of the way entirely.

   It names the three different kinds of "not real" separately, because they
   are not equally provisional: the engagement figures are invented outright,
   the layouts are approximations, and the creative is simply whatever the
   Drive link holds today.
   ------------------------------------------------------------------------- */

export const mockNoticeOpen = () => !!document.querySelector('.modal');

export function closeMockNotice() {
  const el = document.querySelector('.modal');
  if (!el) return false;
  state.mockNoticeAck = true;
  const back = el.dataset.returnFocus === 'yes' ? lastMockFocus : null;
  el.remove();
  document.documentElement.classList.remove('modal-open');
  if (back && back.isConnected) back.focus({ preventScroll: true });
  lastMockFocus = null;
  return true;
}

let lastMockFocus = null;

/** Shown once per session, the first time the mocks are opened. */
export function maybeShowMockNotice() {
  if (state.mockNoticeAck || mockNoticeOpen()) return;
  if (state.status !== 'ready') return;

  lastMockFocus = document.activeElement;

  const el = document.createElement('div');
  el.className = 'modal';
  el.dataset.returnFocus = 'yes';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'mocknote-title');
  el.innerHTML = `
    <div class="modal__box" role="document">
      <svg class="modal__icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <path d="M12 7.6v5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <circle cx="12" cy="16.4" r="1.2" fill="currentColor"/>
      </svg>
      <h2 class="modal__title" id="mocknote-title">This is a mock-up</h2>
      <p class="modal__body">Everything past this point is a preview built from the Posts table in Lark,
        not a proof of the finished posting.</p>
      <ul class="modal__list">
        <li><b>The engagement figures are invented.</b> Likes, comments and views are generated
          so the layouts look right. They are not real numbers from anywhere.</li>
        <li><b>The layouts are approximations.</b> Close enough to judge framing and length,
          not pixel-accurate to what each platform will actually render.</li>
        <li><b>The creative is whatever the Drive link holds today.</b> It changes when the
          folder changes, and a placeholder means nothing is attached yet.</li>
      </ul>
      <div class="modal__actions">
        <button class="btn btn--primary" data-act="dismiss-mocknote" autofocus>
          Got it</button>
      </div>
    </div>`;

  document.body.appendChild(el);
  document.documentElement.classList.add('modal-open');
  el.querySelector('button').focus({ preventScroll: true });
}

/* ------------------------------- filter bar -------------------------------- */

/* ---------------------------------------------------------------------------
   Filter bar.

   One dropdown per facet rather than a wall of chips: with four facets and a
   dozen values each, the chips pushed the calendar most of a screen down. Each
   button says what is selected, so the bar still reads at a glance when it is
   closed.
   ------------------------------------------------------------------------- */

/** One row inside an open dropdown. */
const option = (field, key, label, count, active) =>
  `<button class="fopt" role="menuitemcheckbox" aria-checked="${active}"
      data-act="toggle-filter" data-field="${field}" data-value="${escapeHtml(key)}">
    <span class="fopt__box" aria-hidden="true"></span>
    <span class="fopt__label">${label}</span>
    <span class="fopt__n">${count}</span>
  </button>`;

/**
 * @param {string} field    key in state.filters
 * @param {string} title    what the button says when nothing is picked
 * @param {Array}  entries  [key, count] pairs, already ordered
 * @param {Function} render  (key) -> label markup
 */
function facet(field, title, entries, render) {
  const picked = state.filters[field];
  const open = state.openFacet === field;

  const summary = picked.size === 0
    ? title
    : (picked.size === 1
        ? entries.find(([k]) => picked.has(k))?.[1].label ?? title
        : `${title} \u00b7 ${picked.size}`);

  const options = entries.map(([key, meta]) =>
    option(field, key, render(key, meta), meta.count, picked.has(key))).join('');

  return `<div class="facet${open ? ' is-open' : ''}" data-facet="${field}">
      <button class="facet__btn" data-act="open-facet" data-field="${field}"
              aria-expanded="${open}" aria-haspopup="true">
        <span class="facet__title">${escapeHtml(summary)}</span>
        ${picked.size ? `<span class="facet__n">${picked.size}</span>` : ''}
        <svg class="facet__chev" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2"
                stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <div class="facet__menu" role="menu" ${open ? '' : 'hidden'}>
        <div class="facet__head">
          <span>${escapeHtml(title)}</span>
          ${picked.size ? `<button class="linkbtn" data-act="clear-facet"
              data-field="${field}">Clear</button>` : ''}
        </div>
        ${options}
      </div>
    </div>`;
}

export function renderFilterBar() {
  const bar = $id('filterbar');
  if (!bar || !state.facets) return;

  const f = state.facets;
  const withMeta = (map, order, metaFn) => {
    const rows = order
      ? orderedEntries(map, order)
      : Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
    return rows.map(([k, count]) => [k, { ...metaFn(k), count }]);
  };

  const brands = withMeta(f.brands, null, brandMeta);
  const platforms = withMeta(f.platforms, PLATFORM_ORDER, platformMeta);
  const statuses = withMeta(f.statuses, STATUS_ORDER, statusMeta);
  const types = withMeta(f.types, TYPE_ORDER, typeMeta);

  const dot = (hue) => `<span class="fchip__dot" style="--c:${hue}"></span>`;
  const logo = (m) => (m.icon
    ? `<img class="fchip__logo" src="${m.icon}" alt="">`
    : dot(m.hue));

  const shown = countPosts(getFiltered());
  const overdueCount = countPosts(getOverdue());
  const active = FILTER_FIELDS.reduce((n, k) => n + state.filters[k].size, 0)
    + (state.filters.overdueOnly ? 1 : 0);

  bar.classList.toggle('is-open', state.filtersOpen);

  bar.innerHTML = `
    <button class="fbar-toggle" data-act="toggle-filterbar"
            aria-expanded="${state.filtersOpen}">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 5.5h18M6.5 12h11M10 18.5h4" stroke="currentColor" stroke-width="2"
              stroke-linecap="round"/>
      </svg>
      Filters${active ? `<span class="fbar-toggle__n">${active}</span>` : ''}
    </button>

    <div class="facets">
      ${facet('brands', 'Brand', brands, (k, m) => dot(m.hue) + escapeHtml(m.label))}
      ${facet('platforms', 'Platform', platforms, (k, m) => logo(m) + escapeHtml(m.label))}
      ${facet('statuses', 'Status', statuses, (k, m) => dot(m.hue) + escapeHtml(m.label))}
      ${facet('types', 'Type', types, (k, m) => escapeHtml(m.label))}
    </div>

    <div class="filterbar__tail">
      ${overdueCount ? `<button class="fchip fchip--overdue" data-act="toggle-overdue"
          aria-pressed="${state.filters.overdueOnly}"
          title="Only show postings whose date has passed without being marked Posted">
          \u26a0 Past due<span class="fchip__n">${overdueCount}</span></button>` : ''}
      <span class="filterbar__count">showing <b>${shown}</b> of ${countPosts(state.posts)}</span>
      ${hasActiveFilters()
        ? '<button class="btn btn--ghost" data-act="clear-filters">Clear all</button>' : ''}
    </div>`;
}

/* ------------------------------ status panes ------------------------------- */

export function renderStatus() {
  const pane = $id('statuspane');
  if (!pane) return;

  if (state.status === 'ready') { pane.hidden = true; pane.innerHTML = ''; return; }
  pane.hidden = false;

  if (state.status === 'login') { pane.innerHTML = loginHTML(); return; }

  if (state.status === 'loading') {
    pane.innerHTML = `<div class="skelbar skel"></div>
      <div class="skelcal">${'<div class="skel"></div>'.repeat(35)}</div>`;
    return;
  }

  const err = state.error;
  const text = err?.kind ? err.message : describe(err, { table: 'Posts' });
  pane.innerHTML = `<div class="statepanel statepanel--error">
      <h2>The calendar couldn\u2019t read the Posts table</h2>
      <p>${escapeHtml(text || 'Something went wrong while reading Lark.')}</p>
      <p>The calendar reads the <b>Solaire Social Media Dashboard</b> Base in Lark, as you.
         If this keeps happening, check that your Lark account can open the Base.</p>
      <div class="statepanel__actions">
        <button class="btn btn--primary" data-act="refresh">Try again</button>
        <button class="btn" data-act="open-lark" data-table="posts">Open the Base in Lark \u2197</button>
      </div>
    </div>`;
}

/* ------------------------------ login screen ------------------------------ */

function loginHTML() {
  const a = state.auth;
  const msg = a.message
    ? `<p class="login__msg${a.messageKind === 'error' ? ' login__msg--error' : ''}" role="status">${escapeHtml(a.message)}</p>` : '';
  return `<div class="login${a.busy ? ' is-busy' : ''}">
      <div class="login__marks">
        <img src="img/profile_funalomax_studios.jpg" alt="">
        <img src="img/profile_funalomax.png" alt="">
        <img src="img/profile_solaire_online.jpg" alt="">
      </div>
      ${msg}
      <h2>Log in to the Social Media Calendar</h2>
      <p>The calendar reads and edits the <b>Solaire Social Media Dashboard</b> Base in Lark,
         so it needs you to log in with your Lark account first.</p>
      <button class="btn btn--primary" data-act="login">${a.busy ? 'Opening Lark\u2026' : 'Log in with Lark'}</button>
      <p class="login__fine">You\u2019ll stay logged in for about 2 hours. One login covers every Mineski
         tool in this browser, and closing the tab doesn\u2019t log you out.</p>
    </div>`;
}

/* ------------------------------ settings menu ----------------------------- */

// The gear in the header: Open in Lark, Simple / Layout and the theme. Its
// markup is in index.html; this only opens and closes it.
let settingsIsOpen = false;
export const settingsOpen = () => settingsIsOpen;
export function toggleSettings(open = !settingsIsOpen) {
  settingsIsOpen = open;
  const menu = $id('settings-menu');
  if (menu) menu.hidden = !open;
  document.querySelector('[data-act="settings-menu"]')?.setAttribute('aria-expanded', String(open));
}

/* ------------------------------ session pill ------------------------------ */

let menuOpen = false;
export const sessionMenuOpen = () => menuOpen;
export function toggleSessionMenu(open = !menuOpen) { menuOpen = open; renderSession(); }

export function renderSession() {
  const el = $id('session');
  if (!el) return;
  if (!state.auth.live) { el.hidden = true; el.innerHTML = ''; menuOpen = false; return; }
  const left = msLeft();
  const u = state.auth.user || {};
  const initials = (u.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const until = endsAt() ? new Date(endsAt()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  el.hidden = false;
  el.classList.toggle('is-low', left < LOW_AT_MS);
  el.innerHTML = `<button type="button" class="session__btn" data-act="session-menu" aria-expanded="${menuOpen}"
        title="Logged in${u.name ? ` as ${escapeHtml(u.name)}` : ''} until ${escapeHtml(until)}">
      ${u.avatar
        ? `<img class="session__av" src="${escapeHtml(u.avatar)}" alt="" referrerpolicy="no-referrer">`
        : `<span class="session__av">${escapeHtml(initials)}</span>`}
      <span class="session__left">${escapeHtml(leftLabel(left))}</span>
    </button>
    <div class="session__menu" ${menuOpen ? '' : 'hidden'}>
      <div class="session__who">${escapeHtml(u.name || 'Logged in')}</div>
      ${u.email ? `<div class="session__mail">${escapeHtml(u.email)}</div>` : ''}
      <p class="session__until">Logged in until ${escapeHtml(until)} \u00b7 ${escapeHtml(leftLabel(left))} left.</p>
      <button type="button" class="btn" data-act="login">Log in again</button>
      <button type="button" class="btn" data-act="logout">Log out</button>
      <p class="session__fine">Log out ends your login in every Mineski tool in this browser.
         You stay logged in to Lark itself.</p>
    </div>`;
}

/* --------------------------------- toasts ---------------------------------- */

/**
 * Used when a REFRESH fails. The data already on screen stays put — blanking a
 * good calendar because one re-fetch failed would be strictly worse than
 * showing slightly stale data with a warning.
 */
export function toast(title, msg, kind = 'error', ms = 7000, { action = null } = {}) {
  const host = $id('toasts');
  if (!host) return () => {};

  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.innerHTML = `<div class="toast__body">
      <div class="toast__title">${escapeHtml(title)}</div>
      ${msg ? `<div class="toast__msg">${escapeHtml(msg)}</div>` : ''}
      ${action ? `<button type="button" class="btn toast__act">${escapeHtml(action.label)}</button>` : ''}
    </div>
    <button class="toast__x" aria-label="Dismiss">\u2715</button>`;
  host.appendChild(el);

  // The only elements in the app with their own listeners rather than a
  // data-act: they own a reference to this specific toast, so delegation
  // would buy nothing and the attribute would imply a handler that does not
  // exist. ms = 0 keeps the toast until it is dismissed.
  const kill = () => el.remove();
  el.querySelector('.toast__x').addEventListener('click', kill);
  if (action) el.querySelector('.toast__act').addEventListener('click', () => { kill(); action.run(); });
  if (ms) setTimeout(kill, ms);
  return kill;
}

/**
 * Shown inside a view when the filters exclude everything.
 *
 * One line, not a panel. A month with nothing in it is not an error and there
 * is nothing to read about it - and in the day view every pixel this takes is
 * a pixel off the strips, which are sized from whatever room is left below it.
 * The button says what the sentence used to.
 */
export const emptyViewHTML = (what) =>
  `<div class="empty">
     <strong>No ${escapeHtml(what)} match these filters</strong>
     <button class="btn btn--ghost" data-act="clear-filters">Clear filters</button>
   </div>`;
