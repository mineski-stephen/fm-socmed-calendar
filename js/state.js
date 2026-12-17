/* ============================================================================
   state.js — the single mutable store, plus persistence and deep links.
   ========================================================================== */

import { STORAGE_KEY } from './config.js';
import { todayKey, partsFromKey } from './dates.js';

export const VIEWS = ['calendar', 'day', 'table', 'stats', 'finance', 'mancom'];

/* The Table view's choices. */
export const TABLE_GROUPS = ['none', 'month', 'week', 'day', 'brand', 'platform', 'type', 'status', 'owner'];
export const TABLE_SORTS = ['date', 'title', 'brand', 'platform', 'type', 'status', 'owner', 'deadline'];

export const state = {
  status: 'loading',          // login | loading | ready | error
  error: null,

  /*
   * The login. `message` is what the login screen says (why it is showing:
   * the session ended, someone logged out, a login was cancelled); `user` is
   * the cached profile from js/session.js.
   */
  auth: { live: false, message: '', messageKind: 'warn', user: null, busy: false },

  /*
   * What the page knows about each Lark table it read: its id and the result
   * of the column check (missing or retyped columns, live select options).
   * The editor reads the options from here and switches off what a problem
   * blocks.
   */
  lark: { posts: null },

  /* The Boosting & GP tab: read from Lark the first time the tab is opened. */
  finance: { status: 'idle', rows: null, ids: {}, problems: [], failed: [], fingerprint: '', loadedAt: 0, message: '' },
  mancomAsOf: null,           // the Mancom tab's "As of" day, when someone picked one ('YYYY-MM-DD')

  posts: [],
  facets: null,
  // Weekly follower counts from the Followers table. Null until the first
  // read; an unreadable table leaves it with no weeks, never an error - it
  // supports the calendar rather than gating it.
  followers: null,
  /*
   * Which accounts each follower chart is showing, keyed by platform, since
   * every platform gets its own chart with its own filter. Empty or missing
   * means all of them, like every other filter here.
   *
   * Per chart rather than one set across all of them: hiding a brand's
   * backup page where it competes with the main one on Facebook should not
   * also hide that brand from Instagram, where there is only one account.
   *
   * Deliberately not the filter bar's platform filter either - that one
   * narrows POSTS, and these controls are the only ones for these charts.
   */
  followerAccounts: new Map(),
  fingerprint: '',        // hash of what Lark sent, to spot a no-op refresh
  syncedAt: 0,
  refreshing: false,
  autoRefresh: true,          // the minute poll; persisted, on by default

  view: 'calendar',           // calendar | day | table | stats | finance

  /*
   * The Table view: how rows are grouped and sorted, whether it follows the
   * month picker or lists every month, and the search box. `closed` holds the
   * groups someone folded away (by group key), for this visit only.
   */
  table: { group: 'week', sort: 'date', dir: 1, range: 'month', q: '', closed: new Set() },
  mode: 'layout',             // simple | layout
  themePref: 'system',        // system | light | dark
  theme: 'light',             // resolved; mirrored to <html data-theme>

  filters: {
    brands: new Set(),
    platforms: new Set(),
    statuses: new Set(),
    types: new Set(),
    overdueOnly: false,       // not a Set: it is a single on/off lens
  },

  month: null,                // { y, mo }
  selectedDayKey: null,

  /*
   * The mock-up notice has been acknowledged for this session.
   *
   * Deliberately NOT persisted. It is shown once per page load, the first time
   * the mocks are opened - a reload is a new viewing, and the person about to
   * put this in front of a client has almost certainly just opened it fresh.
   * Remembering the click forever would mean the one person who most needs to
   * see it never does.
   */
  mockNoticeAck: false,

  filtersOpen: false,         // narrow screens only; wide screens always show them
  openFacet: null,            // which filter dropdown is currently open
  carousels: new Map(),       // postId -> slide index
  expanded: new Set(),        // postId -> caption un-clamped
  collapsed: new Set(),       // "postId::platform" -> body hidden, note kept
  /*
   * Notification bookkeeping, one pair per notice.
   *
   * ackCount is the count the notice was dismissed at, so it comes straight
   * back if the number goes UP. snoozeUntil is when a dismissal expires, so a
   * notice that is still true reappears rather than being silenced for the
   * rest of the session.
   */
  alertAckCount: -1,          // overdue count when the notice was last dismissed
  alertSnoozeUntil: 0,
  upcomingAckCount: -1,
  upcomingSnoozeUntil: 0,


  _cache: { key: '', filtered: null, byDay: null, stats: null },
};

