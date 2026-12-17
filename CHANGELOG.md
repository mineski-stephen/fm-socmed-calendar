# Changelog

## 2.1.0 (Dec 17, 2026)

- **Mancom tab**: the Mancom deck's pages from the Base, for the month picked: account health
  (Account Health table and the Boosted Ads review record), deliverables for the month and for
  the contract, budget consumption, and gross profit month by month.
- New Lark tables: **Contract Lines** (the COC cost estimate, 30 lines: the plan, the rates and
  the budget) and **Account Health** (empty, for page flags and suspensions).
- **Month picker in the header**, shared by every tab: arrows, a list of months, Today. The
  month buttons on the Calendar, Day view and Table are gone. On Boosting & GP it marks the
  month's weeks; on a Table showing every month, picking a month shows that month.
- The month's deliverables use the deck's own date splits where it has them (December 2026:
  Dec 1–9, 10–16, 17–23, 24–31) and Monday-to-Sunday weeks for other months.
- **As of** on the Mancom tab: see the report as it stood on an earlier day of the month.
- **Settings** (a gear in the header) now holds Open in Lark, Simple / Layout and the theme,
  so the header has room for the month picker.
- Budget consumption is worked out from the GP Ledger's actual billing. The deck's figure
  (11,362,562.92) adds ASF and takes off the discount twice; billed Sep to Nov is
  10,595,403.38 (26.78% of the budget, 38.58% without the paid media).
- Tests for the Mancom numbers and the monthly GP (20 tests).

## 2.0.0 (Dec 15, 2026)

The calendar now runs on the Solaire Social Media Dashboard Base in Lark, and edits it.

### Added

- **Log in with Lark.** The page shows nothing until you log in with your own Lark account
  (OAuth 2.0 with PKCE, through the shared Lark proxy). The login is shared with the other
  Mineski tools in the browser, lasts about 2 hours, and the pill in the app bar shows the time
  left, with a warning at 5 minutes.
- **Editing.** Every post has a record card where every field can be changed and saved straight
  to the Posts table: re-read before writing, only the changed fields written, read back and
  checked after. Add posts (New post, the + on a day) and delete them (asks twice).
- **Table view.** Every post as a row, grouped by week, month, day, brand, platform, type,
  status or owner; sortable, searchable and filtered by the filter bar. A row opens its record
  card.
- **Boosting & GP tab.** Gross profit week by week, to date and as forecast (GP, after loan
  interest, and after every deduction), boosting spend and results, the Meta ad review, and the
  paid-ads margin.
- Edit buttons: a pencil on every post in the Day view, Edit in the spotlight.
- `No time` where a post has no Posting Time (it used to show midnight).
- The version beside the title, and **Open in Lark** in the app bar.
- Offline tests: `npm test`.
- `tools/lark-setup/`: checks, builds and fills the Base.

### Changed

- Every view reads the Base in Lark: the Posts table, the Followers table and five finance
  tables. The Google Sheet and the CSV snapshots in `data/` are no longer read.
- The posts are the four workbook tabs (MASTERSHEET, OCT-, NOV- and DEC-MASTERSHEET), with
  October taken from OCT-MASTERSHEET only.
- The page serves from `tools/serve.py` at `http://127.0.0.1:9128/`, the address registered for
  logging in.
- A Content-Security-Policy: the page talks only to itself and the two Lark proxies.

### Removed

- The Sheet button and the Google Sheet settings (`CSV_URL`, `FOLLOWERS_CSV_URL`, `SHEET_URL`).

## 1.x

The read-only calendar over the Google Sheet tracker (Calendar, Day view, Stats), later an
archive reading CSV snapshots from `data/`.
