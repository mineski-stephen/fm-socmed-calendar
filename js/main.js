/* ============================================================================
   main.js — boot, the scoped render dispatcher, and all event handling.

   Events are delegated from `document`: three listeners total, each switching
   on a data-act attribute. Because no node owns a handler, replacing innerHTML
   anywhere can never leak listeners or quietly lose behaviour.
   ========================================================================== */

import { AUTO_REFRESH_MS, LOADER_MIN_MS, ALERT_SNOOZE_MS, APP, BASE } from './config.js';
import { $ } from './utils.js';
import { todayKey, partsFromKey } from './dates.js';
import { loadPosts, buildFacets, monthsWithData, postFromRecord } from './data.js';
import { loadFollowers } from './followers.js';
import { loadFinance } from './finance-load.js';
import { renderFinance } from './render-finance.js';
import { renderMancom } from './render-mancom.js';
import { renderTable, tableGroupKeys } from './render-table.js';
import * as auth from './lark/auth.js';
import * as shared from './session.js';
import { larkLink, forgetTables } from './lark/store.js';
import { describe } from './lark/errors.js';
import {
  openEditor, openNew, closeEditor, editorOpen, restoreEditor, setEditorHooks, forgetWork,
} from './editor.js';
import {
  state, loadPrefs, savePrefs, syncHash, applyHash, invalidate,
  toggleFilter, clearFilters, setMonth, ensureSelectedDay, FILTER_FIELDS,
} from './state.js';
import { applyTheme, setThemePref, watchSystemTheme } from './theme.js';
import {
  syncShell, syncSyncLabel, renderFilterBar, renderStatus, renderAlert, toast,
  maybeShowMockNotice, closeMockNotice, mockNoticeOpen,
  renderSession, toggleSessionMenu, sessionMenuOpen, syncMonthNav,
  toggleSettings, settingsOpen,
} from './render-shell.js';
import { renderCalendar, resetCalendarCache } from './render-calendar.js';
import {
  renderDayView, refreshStripBodies, resetDayViewCache, dayViewKey, sizeRail,
  hydrateVisible, setStripFilter, clearStripFilters, setRailWidthHook,
} from './render-dayview.js';
import { renderStats } from './render-stats.js';
import { initDayRail, bindCarousels, setCarousel } from './interactions.js';
import {
  getOverdue, getUpcoming, expandByPlatform, getByDay, countPosts,
} from './selectors.js';
import * as lightbox from './lightbox.js';
import { entryKey, captionKey } from './render-post.js';
import { syncCaptionMore, recheckCaptionsOnFontLoad } from './captions.js';

const SCOPE = { SHELL: 1, FILTERS: 2, VIEW: 4, ALL: 7 };
let pending = 0, queued = false;
let rail = null;

/* A day the next render should scroll the rail to. Needed because the rail is
   only rebuilt on a month or mode change: picking a day inside the month the
   rail already shows would otherwise update state and scroll nowhere. */
let pendingScrollDay = null;

/* The Table view's search waits for a pause in the typing. */
let searchTimer = 0;

/* ------------------------------- dispatcher -------------------------------- */

function scheduleRender(scope = SCOPE.VIEW) {
  pending |= scope;
  if (queued) return;
  queued = true;

  let ran = false;
  let fallback = 0;

  const run = () => {
    if (ran) return;
    ran = true;
    clearTimeout(fallback);
    const s = pending;
    pending = 0; queued = false;
    render(s);
  };

  requestAnimationFrame(run);

  // requestAnimationFrame stops firing when the window is occluded by another
  // window - and the visibility API still reports "visible" in that case, so
  // there is nothing to detect it by. Without a fallback the UI would freeze
  // while JavaScript carried on running, which is exactly what would happen to
  // a copy of this page left open on an office display. Timers keep firing, so
  // one backstops the frame.
  fallback = setTimeout(run, 250);
}

function render(scope) {
  if (scope & SCOPE.SHELL) { syncShell(); syncSyncLabel(); }

  if (state.status !== 'ready') { renderStatus(); return; }
  renderStatus();

  if (scope & SCOPE.FILTERS) { renderFilterBar(); renderAlert(); }

  if (scope & SCOPE.VIEW) {
    syncMonthNav();
    if (state.view === 'calendar') {
      renderCalendar($('#view-calendar'));
    } else if (state.view === 'day') {
      const container = $('#view-day');
      const wanted = `${state.month.y}-${state.month.mo}|${state.mode}`;
      if (dayViewKey() !== wanted || !container.querySelector('.rail')) {
        // Capture the target BEFORE initDayRail: its initial setActive() fires
        // onDayChange, which would otherwise rewrite selectedDayKey to day 1.
        const wantDay = pendingScrollDay || state.selectedDayKey;
        // Drop the old controller first: renderDayView re-sizes the rail, and
        // the width hook must not drive a rail that is about to be replaced.
        rail = null;
        rail = initDayRail(renderDayView(container), {
          onDayChange: onRailDay,
          onMoved: hydrateVisible,
        });
        if (wantDay) {
          state.selectedDayKey = wantDay;
          rail?.goToKey(wantDay, { smooth: false });
        }
        pendingScrollDay = null;
      } else {
        refreshStripBodies();
        if (pendingScrollDay) {
          const want = pendingScrollDay;
          pendingScrollDay = null;
          state.selectedDayKey = want;
          rail?.goToKey(want);
        }
      }
      bindCarousels(container, state.carousels);
      // Covers every way into this view - the tab, a calendar day, a deep link
      // - rather than being wired to each of them separately.
      maybeShowMockNotice();
    } else if (state.view === 'table') {
      renderTable($('#view-table'));
    } else if (state.view === 'finance') {
      // However the tab was reached (a click, a link, the last visit), its
      // tables are read the first time it is drawn.
      if (state.finance.status === 'idle') ensureFinance();
      renderFinance($('#view-finance'));
    } else if (state.view === 'mancom') {
      if (state.finance.status === 'idle') ensureFinance();
      renderMancom($('#view-mancom'));
    } else {
      renderStats($('#view-stats'));
    }
  }
  /*
   * Whether a caption is clipped can only be known once it has been laid out,
   * so the "See more" controls are settled here rather than while building the
   * markup. Strips that hydrate later do their own; this covers everything
   * drawn in this pass.
   */
  syncCaptionMore();
  syncHash();
}

