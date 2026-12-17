/* ============================================================================
   lark/tables.js — the table spec: every table the calendar reads or writes,
   its columns, their types and the options a select must have.

   One spec drives three things, so they can never disagree:
     - what the page requests and how it reads each cell,
     - the load-time check (a missing or retyped column switches off only the
       actions that need it, and says so in plain words),
     - the setup tool (tools/lark-setup), which creates what is missing and
       never deletes anything.

   Column types: text, number, count, money, percent, date, select, multi,
   checkbox. `money`, `count` and `percent` are numbers with a display format
   in Lark; a percent is stored as a fraction (12.5% is 0.125).
   ========================================================================== */

import { BASE, TABLES } from '../config.js';

export const BRANDS = ['FUNaloMAX', 'FUNaloMAX Studios', 'Solaire Online'];
export const PLATFORMS = ['Facebook', 'Instagram', 'TikTok', 'YouTube', 'X', 'LinkedIn'];
export const POST_TYPES = ['Static Post', 'Reels/Shorts', 'Dynamic/Moving', 'Album/Carousels', 'KOL/UGC Shares', 'Story'];
export const STATUSES = ['Needs Action', 'For Revision', 'For Client Approval', 'Approved', 'Scheduled', 'Posted', 'Rescheduled'];
// The three sections of the contract's cost estimate (the COC sheet).
export const SECTIONS = ['FUNaloMAX & Studios', 'Solaire Online', 'Paid ads & boosting'];
// The four deliverable lines of the contract, as the Mancom report counts them.
export const DELIVERABLES = ['Static', 'Reel', 'Carousel', 'KOL'];
export const HEALTH_EVENTS = ['Flagged', 'Restricted', 'Suspended', 'Appeal filed', 'Appeal won', 'Appeal lost', 'Restored', 'Other'];

const f = (type, extra = {}) => ({ type, ...extra });