/** Any filter set being non-empty means "only these". Empty means "all". */
export const FILTER_FIELDS = ['brands', 'platforms', 'statuses', 'types'];

export const hasActiveFilters = () =>
  FILTER_FIELDS.some((f) => state.filters[f].size > 0) || state.filters.overdueOnly;

export function clearFilters() {
  for (const f of FILTER_FIELDS) state.filters[f].clear();
  state.filters.overdueOnly = false;
  invalidate();
}

export function toggleFilter(field, value) {
  const set = state.filters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value); else set.add(value);
  invalidate();
}

/** Drop memoised selector results. Called by every mutation that affects them. */
export function invalidate() { state._cache.key = ''; }

/* ----------------------------- persistence -------------------------------- */

export function loadPrefs() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); }
  catch { saved = null; }

  if (saved && typeof saved === 'object') {
    if (['system', 'light', 'dark'].includes(saved.themePref)) state.themePref = saved.themePref;
    if (['simple', 'layout'].includes(saved.mode)) state.mode = saved.mode;
    if (VIEWS.includes(saved.view)) state.view = saved.view;
    if (typeof saved.autoRefresh === 'boolean') state.autoRefresh = saved.autoRefresh;
    const t = saved.table;
    if (t && typeof t === 'object') {
      if (TABLE_GROUPS.includes(t.group)) state.table.group = t.group;
      if (TABLE_SORTS.includes(t.sort)) state.table.sort = t.sort;
      if (t.dir === 1 || t.dir === -1) state.table.dir = t.dir;
      if (['month', 'all'].includes(t.range)) state.table.range = t.range;
    }
  }
  // A hash deep link is an explicit intent, so it outranks what was persisted.
  applyHash();
}

export function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      themePref: state.themePref, mode: state.mode, view: state.view,
      autoRefresh: state.autoRefresh,
      table: { group: state.table.group, sort: state.table.sort, dir: state.table.dir, range: state.table.range },
    }));
  } catch { /* private mode, quota, blocked storage — never fatal */ }
}

/* ------------------------------ deep links -------------------------------- */

/** #v=day&m=2026-09&d=2026-09-16&b=funalomax&p=facebook */
export function applyHash() {
  const raw = location.hash.replace(/^#/, '');
  if (!raw) return;
  const q = new URLSearchParams(raw);

  const v = q.get('v');
  if (VIEWS.includes(v)) state.view = v;

  const mode = q.get('l');
  if (['simple', 'layout'].includes(mode)) state.mode = mode;

  const m = q.get('m');
  if (m && /^\d{4}-\d{2}$/.test(m)) {
    state.month = { y: +m.slice(0, 4), mo: +m.slice(5, 7) - 1 };
  }

  const d = q.get('d');
  if (d && partsFromKey(d)) {
    state.selectedDayKey = d;
    if (!state.month) {
      const p = partsFromKey(d);
      state.month = { y: p.y, mo: p.mo };
    }
  }

  const pairs = [['b', 'brands'], ['p', 'platforms'], ['s', 'statuses'], ['t', 'types']];
  for (const [param, field] of pairs) {
    const val = q.get(param);
    if (!val) continue;
    state.filters[field] = new Set(val.split(',').filter(Boolean));
  }
  invalidate();
}

/** Keep the address bar in step so a view can be shared with the team. */
export function syncHash() {
  const q = new URLSearchParams();
  q.set('v', state.view);
  if (state.month) {
    q.set('m', `${state.month.y}-${String(state.month.mo + 1).padStart(2, '0')}`);
  }
  if (state.view === 'day' && state.selectedDayKey) q.set('d', state.selectedDayKey);

  const pairs = [['b', 'brands'], ['p', 'platforms'], ['s', 'statuses'], ['t', 'types']];
  for (const [param, field] of pairs) {
    const set = state.filters[field];
    if (set.size) q.set(param, Array.from(set).join(','));
  }
  const next = `#${q.toString()}`;
  if (next !== location.hash) history.replaceState(null, '', next);
}

/* -------------------------------- helpers --------------------------------- */

export function setMonth(y, mo) {
  if (mo < 0) { y -= 1; mo = 11; }
  if (mo > 11) { y += 1; mo = 0; }
  state.month = { y, mo };
  invalidate();
}

export const monthKeyOfState = () =>
  state.month ? `${state.month.y}-${String(state.month.mo + 1).padStart(2, '0')}` : '';

export function ensureSelectedDay() {
  if (state.selectedDayKey && state.selectedDayKey.startsWith(monthKeyOfState())) return;
  const t = todayKey();
  state.selectedDayKey = t.startsWith(monthKeyOfState()) ? t : `${monthKeyOfState()}-01`;
}