/*
 * Landing on a day.
 *
 * The readout is updated at once, because that is the feedback that the click
 * registered. The expensive half - measuring thirty strips and building the
 * mocks for whichever came into range - is held back a beat, so a run of rapid
 * clicks along the ruler does that work once for the day you settle on instead
 * of once per day you passed through.
 */
let dayCommit = 0;

function onRailDay(key) {
  state.selectedDayKey = key;

  const pos = $('[data-railpos]');
  if (pos) {
    const p = partsFromKey(key);
    const d = new Date(p.y, p.mo, p.d);
    pos.textContent = d.toLocaleDateString(undefined,
      { weekday: 'short', month: 'short', day: 'numeric' });
  }

  clearTimeout(dayCommit);
  dayCommit = setTimeout(() => {
    // A strip's platform lens belongs to the day you were reading, so moving on
    // drops it. Leaving it set would hide posts on a day nobody ever filtered.
    clearStripFilters(key);
    // The rail can be moved without a scroll event ever firing, so this is
    // where the strips that just came into range get built.
    hydrateVisible();
  }, 110);
}

/* --------------------------------- data ----------------------------------- */

/** Enough of the follower data to tell one reading of the tab from another. */
const followerSig = (f) => (f?.weeks || [])
  .map((w) => `${w.key}:${[...w.by].map(([n, r]) => `${n}=${r.total}`).sort().join(',')}`)
  .join('|');

function adoptPosts(posts, fingerprint = '') {
  state.posts = posts;
  state.fingerprint = fingerprint;
  state.facets = buildFacets(posts);
  state.syncedAt = Date.now();
  state.status = 'ready';
  state.error = null;
  invalidate();

  // The sheet changed, so whatever was dismissed was dismissed about a
  // different set of postings. Both notices get to speak again.
  state.alertSnoozeUntil = 0;
  state.upcomingSnoozeUntil = 0;
  state.alertAckCount = -1;
  state.upcomingAckCount = -1;

  // Open on the first month that actually has posts rather than the real
  // current month, which would often be empty.
  if (!state.month) {
    const months = monthsWithData(posts);
    const t = todayKey().slice(0, 7);
    const pick = months.includes(t) ? t : (months[0] || t);
    state.month = { y: +pick.slice(0, 4), mo: +pick.slice(5, 7) - 1 };
  }
  ensureSelectedDay();
}

async function initialLoad() {
  state.status = 'loading';
  scheduleRender(SCOPE.ALL);

  // Hold the loader for a beat even on a fast connection. A spinner that
  // flashes for 80ms reads as a glitch; a steady one reads as the page working.
  const floor = new Promise((r) => setTimeout(r, LOADER_MIN_MS));

  try {
    /*
     * Side by side, not one after the other: the follower counts are a
     * separate table and there is no reason to make the calendar wait for
     * them. loadFollowers never rejects, so only the Posts table can fail.
     */
    const [{ posts, fingerprint, table }, followers] = await Promise.all([loadPosts(), loadFollowers()]);
    await floor;
    state.lark.posts = table;
    state.followers = followers;
    adoptPosts(posts, fingerprint);
  } catch (err) {
    await floor;
    // Lark refused the login: the session-end handler already put the login
    // screen up, and an error panel on top of it would only confuse.
    if (state.status === 'login') { hideLoader(); return; }
    state.status = 'error';
    state.error = err;
  }
  resetCalendarCache();
  resetDayViewCache();
  render(SCOPE.ALL);
  hideLoader();
  if (state.status !== 'ready') return;
  if (usesFinance()) ensureFinance();
  tableNotice();
  // An edit or a new post that was open before a re-login comes back.
  restoreEditor();
}

/** Say once per load when the Posts table has columns the page can't use. */
let noticedProblems = '';
function tableNotice() {
  const problems = state.lark.posts?.check?.problems || [];
  const sig = problems.join('|');
  if (!problems.length || sig === noticedProblems) return;
  noticedProblems = sig;
  toast('The Posts table needs a look in Lark', `${problems.join(' ')} Editing those fields is off until it\u2019s fixed.`, 'warn', 0,
    { action: { label: 'Open in Lark', run: () => openLark('posts') } });
}

/* ------------------------------ finance tab ------------------------------- */

/** The tabs drawn from the finance tables: Boosting & GP and the Mancom report. */
const usesFinance = (view = state.view) => view === 'finance' || view === 'mancom';

/**
 * The finance tables are read the first time the Boosting & GP tab opens, not
 * at start-up: most visits are about the calendar, and they are five more
 * tables. A refresh re-reads them only once they have been loaded.
 */