export const SPECS = {
  posts: {
    title: 'Posts',
    id: TABLES.posts || '',
    primary: 'Title',
    fields: {
      'Title': f('text'),
      'Posting Date': f('date'),
      'Posting Time': f('text'),
      'Approval Deadline': f('date'),
      'Brand': f('select', { options: BRANDS }),
      'Platform': f('multi', { options: PLATFORMS }),
      'Type of Post': f('multi', { options: POST_TYPES }),
      'Status': f('select', { options: STATUSES }),
      'Owner': f('text'),
      'Description': f('text'),
      'Caption': f('text'),
      'Post Link': f('text'),
      'Files': f('text'),
      'Drive Link': f('text'),
      'Drive Files': f('text'),
      'Notes': f('text'),
      'Approval Deck': f('checkbox'),
      'Source': f('select', { options: ['MASTERSHEET', 'OCT-MASTERSHEET', 'NOV-MASTERSHEET', 'DEC-MASTERSHEET'] }),
      'Source Row': f('number'),
    },
    // Without these the calendar has nothing to place a post by.
    required: ['Posting Date', 'Brand'],
    // Imported rows are matched on these, so a re-run never duplicates.
    key: ['Source', 'Source Row'],
  },

  followers: {
    title: 'Followers',
    id: TABLES.followers || '',
    primary: 'Account',
    fields: {
      'Account': f('text'),
      'Date': f('date'),
      'Facebook': f('count'),
      'Instagram': f('count'),
      'X': f('count'),
      'TikTok': f('count'),
      'YouTube': f('count'),
      'LinkedIn': f('count'),
    },
    required: ['Account', 'Date'],
    key: ['Account', 'Date'],
  },

  campaigns: {
    title: 'Boost Campaigns',
    id: TABLES.campaigns || '',
    primary: 'Campaign',
    fields: {
      'Campaign': f('text'),
      'Brand': f('select', { options: BRANDS }),
      'Placement': f('text'),
      'Start': f('date'),
      'End': f('date'),
      'Budget': f('money'),
      'Spent': f('money'),
      'Status': f('select', { options: ['Planned', 'Ongoing', 'Completed', 'Paused'] }),
      'Impressions': f('count'),
      'Reach': f('count'),
      'Clicks': f('count'),
      'Link Clicks': f('count'),
      'Tracker Sheet': f('text'),
      'Notes': f('text'),
    },
    required: ['Campaign'],
    key: ['Campaign'],
  },

  spend: {
    title: 'Boost Daily Spend',
    id: TABLES.spend || '',
    primary: 'Campaign',
    fields: {
      'Campaign': f('text'),
      'Date': f('date'),
      'Spend': f('money'),
      'Impressions': f('count'),
      'Reach': f('count'),
      'Clicks': f('count'),
      'Link Clicks': f('count'),
    },
    required: ['Campaign', 'Date', 'Spend'],
    key: ['Campaign', 'Date'],
  },

  ads: {
    title: 'Boosted Ads',
    id: TABLES.ads || '',
    primary: 'Material',
    fields: {
      'Material': f('text'),
      'Campaign': f('text'),
      'Page': f('select', { options: BRANDS }),
      'JO': f('text'),
      'Start': f('date'),
      'End': f('date'),
      'Status': f('select', { options: ['Active', 'Completed', 'Flagged', 'Pushed Through & Flagged', 'Rejected'] }),
      'Appeal Status': f('select', { options: ['Completed', 'Rejected'] }),
      'Budget': f('money'),
      'Spent': f('money'),
      'Impressions': f('count'),
      'Reach': f('count'),
      'Clicks': f('count'),
      'Link Clicks': f('count'),
      'Preview Link': f('text'),
      'Ad Library ID': f('text'),
      'Tracker Row': f('number'),
    },
    required: ['Material'],
    key: ['Tracker Row'],
  },

  paid: {
    title: 'Paid Ad Lines',
    id: TABLES.paid || '',
    primary: 'Line',
    fields: {
      'Line': f('text'),
      'Month': f('date'),
      'Date': f('date'),
      'Brand': f('select', { options: BRANDS }),
      'Ad Link': f('text'),
      'Adspark Cost': f('money'),
      'Billed': f('money'),
      'Notes': f('text'),
      'Sheet Row': f('number'),
    },
    required: ['Month', 'Adspark Cost'],
    key: ['Sheet Row'],
  },

  ledger: {
    title: 'GP Ledger',
    id: TABLES.ledger || '',
    primary: 'Item',
    fields: {
      'Item': f('text'),
      'Kind': f('select', { options: ['Billing', 'Cost', 'Deduction'] }),
      'Category': f('select', {
        options: [
          'FUNaloMAX & Studios SMM', 'Solaire Online SMM', 'Documentation', 'Paid ads',
          'Agency retainer', 'Production team', 'Giveaways',
          'Loan interest', 'Representation allowance', 'Value-add spend', 'Other',
        ],
        open: true,           // people may add their own categories in Lark
      }),
      'Vendor': f('text'),
      'Start': f('date'),
      'End': f('date'),
      'Amount': f('money'),
      'Basis': f('select', { options: ['Actual', 'Forecast'] }),
      'Source': f('text'),
      'Notes': f('text'),
    },
    required: ['Kind', 'Start', 'Amount', 'Basis'],
    key: ['Item', 'Kind', 'Basis', 'Start'],
  },

  // The contract's cost estimate, one row per line of the COC sheet. The
  // deliverable lines are the monthly plan the Mancom report measures posts
  // against; every line is the budget it measures billing against. A change
  // of plan from some month on is the old line ended (To) and a new line
  // started (From), so the months before keep the plan they had.
  contract: {
    title: 'Contract Lines',
    id: TABLES.contract || '',
    primary: 'Line',
    fields: {
      'Line': f('text'),
      'Section': f('select', { options: SECTIONS }),
      'Deliverable': f('select', { options: DELIVERABLES }),
      'Qty': f('number'),
      'Freq': f('number'),
      'UOM': f('text'),
      'Rate': f('money'),
      'ASF %': f('percent'),
      'Discount %': f('percent'),
      'Paid Media': f('checkbox'),
      'From': f('date'),
      'To': f('date'),
      'Notes': f('text'),
      'COC Row': f('number'),
    },
    required: ['Line', 'Qty', 'Freq', 'Rate'],
    key: ['COC Row'],
  },

  // Flags, restrictions and suspensions of the brands' accounts, with dates:
  // what the Mancom report's Account Health page asks for. Ad-level reviews
  // stay in Boosted Ads; this is for the pages and accounts themselves.
  health: {
    title: 'Account Health',
    id: TABLES.health || '',
    primary: 'Summary',
    fields: {
      'Summary': f('text'),
      'Date': f('date'),
      'Page': f('select', { options: BRANDS }),
      'Platform': f('select', { options: PLATFORMS }),
      'Event': f('select', { options: HEALTH_EVENTS, open: true }),
      'Resolved': f('date'),
      'Link': f('text'),
      'Notes': f('text'),
    },
    required: ['Date', 'Event'],
    key: ['Date', 'Summary'],
  },
};