async function ensureFinance({ force = false } = {}) {
  const f = state.finance;
  if (!auth.currentToken() || f.status === 'loading') return;
  if (f.status === 'ready' && !force) return;
  const had = !!f.rows;
  f.status = 'loading';
  if (usesFinance() && !had) scheduleRender(SCOPE.VIEW);
  try {
    const r = await loadFinance();
    if (!auth.currentToken()) return;
    const changed = r.fingerprint !== f.fingerprint;
    Object.assign(f, {
      status: 'ready', rows: r.rows, ids: r.ids, problems: r.problems, failed: r.failed,
      fingerprint: r.fingerprint, loadedAt: Date.now(), message: '',
    });
    if (usesFinance() && (changed || !had)) scheduleRender(SCOPE.VIEW);
  } catch (err) {
    if (err?.deadToken || !auth.currentToken()) return;
    f.status = had ? 'ready' : 'error';
    f.message = describe(err);
    if (had && force) toast('Couldn\u2019t refresh the finance tables', describe(err), 'error');
    if (usesFinance()) scheduleRender(SCOPE.VIEW);
  }
}

function hideLoader() {
  const el = $('#loader');
  if (!el || el.hidden) return;
  el.hidden = true;
  // the CSS keeps it in flow while it fades, then this takes it out entirely
  setTimeout(() => el.remove(), 500);
}

/**
 * Re-read the sheet. The data already on screen stays put throughout: a failed
 * re-fetch must never blank a calendar that was working a second ago.
 *
 * `quiet` is the automatic minute poll. It says nothing on success and, more
 * importantly, does not touch the DOM at all when the sheet has not changed -
 * otherwise the page would rebuild itself under the user every sixty seconds.
 */
async function refresh({ quiet = false, silent = false } = {}) {
  if (state.refreshing || state.status === 'login') return;
  if (state.status === 'error') { initialLoad(); return; }

  state.refreshing = true;
  syncSyncLabel();   // paints the red dot; the label only changes when not quiet

  // Preserve exactly where the user was.
  const keepScroll = $('.rail')?.scrollLeft ?? 0;
  const keepDay = state.selectedDayKey;

  // The finance tables follow along once they have been read, and only when
  // someone is looking at them (or asked for a refresh).
  if (state.finance.rows && (usesFinance() || !quiet)) ensureFinance({ force: true });

  try {
    const [{ posts, fingerprint, table }, followers] = await Promise.all([loadPosts(), loadFollowers()]);
    state.lark.posts = table;
    /*
     * Follower counts live in their own table, so they can move in a week
     * when the posts have not changed a cell. Adopted before the
     * unchanged-fingerprint shortcut below, and if they DID move the view is
     * redrawn even though the calendar is identical.
     */
    const before = followerSig(state.followers);
    if (followers.weeks.length || !state.followers) state.followers = followers;
    const followersMoved = followerSig(state.followers) !== before;

    const unchanged = fingerprint === state.fingerprint;

    state.refreshing = false;

    if (unchanged) {
      // Nothing moved in Lark. Just bump the clock.
      state.syncedAt = Date.now();
      syncSyncLabel();
      if (followersMoved) scheduleRender(SCOPE.VIEW);
      if (!quiet && !silent) {
        toast('Already up to date',
          followersMoved
            ? `${countPosts(posts)} posts, unchanged - follower counts updated.`
            : `${countPosts(posts)} posts, nothing changed.`, 'ok', 2600);
      }
      return;
    }

    adoptPosts(posts, fingerprint);
    state.selectedDayKey = keepDay;

    resetCalendarCache();
    resetDayViewCache();
    render(SCOPE.ALL);

    const r = $('.rail');
    if (r) r.scrollLeft = keepScroll;

    if (!silent) {
      toast(quiet ? 'Calendar updated' : 'Calendar refreshed',
        `${countPosts(posts)} posts read from Lark.`, 'ok', 3500);
    }
    tableNotice();
  } catch (err) {
    state.refreshing = false;
    syncSyncLabel();
    if (state.status === 'login') return;
    // A failed background poll is not worth interrupting anyone over; the next
    // one is only a minute away.
    if (!quiet) toast('Refresh failed', describe(err, { table: 'Posts' }), 'error');
  }
}

/* ------------------------------ after a save ------------------------------ */

/**
 * Put what Lark stored straight on screen, then re-read quietly so every
 * count and notice catches up. `id` is the post that changed; `record` is
 * Lark's copy of it after the save (null when it was deleted, or when it
 * couldn't be read back).
 */
function afterWrite(id, record, { follow = false } = {}) {
  const list = state.posts.filter((p) => p.id !== id);
  const next = record ? postFromRecord(record) : null;
  if (next) list.push(next);
  if (record || !list.length || list.length !== state.posts.length) {
    const keepDay = state.selectedDayKey;
    adoptPosts(list, '');            // '' so the quiet re-read below always rebuilds
    state.selectedDayKey = keepDay;
    if (next && follow && next.dateKey) {
      setMonth(next.dateParts.y, next.dateParts.mo);
      state.selectedDayKey = next.dateKey;
      pendingScrollDay = next.dateKey;
    }
    resetCalendarCache();
    resetDayViewCache();
    render(SCOPE.ALL);
  }
  if (next) requestAnimationFrame(() => flashPost(next));
  refresh({ quiet: true, silent: true });
}

/** Show where a saved post landed. */
function flashPost(post) {
  const els = [
    ...document.querySelectorAll(`[data-act="edit-post"][data-post="${CSS.escape(post.id)}"]`),
  ].map((b) => b.closest('.pcard, .postframe')).filter(Boolean);
  els.push(...document.querySelectorAll(`.trow[data-post="${CSS.escape(post.id)}"]`));
  const cell = document.querySelector(`.cell[data-key="${CSS.escape(post.dateKey)}"]`);
  if (state.view === 'calendar' && cell) els.push(cell);
  for (const el of els) {
    el.classList.remove('is-saved');
    void el.offsetWidth;
    el.classList.add('is-saved');
    setTimeout(() => el.classList.remove('is-saved'), 2400);
  }
}

function openLark(table = 'posts', recordId = '') {
  larkLink(table, recordId).then((url) => window.open(url, '_blank', 'noopener,noreferrer'));
}

/* --------------------------------- session -------------------------------- */

/** Logged in: start the clock and read the Base. */
function startSession() {
  state.auth.live = true;
  state.auth.message = '';
  state.auth.busy = false;
  state.auth.user = auth.user();
  auth.resumed();
  auth.startClock();
  auth.loadUser().then((u) => { if (u) { state.auth.user = u; renderSession(); } });
  syncShell();
  initialLoad();
}

/** Logged out: the login screen, with why. */
function showLogin(message = '', kind = 'warn') {
  state.auth.live = false;
  state.auth.busy = false;
  state.auth.message = message;
  state.auth.messageKind = kind;
  state.status = 'login';
  hideLoader();
  render(SCOPE.ALL);
  renderAlert();     // the overdue and upcoming notices go with the data
  // Can this page log in from here at all? Says so up front if not.
  auth.redirectProblem().then((problem) => {
    if (problem && state.status === 'login' && !state.auth.message) {
      state.auth.message = problem;
      state.auth.messageKind = 'error';
      renderStatus();
    }
  });
}

/**
 * The login ended (expired, logged out here or in another tab, or refused by
 * Lark). Close everything, drop every business number from memory, and show
 * the login screen. Unsaved edits stay in this browser for after the next
 * login, unless the person logged out on purpose.
 */
function onSessionEnded(message, opts = {}) {
  closeEditor({ keep: !opts.loggedOut });
  if (opts.loggedOut) forgetWork();
  if (lightbox.isOpen()) lightbox.close();
  if (mockNoticeOpen()) closeMockNotice();
  toggleSessionMenu(false);
  closeWarn();
  state.posts = [];
  state.facets = null;
  state.followers = null;
  state.fingerprint = '';
  state.lark.posts = null;
  state.finance = { status: 'idle', rows: null, ids: {}, problems: [], failed: [], fingerprint: '', loadedAt: 0, message: '' };
  state.auth.user = null;
  noticedProblems = '';
  forgetTables();
  invalidate();
  resetCalendarCache();
  resetDayViewCache();
  showLogin(message, 'warn');
}

let closeWarnToast = null;
function closeWarn() { if (closeWarnToast) { closeWarnToast(); closeWarnToast = null; } }