export const BASE_APP = BASE.app;

/** The column names a spec reads, in spec order. */
export const columnsOf = (spec) => Object.keys(spec.fields);

/** Lark's type number for each spec type. */
export const LARK_TYPE = {
  text: 1, number: 2, count: 2, money: 2, percent: 2, select: 3, multi: 4, date: 5, checkbox: 7,
};

/**
 * The definition the setup tool creates a column with, and a plainer one to
 * fall back to if Lark refuses the first (display formats vary by tenant).
 */
export function fieldDefinitions(name, def) {
  const type = LARK_TYPE[def.type];
  const opts = (def.options || []).map((n) => ({ name: n }));
  switch (def.type) {
    case 'money':
      return [
        { field_name: name, type, ui_type: 'Currency', property: { formatter: '0.00', currency_code: 'PHP' } },
        { field_name: name, type, property: { formatter: '1,000.00' } },
        { field_name: name, type, property: { formatter: '0.00' } },
      ];
    case 'count':
      return [
        { field_name: name, type, property: { formatter: '1,000' } },
        { field_name: name, type, property: { formatter: '0' } },
      ];
    case 'number':
      return [{ field_name: name, type, property: { formatter: '0' } }];
    case 'percent':
      return [
        { field_name: name, type, property: { formatter: '0.00%' } },
        { field_name: name, type, property: { formatter: '0.00' } },
      ];
    case 'date':
      return [
        { field_name: name, type, property: { date_formatter: 'yyyy/MM/dd', auto_fill: false } },
        { field_name: name, type },
      ];
    case 'select':
    case 'multi':
      return [{ field_name: name, type, property: { options: opts } }];
    default:
      return [{ field_name: name, type }];
  }
}

/**
 * Check a table's live columns against its spec.
 * @returns {{ problems: string[], missing: string[], retyped: string[], options: object }}
 */
export function checkTable(spec, fields) {
  const byName = new Map(fields.map((x) => [x.field_name, x]));
  const missing = [], retyped = [], problems = [];
  const options = {};
  for (const [name, def] of Object.entries(spec.fields)) {
    const live = byName.get(name);
    if (!live) { missing.push(name); continue; }
    if (live.type !== LARK_TYPE[def.type]) {
      retyped.push(name);
      problems.push(`${spec.title}: column “${name}” isn’t a ${def.type} column in Lark.`);
      continue;
    }
    if (def.type === 'select' || def.type === 'multi') {
      options[name] = (live.property?.options || []).map((o) => o.name);
    }
  }
  for (const name of missing) problems.push(`${spec.title}: column “${name}” is missing.`);
  return { problems, missing, retyped, options };
}