/** Five minutes left. */
function onSessionWarn(expiresAt) {
  closeWarn();
  const at = new Date(expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  closeWarnToast = toast(`Your login ends at ${at}.`, 'Log in again to keep working without a break.', 'warn', 0,
    { action: { label: 'Log in again', run: login } });
}

/** Another tab (of any Mineski tool) logged in or renewed the login. */
function onSharedLogin({ renewed }) {
  if (!renewed) {
    if (state.status === 'login' && !state.auth.busy) startSession();
    return;
  }
  closeWarn();
  const before = state.auth.user;
  state.auth.user = auth.user();
  renderSession();
  auth.loadUser().then((u) => {
    if (!u) return;
    state.auth.user = u;
    renderSession();
    // Someone else logged in: nothing loaded for the last person stays.
    const who = (x) => x?.email || x?.name || '';
    if (before && who(before) && who(u) && who(before) !== who(u)) {
      closeEditor({ keep: false });
      forgetWork();
      state.finance = { status: 'idle', rows: null, ids: {}, problems: [], failed: [], fingerprint: '', loadedAt: 0, message: '' };
      forgetTables();
      initialLoad();
    }
  });
}

function login() {
  state.auth.busy = true;
  if (state.status === 'login') renderStatus();
  // The hash keeps the view and day; any open edit is already saved in this
  // browser and comes back after Lark sends the person back here.
  auth.startLogin(location.hash).catch((err) => {
    state.auth.busy = false;
    if (state.status === 'login') {
      state.auth.message = describe(err);
      state.auth.messageKind = 'error';
      renderStatus();
    } else {
      toast('Couldn\u2019t start the login', describe(err), 'error');
    }
  });
}

/* -------------------------------- actions ---------------------------------- */

const ACTIONS = {
  'set-view'(el) {
    state.view = el.dataset.view;
    savePrefs();
    scheduleRender(SCOPE.ALL);
    if (usesFinance()) ensureFinance();
  },

  /* ------------------------------ Lark ------------------------------------ */

  login() { login(); },
  logout() { toggleSessionMenu(false); auth.logout(); },
  'session-menu'() { toggleSessionMenu(); },
  'settings-menu'() { toggleSettings(); },
  'open-lark'(el) { openLark(el.dataset.table || 'posts', el.dataset.record || ''); },
  'reload-finance'() { ensureFinance({ force: true }); },

  'edit-post'(el) {
    const post = state.posts.find((p) => p.id === el.dataset.post);
    if (!post) return;
    if (lightbox.isOpen()) lightbox.close();
    openEditor(post);
  },

  /* ------------------------------ table ----------------------------------- */

  // A row: its record card, every field editable.
  'open-card'(el) {
    const post = state.posts.find((p) => p.id === el.dataset.post);
    if (post) openEditor(post);
  },

  'table-sort'(el) {
    const t = state.table;
    const key = el.dataset.sort;
    if (t.sort === key) t.dir = -t.dir;
    else { t.sort = key; t.dir = 1; }
    savePrefs();
    scheduleRender(SCOPE.VIEW);
  },

  'table-group'(el) {
    state.table.group = el.value;
    state.table.closed.clear();
    savePrefs();
    scheduleRender(SCOPE.VIEW);
  },

  'table-range'(el) {
    state.table.range = el.value === 'all' ? 'all' : 'month';
    state.table.closed.clear();
    savePrefs();
    scheduleRender(SCOPE.VIEW);
  },

  'table-search'(el) {
    if (state.table.q === el.value) return;
    state.table.q = el.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => scheduleRender(SCOPE.VIEW), 140);
  },

  'table-clear-search'() {
    state.table.q = '';
    const box = $('[data-act="table-search"]');
    if (box) { box.value = ''; box.focus(); }
    scheduleRender(SCOPE.VIEW);
  },

  'table-fold'(el) {
    const closed = state.table.closed;
    const key = el.dataset.group;
    if (closed.has(key)) closed.delete(key); else closed.add(key);
    scheduleRender(SCOPE.VIEW);
  },

  'table-fold-all'() {
    const keys = tableGroupKeys();
    const closed = state.table.closed;
    if (keys.every((k) => closed.has(k))) closed.clear();
    else keys.forEach((k) => closed.add(k));
    scheduleRender(SCOPE.VIEW);
  },

  'new-post'(el) {
    const key = el.dataset.key || (state.view === 'day' ? state.selectedDayKey : '');
    if (lightbox.isOpen()) lightbox.close();
    openNew({ dateKey: key });
  },

  'set-mode'(el) {
    state.mode = el.dataset.mode;
    savePrefs();
    resetDayViewCache();
    scheduleRender(SCOPE.ALL);
  },

  'set-theme'(el) {
    setThemePref(el.dataset.theme);
    scheduleRender(SCOPE.SHELL);
  },

  'open-facet'(el) {
    const field = el.dataset.field;
    state.openFacet = state.openFacet === field ? null : field;
    renderFilterBar();
  },

  'toggle-filter'(el) {
    // The dropdown stays open: picking two platforms should not mean opening
    // the menu twice.
    toggleFilter(el.dataset.field, el.dataset.value);
    scheduleRender(SCOPE.FILTERS | SCOPE.VIEW);
  },

  'clear-facet'(el) {
    state.filters[el.dataset.field].clear();
    invalidate();
    scheduleRender(SCOPE.FILTERS | SCOPE.VIEW);
  },

  'toggle-filterbar'() {
    state.filtersOpen = !state.filtersOpen;
    renderFilterBar();
    sizeRail();
  },

  'clear-filters'() {
    state.openFacet = null;
    clearFilters();
    scheduleRender(SCOPE.FILTERS | SCOPE.VIEW);
  },

  'toggle-overdue'() {
    state.filters.overdueOnly = !state.filters.overdueOnly;
    invalidate();
    scheduleRender(SCOPE.FILTERS | SCOPE.VIEW);
  },

  /*
   * The banner's call to action. It narrows to the backlog AND opens the month
   * the oldest one sits in, so "review them" lands somewhere useful instead of
   * quietly applying a filter to whatever month happened to be on screen.
   */
  'show-overdue'() {
    const late = getOverdue();
    if (!late.length) return;

    for (const f of FILTER_FIELDS) state.filters[f].clear();
    state.filters.overdueOnly = true;
    state.alertAckCount = countPosts(late);
    state.alertSnoozeUntil = 0;   // reviewed, not postponed

    const first = late[0];
    setMonth(+first.monthKey.slice(0, 4), +first.monthKey.slice(5, 7) - 1);
    state.selectedDayKey = first.dateKey;
    pendingScrollDay = first.dateKey;
    state.view = 'day';
    savePrefs();
    resetDayViewCache();
    invalidate();
    scheduleRender(SCOPE.ALL);
  },

  /* ---------------------------- the overlay ------------------------------ */

  /** One post, examined on its own. */
  spotlight(el) {
    const wanted = el.dataset.entry;
    const all = expandByPlatform(state.posts);
    const at = all.findIndex((e) => entryKey(e.post, e.platformKey) === wanted);
    if (at < 0) return;
    lightbox.open([all[at]], 0, dayTitle(all[at].post.dateKey));
    maybeShowMockNotice();
  },

  /**
   * Every post for one day, as a carousel.
   *
   * Built from what the strip behind it is actually showing: the global
   * filters via getByDay, and that strip's own platform lens if one is set.
   * Opening a day narrowed to Instagram and getting the Facebook posts back
   * would make the overlay disagree with the thing it was opened from.
   */
  'expand-day'(el) {
    const key = el.dataset.key;
    const only = el.closest('.strip')?.dataset.only || '';
    let list = expandByPlatform(getByDay().get(key) || []);
    if (only) list = list.filter((e) => e.platformKey === only);
    if (!list.length) return;
    lightbox.open(list, 0, dayTitle(key));
    maybeShowMockNotice();
  },

  'dismiss-mocknote'() { closeMockNotice(); },

  'lightbox-close'() { lightbox.close(); },
  'lightbox-prev'() { lightbox.step(-1); },
  'lightbox-next'() { lightbox.step(1); },

  /*
   * Narrows to what is about to go out and opens the day the next one sits on,
   * the same way the past-due notice does. The window is a couple of days, so
   * the month is the one the soonest posting is in, not necessarily this one.
   */
  'show-upcoming'() {
    const soon = getUpcoming();
    if (!soon.length) return;

    for (const f of FILTER_FIELDS) state.filters[f].clear();
    state.filters.overdueOnly = false;
    state.upcomingAckCount = countPosts(soon);
    state.upcomingSnoozeUntil = 0;

    const first = soon[0];
    setMonth(+first.monthKey.slice(0, 4), +first.monthKey.slice(5, 7) - 1);
    state.selectedDayKey = first.dateKey;
    pendingScrollDay = first.dateKey;
    state.view = 'day';
    savePrefs();
    resetDayViewCache();
    invalidate();
    scheduleRender(SCOPE.ALL);
  },

  /*
   * Dismissing is "not now", not "never".
   *
   * The count is remembered so the notice returns the moment the number goes
   * up, and a snooze deadline is set so it also returns on its own after
   * ALERT_SNOOZE_MS. Work that is still past due ten minutes later is still
   * past due, and a box that stayed shut for the rest of the session would
   * quietly turn a real backlog into nobody's problem.
   */
  'dismiss-alert'() {
    state.alertAckCount = countPosts(getOverdue());
    state.alertSnoozeUntil = Date.now() + ALERT_SNOOZE_MS;
    renderAlert();
    armSnooze();
  },

  'dismiss-upcoming'() {
    state.upcomingAckCount = countPosts(getUpcoming());
    state.upcomingSnoozeUntil = Date.now() + ALERT_SNOOZE_MS;
    renderAlert();
    armSnooze();
  },

  /*
   * A platform chip in a strip header narrows THAT strip to that platform.
   * Local and temporary by design: the global filter bar would empty every
   * other day in the month, which is not what "show me just the Instagram
   * posts on the 18th" means.
   */
  'strip-platform'(el) {
    const strip = setStripFilter(el.dataset.key, el.dataset.platform);
    // The body was replaced wholesale, so any carousel inside it is new DOM
    // and needs its swipe handler back.
    if (strip) bindCarousels(strip, state.carousels);
  },

  'prev-month'() { setMonth(state.month.y, state.month.mo - 1); afterMonthChange(); },
  'next-month'() { setMonth(state.month.y, state.month.mo + 1); afterMonthChange(); },

  // The Mancom tab's "As of" day; the Latest button (no value) goes back to
  // the default, the month's end or today.
  'mancom-asof'(el) {
    const v = el.value || '';
    state.mancomAsOf = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    scheduleRender(SCOPE.VIEW);
  },

  // The header's list of months.
  'pick-month'(el) {
    const m = /^(\d{4})-(\d{2})$/.exec(el.value || '');
    if (!m) return;
    setMonth(+m[1], +m[2] - 1);
    afterMonthChange();
  },

  today() {
    const t = todayKey();
    const p = partsFromKey(t);
    setMonth(p.y, p.mo);
    state.selectedDayKey = t;
    afterMonthChange();
  },

  'select-day'(el) {
    state.selectedDayKey = el.dataset.key;
    pendingScrollDay = el.dataset.key;
    state.view = 'day';
    savePrefs();
    scheduleRender(SCOPE.ALL);
  },

  'prev-day'() { rail?.goToIndex(rail.currentIndex() - 1); },
  'next-day'() { rail?.goToIndex(rail.currentIndex() + 1); },

  'ruler-day'(el) { rail?.goToIndex(+el.dataset.i); },

  /**
   * A click on a day strip: take me to that day.
   *
   * Only reachable on a strip you are NOT on - the contents of the active one
   * handle their own clicks, and the contents of every other one are inert, so
   * a click there lands on the strip itself.
   */
  'goto-day'(el) {
    if (el.classList.contains('strip--active')) return;
    rail?.goToKey(el.dataset.key);
  },

  open(el) {
    const url = el.dataset.url;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  },

  /*
   * "See more" redraws only the thing it was clicked in.
   *
   * The same post can be on screen twice at once - in a day strip, and in the
   * spotlight over the top of it - so the expanded flag is keyed by context as
   * well as by post. Before this, one click toggled both copies and rebuilt
   * the whole day view behind the overlay, which is why the strip underneath
   * visibly shifted every time.
   */
  'expand-caption'(el) {
    const key = captionKey(el.dataset.post, el.dataset.scope || '');
    if (state.expanded.has(key)) state.expanded.delete(key);
    else state.expanded.add(key);

    if (el.dataset.scope === lightbox.SCOPE) lightbox.rerender();
    else scheduleRender(SCOPE.VIEW);
  },

  /*
   * A follower chart's account key, which is also its filter: one control per
   * chart, so narrowing it and reading its legend are the same gesture.
   */
  'follower-account'(el) {
    const { platform, account } = el.dataset;
    if (!platform || !account) return;
    const set = state.followerAccounts.get(platform) || new Set();
    if (set.has(account)) set.delete(account);
    else set.add(account);
    if (set.size) state.followerAccounts.set(platform, set);
    else state.followerAccounts.delete(platform);
    scheduleRender(SCOPE.VIEW);
  },

  'follower-clear'(el) {
    if (el.dataset.platform) state.followerAccounts.delete(el.dataset.platform);
    else state.followerAccounts.clear();
    scheduleRender(SCOPE.VIEW);
  },

  'carousel-nav'(el) {
    const car = el.closest('.igcar');
    if (!car) return;
    const now = +getComputedStyle(car).getPropertyValue('--i') || 0;
    setCarousel(car, Math.round(now) + (+el.dataset.step), state.carousels);
  },

  refresh() { refresh(); },

  'toggle-auto'(el) {
    state.autoRefresh = !!el.checked;
    savePrefs();
    syncSyncLabel();
    // Turning it back on should not leave the data a minute out of date.
    if (state.autoRefresh && Date.now() - state.syncedAt > AUTO_REFRESH_MS) {
      refresh({ quiet: true });
    }
  },

  'toggle-collapse'(el) {
    const key = el.dataset.entry;
    const card = el.closest('.postframe, .pcard');
    if (!key || !card) return;

    const nowCollapsed = !state.collapsed.has(key);
    if (nowCollapsed) state.collapsed.add(key); else state.collapsed.delete(key);

    // Toggled directly rather than through a re-render: this has to feel
    // instant, and rebuilding the strip would throw away its scroll position.
    card.classList.toggle('is-collapsed', nowCollapsed);
    el.setAttribute('aria-expanded', String(!nowCollapsed));
    el.setAttribute('title', nowCollapsed ? 'Show this post' : 'Hide this post');
  },

  'copy-caption'(el) {
    const post = state.posts.find((p) => p.id === el.dataset.post);
    if (!post || !post.caption) return;
    copyText(post.caption).then((ok) => {
      if (ok) copyToast('Copied to clipboard');
      else copyToast('Could not copy', true);
    });
  },
};

/* ------------------------------ notifications ------------------------------ */

/**
 * Bring a dismissed notice back when its snooze runs out.
 *
 * One timer for both notices, re-armed for whichever deadline is nearest, so
 * dismissing twice does not leave two timers racing each other.
 */
let snoozeTimer = 0;
function armSnooze() {
  clearTimeout(snoozeTimer);
  const due = [state.alertSnoozeUntil, state.upcomingSnoozeUntil]
    .filter((t) => t > Date.now());
  if (!due.length) return;
  const wait = Math.min(...due) - Date.now();
  snoozeTimer = setTimeout(() => { renderAlert(); armSnooze(); }, wait + 50);
}

/**
 * Clipboard write with a fallback.
 *
 * navigator.clipboard is unavailable on insecure origins other than localhost,
 * which includes plenty of internal hosts, so the old execCommand path is kept
 * for those rather than failing silently.
 */
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** The little confirmation that pops out of the middle of the screen. */
let copyTimer = 0;
function copyToast(text, failed = false) {
  document.querySelector('.copytoast')?.remove();
  clearTimeout(copyTimer);

  const el = document.createElement('div');
  el.className = 'copytoast';
  el.innerHTML = (failed
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
      'stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
      'stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.5 5.2 5.2L20 7"/></svg>'
    ) + `<span>${text}</span>`;

  document.body.appendChild(el);
  copyTimer = setTimeout(() => el.remove(), 1500);
}

/** "Friday, 18 September 2026" for the overlay heading. */
function dayTitle(dateKey) {
  const p = partsFromKey(dateKey);
  if (!p) return '';
  const d = new Date(p.y, p.mo, p.d);
  return d.toLocaleDateString(undefined,
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function afterMonthChange() {
  // The header's month picker is for every tab. A table showing every month
  // goes back to showing one, so picking a month always shows that month.
  if (state.view === 'table' && state.table.range === 'all') {
    state.table.range = 'month';
    state.table.closed.clear();
    savePrefs();
  }
  state.mancomAsOf = null;
  ensureSelectedDay();
  resetDayViewCache();
  scheduleRender(SCOPE.VIEW | SCOPE.FILTERS);
}

/* ------------------------------ delegation --------------------------------- */

/*
 * Real creative that did not arrive.
 *
 * Every Drive image is drawn over the placeholder that was already in the box,
 * so hiding a failed one is the whole fallback - there is nothing to swap in.
 * That matters because the endpoint behind these is undocumented, a share link
 * can be made private at any moment, and a broken frame in front of a client
 * is worse than a drawn placeholder.
 *
 * Captured rather than bubbled: an image's error event does not bubble, but it
 * does propagate down the capture phase, so one listener covers every image
 * the app will ever draw - including the ones inside the spotlight, which
 * lives outside all three views.
 */
document.addEventListener('error', (e) => {
  const el = e.target;
  if (el instanceof HTMLImageElement && el.classList.contains('ph__img')) {
    el.hidden = true;
  }
}, true);


document.addEventListener('click', (e) => {
  // The session menu closes on any click outside it.
  if (sessionMenuOpen() && !e.target.closest('.session')) toggleSessionMenu(false);
  // So does the settings menu, and when its Open in Lark link is used.
  if (settingsOpen() && (!e.target.closest('.settings') || e.target.closest('#btn-lark'))) toggleSettings(false);

  // An open filter dropdown closes on any click outside itself.
  if (state.openFacet && !e.target.closest('.facet')) {
    state.openFacet = null;
    renderFilterBar();
  }

  // Real links keep their normal behaviour - including the ones inside a
  // caption, which would otherwise be swallowed by click-to-copy.
  if (e.target.closest('a[href]')) return;

  // Form controls are driven by their own "change" event below. Handling them
  // here too would preventDefault the click and stop the box ever ticking.
  if (e.target.closest('input, select, textarea, label')) return;

  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  fn(el, e);
});

// The Table view's search box filters as you type.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el instanceof HTMLInputElement && el.dataset.act === 'table-search') ACTIONS['table-search'](el, e);
});

// Enter/Space on the elements we made keyboard-reachable with role+tabindex.
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) fn(el, e);
});

document.addEventListener('keydown', (e) => {
  // The editor is a modal dialog with keys of its own.
  if (editorOpen()) return;

  if (e.key === 'Escape' && sessionMenuOpen()) { toggleSessionMenu(false); return; }
  if (e.key === 'Escape' && settingsOpen()) {
    toggleSettings(false);
    document.querySelector('[data-act="settings-menu"]')?.focus();
    return;
  }

  /*
   * The mock-up notice is on top of everything, including the spotlight, so it
   * takes Escape first - otherwise Escape would close the overlay behind it and
   * leave the dialog floating over the day view. Escape counts as
   * acknowledging it: a modal you cannot dismiss from the keyboard is worse
   * than one that can be.
   */
  if (mockNoticeOpen()) {
    if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); closeMockNotice(); }
    return;
  }

  // While the overlay is up it owns Escape and the arrow keys; letting them
  // through would step the rail behind it.
  if (lightbox.handleKey(e)) return;

  if (e.key === 'Escape' && state.openFacet) {
    state.openFacet = null;
    renderFilterBar();
    return;
  }

  if (e.key !== 'Enter' && e.key !== ' ') {
    if ((e.key === 'r' || e.key === 'R') && state.status !== 'login') {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      refresh();
    }
    return;
  }
  const el = e.target.closest?.('[data-act][tabindex], [data-act][role="button"]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  fn(el, e);
});

/* --------------------------------- boot ------------------------------------ */

async function boot() {
  window.__fmcalBooted = true;   // tells the watchdog in js/boot-guard.js to stand down
  shared.adopt(APP.key);         // a login kept the old, per-tab way moves to the shared one
  loadPrefs();
  applyTheme();
  watchSystemTheme(() => scheduleRender(SCOPE.SHELL));

  // The Base address lives in config.js only; the markup carries a placeholder
  // href so the button is never a dead link if this ever fails to run.
  const lark = $('#btn-lark');
  if (lark) lark.href = BASE.wiki;

  setEditorHooks({
    onSaved: (record, id) => afterWrite(id, record, { follow: true }),
    onCreated: (record) => afterWrite(record.record_id, record, { follow: true }),
    onDeleted: (id) => afterWrite(id, null),
  });
  auth.onEnd(onSessionEnded);
  auth.onTick(() => renderSession());
  auth.onWarn(onSessionWarn);
  auth.onShared(onSharedLogin);

  // A save or delete that is still talking to Lark must not be cut off.
  window.addEventListener('beforeunload', (e) => {
    if (!auth.busyWorking()) return;
    e.preventDefault();
    e.returnValue = '';
  });

  window.addEventListener('hashchange', () => {
    // syncHash() uses replaceState, which fires no event, so anything that
    // lands here was a real navigation: re-apply it.
    applyHash();
    scheduleRender(SCOPE.ALL);
  });

  // Re-centre whenever the strips change width. Every strip moved, so the
  // offset that had the selected day in the middle now has it half off the
  // edge - which is exactly the sliced-off look the fitting is there to avoid.
  setRailWidthHook(() => {
    if (state.view !== 'day' || !rail) return;
    rail.goToKey(state.selectedDayKey, { smooth: false });
    rail.syncBar?.();
  });

  recheckCaptionsOnFontLoad();

  window.addEventListener('resize', () => {
    // A narrower card wraps a caption differently, so a "See more" that was
    // unnecessary a moment ago may be needed now, and the other way round.
    syncCaptionMore();
    if (state.view !== 'day') return;
    // sizeRail divides the new width into whole strips, so this is what keeps
    // a resized window from leaving a sliced-off column at each edge.
    sizeRail();
    rail?.syncBar?.();   // the day box is sized from the rail's width
  });

  // Re-read the sheet every minute. The poll is silent and, when the CSV comes
  // back byte-identical, touches nothing at all - so a page left open on a wall
  // display stays current without redrawing itself under anyone.
  setInterval(() => {
    if (!state.autoRefresh) return;
    if (state.status === 'ready' && !document.hidden) refresh({ quiet: true });
  }, AUTO_REFRESH_MS);

  // Catch up immediately when a backgrounded tab comes back.
  document.addEventListener('visibilitychange', () => {
    if (!state.autoRefresh || document.hidden || state.status !== 'ready') return;
    if (Date.now() - state.syncedAt > AUTO_REFRESH_MS) refresh({ quiet: true });
  });

  // Keeps the "synced 20s ago" label honest between polls. The notices ride
  // along, because "coming up" is measured against today: a page left open
  // overnight would otherwise still be warning about yesterday's window.
  setInterval(() => {
    if (state.status !== 'ready') return;
    syncSyncLabel();
    renderAlert();
  }, 15000);

  // Back from Lark's login page? The code leaves the address bar first.
  const back = await auth.handleRedirect();
  if (back) applyHash();
  // Runs logged in or out: it is also what notices a login in another tab.
  auth.startClock();
  if (auth.currentToken()) {
    startSession();
  } else {
    showLogin(back && !back.ok ? back.message : '', back && !back.ok ? 'error' : 'warn');
  }
}

boot();
