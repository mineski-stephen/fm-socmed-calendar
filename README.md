# FUNalo MAX — Social Media Calendar

A static page that reads **and edits** the
[Solaire Social Media Dashboard](https://mineskiglobal.sg.larksuite.com/wiki/CzJ2w168Dip8yKkaev1lKEiYgac)
Base in Lark. Everyone logs in with their own Lark account first; everything on the page is read
from the Base as that person, and every change is written back to it the same way. Five views:

- **Calendar**: a month grid showing, for each day, a chip per platform with a post count,
  grouped by brand.
- **Day view**: a horizontal rail of day columns you drag through, where each post can be
  drawn as a mock-up of the platform it is going out on.
- **Table**: every post as a plain row, grouped, sorted, searched and filtered. A row opens the
  post's record card, where every field can be changed.
- **Stats**: KPI cards and charts covering brand, platform, format, status, pacing and how
  much of the calendar is still unfilled, plus the weekly follower counts.
- **Boosting & GP**: the project's gross profit week by week (to date and as forecast), the
  boosting campaigns and their spend, the Meta ad review and the paid-ads margin.

No Google Sheet is involved any more. The one thing still loaded from Google is the **post
images**, from Drive (see [The real creative](#the-real-creative)).

Version: see `APP.version` in `js/config.js` (also shown beside the title) and
[CHANGELOG.md](CHANGELOG.md).

---

## Quick start

The page **must be served over HTTP, at `http://127.0.0.1:9128/`**. That address is registered
on the Lark app as a Redirect URL, which is where Lark sends people back to after they log in;
another port or `localhost` can show the page but can't finish a login.

From the project folder:

```bash
python tools/serve.py        # or: npm run serve
```

Then open <http://127.0.0.1:9128/> and press **Log in with Lark**.

`tools/serve.py` turns caching off, so a reload always picks up edited files, and refuses to
start if the port is taken (an old server still running) rather than sharing it.

Offline tests (no browser, no network, no Lark):

```bash
npm test                     # node tests/run-all.mjs
```

### Hosting it

The site is plain HTML, CSS and JavaScript with no build step and no dependencies, so it can be
dropped onto any static host as-is. For logging in to work at a new address, three things must
know about it:

| Where | What to add |
|---|---|
| The Lark app (`cli_aab0716138b8ded3`) | the address as a **Redirect URL** |
| The Lark proxy | the address's origin in its `ALLOWED_ORIGINS` |
| `index.html` | nothing, unless the proxies change: `connect-src` lists the two proxies |

The page checks the first two before anyone presses the button, and says which is missing.

### Why it cannot run from disk

Browsers refuse to load ES modules over `file://`, so the scripts would not start, and Lark
can't send anyone back to a page that has no web address. The page detects this and shows an
explanation with the fix rather than a blank screen.

---

## Logging in

**Log in with Lark** sends you to Lark's own login page and back. Under the hood it's OAuth 2.0
with PKCE: the page never sees or holds the Lark app's secret (the shared Lark proxy adds it to
the one call that needs it), and the one-time verifier means an intercepted login code is
useless to anyone else.

- **A login lasts about 2 hours.** The pill at the right of the app bar shows your photo and
  the time left, and turns amber in the last 10 minutes. At 5 minutes a notice offers **Log in
  again**.
- **One login covers every Mineski tool in this browser** (`js/session.js`), and closing the
  tab doesn't log you out.
- **Log out** (in the pill's menu) ends the login in every Mineski tool in this browser. It is
  local only, since Lark has no way to cancel a token: you stay logged in to Lark itself.
- **When a login ends** (it expired, you logged out here or in another tab, or Lark refused
  it), the card closes, everything read from the Base is dropped from memory and the screen,
  and the login screen says why. An edit you hadn't saved is kept in this browser and comes
  back after the next login (not after Log out).
- **A save is never started with less than a minute left** on the login: the card says the
  login is about to end and offers to log in again first, so a write is never cut off halfway.

---

## The data: the Base in Lark

**Source: the Solaire Social Media Dashboard Base** (`BASE` and `TABLES` in `js/config.js`).
Each table is found by its id; the page checks every table's columns each time it reads it.

| Table | One row is | Read by |
|---|---|---|
| Posts | one posting | Calendar, Day view, Table, Stats, the record card |
| Followers | one account's follower counts on one date | Stats |
| Boost Campaigns | one boosting campaign | Boosting & GP |
| Boost Daily Spend | one campaign on one day | Boosting & GP |
| Boosted Ads | one ad in the Meta Ads tracker | Boosting & GP |
| Paid Ad Lines | one ad bought through Adspark: its cost and what was billed | Boosting & GP |
| GP Ledger | one billing, cost or deduction, Actual or Forecast | Boosting & GP, Mancom |
| Contract Lines | one line of the COC cost estimate: Qty, Freq, Rate, ASF %, Discount %, From and To | Mancom |
| Account Health | one flag, restriction or suspension of a page, with its date | Mancom |

The Posts and Followers tables are read when the page opens and again every minute while
**Auto** is ticked (and on **Refresh** or `R`). The seven finance tables are read the first
time the Boosting & GP or Mancom tab is opened, and refreshed with the rest from then on.

### Where it came from

The Base was filled once from the team's workbooks (with `tools/lark-setup/`, see
[Setting up the Base](#setting-up-the-base)):

| Table | From |
|---|---|
| Posts | `[Dashboard] Solaire SMM & CM.xlsx`: MASTERSHEET, OCT-MASTERSHEET, NOV-MASTERSHEET and DEC-MASTERSHEET |
| Followers | the weekly follower counts in the same workbook |
| Finance tables | `[EXT] Solaire Online _ FunaloMax - Mineski - Data Tracker.xlsx` and `2026-2027 SOLAIRE Monitoring Sheet.xlsx` |

**October follows OCT-MASTERSHEET.** The agency changed in mid-October and both sheets list
October posts; OCT-MASTERSHEET is the baseline for the whole month, so MASTERSHEET's October
rows were left out, including the ones OCT-MASTERSHEET doesn't have. Every imported post keeps
its **Source** (which sheet) and **Source Row**, shown under *Where it's from* on its record
card. Posts added on the page have neither.

From now on the Base is the source of truth: edit it on this page or in Lark directly, and the
workbooks are only history.

### The Posts table

| Column | Type | Notes |
|---|---|---|
| Title | Text (primary) | What the post is, in a few words |
| Posting Date | Date | **Required.** A calendar day in Manila time (UTC+8) |
| Posting Time | Text | `5:00 PM`. Blank means no time is set: the page says `No time`, never midnight |
| Brand | Single select | **Required.** FUNaloMAX, FUNaloMAX Studios, Solaire Online |
| Status | Single select | See [Statuses](#statuses) |
| Platform | Multiple select | Facebook, Instagram, TikTok, YouTube, X, LinkedIn |
| Type of Post | Multiple select | The format, plus KOL/UGC Shares where it is one |
| Approval Deadline | Date | |
| Owner | Text | Shown as the author of an internal note |
| Approval Deck | Checkbox | In the client approval deck |
| Description | Text | |
| Caption | Text | Multi-line, emoji, hashtags and links all supported |
| Post Link | Text | The live post; one link per line for a crosspost |
| Drive Link | Text | The asset folder or file in Drive |
| Drive Files | Text | Drive links to the creative itself; the calendar draws these |
| Files | Text | File names, as the team writes them |
| Notes | Text | Rendered as an internal note on the post |
| Source, Source Row | Single select, Number | Which workbook row it was imported from |

Columns are found **by name**. A column that is missing, or has become another type, is
reported once per load ("The Posts table needs a look in Lark") and editing that field is
switched off until it's fixed; the rest of the page carries on. Select options are read from
Lark itself, so an option added in Lark shows up in the card on the next read.

A row with **no Posting Date is not drawn**: it can't be placed on a calendar.

### How blanks are treated

Rows missing a Platform or a Type of Post are **never hidden**. They appear everywhere with an
`Unspecified` label, a dashed chip outline and a small `!` marker, and they are filterable like
any other value — so a gap in the Posts table is visible to the team instead of quietly vanishing.

Where the Type of Post is blank, the page will additionally guess the *format* from the asset
filename (`.gif` implies an animated post, `.mp4` a video, `.jpg`/`.png` a static image) purely
to pick a sensible placeholder. The chip still reads `Unspecified`, with a "looks like ..."
hint, so the guess never masks the missing value.

### What counts as one post

**One row in the Posts table is one post**, however many platforms it goes out on. A row with
`Facebook, Instagram` in its Platform cell is one piece of creative and one deliverable
against the monthly plan, so it counts once — in the app bar, `showing N of M`, the count on a
day strip, a calendar cell, the filter-menu counts, both notifications, and every total on the
Stats tab.

Two things deliberately do *not* follow that, because they are about platforms rather than
posts:

- **The day view still draws a crosspost once per platform**, since what it looks like on
  Facebook and on Instagram are two different mocks. A strip can therefore show more cards than
  its header counts; each extra one carries a `crosspost` marker.
- **Per-platform breakdowns** — the platform chips on a strip or a calendar cell, the Platform
  filter menu, the Platform mix chart — put a crosspost under each
  platform it is on. Those legitimately sum to more than the number of posts.

This has changed once already (for a while a crosspost counted once per platform), so every
count goes through `countPosts` in `js/selectors.js` rather than `.length` at the call site. If
the rule changes again, it changes there.

### Follower counts

The **Followers** table holds the weekly follower counts, and the Stats tab reads it alongside
the Posts table: one row per account per reading, with `Account`, `Date` and a count per
platform (`Facebook` … `LinkedIn`), blank where there is no account.

**Blank cells are not zeros.** A row only counts as a reading when it actually carries a
number, and an empty platform cell is *absent* rather than `0`: "not measured" and "nobody is following" are different facts, and treating
them as the same would draw a collapse that never happened.

**Accounts are not brands.** The Posts table plans work per brand; the Followers table counts
followers per account, and `FUNalo MAX (Backup)` is a second Facebook page belonging to the FUNalo MAX
brand. Where a brand owns several accounts, its figure **on each platform is the higher of
them** — the parenthetical is a backup, so the live page is whichever one is actually carrying
the audience, and summing them would double-count the same brand's reach on the same channel.
So FUNalo MAX's Facebook figure comes from the backup page (7,800 against the main page's
5,400) while its Instagram, X, TikTok and YouTube figures come from the main one. A trailing
parenthetical is stripped before the brand lookup rather than the name being special-cased, so
the next backup or regional account resolves on its own.

**One small chart per platform**, each scaled to its own numbers. A single combined chart
could not be read: Facebook has two hundred times X's following, so a shared axis pinned every
small channel to the floor, and a dozen lines in one frame needed three lanes of labels to say
which was which. Split apart, X's chart tops out at 300 and an account with fourteen followers
is finally visible.

Within a chart the platform is a given, so what varies is the **account**: each gets its own
colour, and every line is drawn the same way — solid, with round markers. Earlier versions
varied marker shape and dash pattern as well, because colour was spoken for by the platform
and several lines had to share it; once every line can have a colour of its own, a second
channel saying the same thing is only noise.

Those colours come from `--acc-0` … `--acc-5` in `css/tokens.css`, handed out by an account's
position in the Followers table rather than taken from its brand — a brand can own a page *and* its
backup, and the two land on the same chart, so brand colour would draw them as one. An
account keeps its colour across every chart, so FUNalo MAX is the same blue on Facebook as on
TikTok.

Unlike the brand and platform hues these are **not** identity colours — nobody owns them, they
only have to be distinguishable — so they flip with the theme, and that is what keeps them
legible. Each carries a value label at 11px bold as well as its line, which is small text by
WCAG's reckoning, so every one is the most vivid of its hue that clears **4.6:1** against that
theme's surface: 4.63–8.16:1 on the light card, 4.65–10.35:1 on the dark one. Keep that floor
if you retune them; the whole Stats tab is built on it.

**Each chart's account key is also its filter**, and each chart keeps its own. One control per
chart, so narrowing it and reading its legend are the same gesture; and hiding a brand's
backup page where it competes with the main one on Facebook does not hide that brand from
Instagram, where there is only one account. `All` clears one chart's filter.

A row's figure is that account's own, so a switched-off row still says what turning it back on
would get. The figure in the head is the showing accounts summed, so it describes the chart as
drawn. The roster comes from every week rather than the latest one: an account measured in
March and missed in April still belongs to that platform, and dropping it from the filter
would be a switch you could turn off but not back on.

**Every dot carries its value, captioned with the account** it belongs to, in that account's
colour. Where several
labels want the same height, they are dealt into lanes side by side and only nudged vertically
within a lane — dealt round-robin down the sorted column, so each lane holds every nth label
and most sit at exactly their own dot's height. The dot never moves; where a label had to, a
faint **leader line** in the series colour elbows out at the dot's height and turns to meet
it. Lane width is computed from the captions themselves, about 5.2px per character at the
caption's size, checked against what the browser renders.

Changes are compared week by week rather than by pairing up the last two points of each line:
an account added halfway through has fewer readings than its neighbours, and pairing by
position would difference two different weeks.

Each **Brand distribution tile** at the top of the tab carries that brand's follower change
since the previous weekly reading, with an arrow for the direction (`▲ 310`); on the first
reading it shows the standing instead (`9,029 followers`). It is always the brand's **whole**
standing, across every platform, whatever these charts are filtered to — its tooltip says so,
along with the percentage and the date it is measured from.

**Growth needs two readings.** With only one week filled in there is no change to report, so
the chart is a row of labelled dots, each account is marked `first reading`, and the brand
grid shows the current standing labelled `followers` rather than an unlabelled number that
would read as a week's gain. Fill in a second week and the lines, the arrows and the
percentages all appear.

A skipped week is not a drop: the comparison is between the last two weeks that **have** a
reading, so a missed collection shifts the baseline instead of reporting everybody falling to
zero.

**The Followers table never gates the page.** It is a separate read, made alongside the
Posts table rather than after it, and a failure yields no readings rather than an error — a
page that refused to show a month of planned posts because a second table was unreadable would
be trading the important thing for the incidental one.

---

## Brands, platforms, formats and statuses

All four are defined as lookup tables at the top of `js/config.js`. Values from Lark are normalised
(lowercased, punctuation stripped) and matched against an alias list, so `Tiktok`, `TikTok` and
`tiktok` all land on the same entry. **Anything unrecognised still renders** — it simply falls
back to a neutral label rather than being dropped.

### Brands

| Lark value | Display name | Handle | Avatar |
|---|---|---|---|
| `FUNaloMAX` | FUNalo MAX | `@FUNaloMAX` | `img/profile_funalomax.png` |
| `FUNaloMAX Studios` | FUNalo MAX Studios | `@funalomaxstudio` | `img/profile_funalomax_studios.jpg` |
| `Solaire Online` | Solaire Online | `@SolaireOnline` | `img/profile_solaire_online.jpg` |

FUNalo MAX Studios is wired up in advance, so it appears with the right avatar and handle the
first time a post uses it.

**To add a brand:** add it as an option of the Brand column in Lark (so the record card offers
it), add an entry to `BRAND_META` (label, handle, avatar path, colour) and, if Lark spells it
differently, an entry in `BRAND_ALIASES`. Drop the avatar into `img/`. Nothing else needs to
change — the filter bar, calendar chips, mock headers and stats all read
from that one table.

### Platforms

| Lark value | Rendering in Layout mode | Logo |
|---|---|---|
| `Facebook` | Facebook mock | `img/fb.png` |
| `Instagram` | Instagram mock | `img/ig.png` |
| `X` (or `Twitter`) | X mock | `img/x.png` |
| `Tiktok` | TikTok mock — a phone screen | `img/tiktok.png` |
| `YouTube` | YouTube Shorts mock — a phone screen | `img/yt.png` |
| `LinkedIn` | LinkedIn mock | `img/linkedin.png` |
| *(blank)* | simple card | — |

Whether a platform gets a mock is controlled by one field, `mock`, in `PLATFORM_META`: it
names a renderer in `js/mocks.js`, and `null` means the platform has no mock and falls back to
a simple card. That one lookup is the only place the decision is made — there is no
special-casing anywhere else in the code.

**To add a platform:** add an entry to `PLATFORM_META` with a label, a logo path, a colour and
`mock: null`, plus aliases if needed, and add its key to `PLATFORM_ORDER`. It will immediately
appear in the filters, the calendar chips and the stats. To give it a mock later, write the
module and register it in `js/mocks.js`.

### Types of post

| Lark value | Placeholder |
|---|---|
| `Static Post` | one image block, sized to the platform (1:1 on Facebook, 4:5 on Instagram) |
| `Reels/Shorts` | full-width block with a play badge, a drifting sheen and a scrub bar |
| `Dynamic/Moving` | animated gradient with a `GIF` badge |
| `Album/Carousels` | four blocks, a 2x2 collage on Facebook and a swipeable carousel on Instagram |
| `KOL/UGC Shares` | a quoted creator card, so it reads as someone else's post being amplified |
| `Story` | 9:16 block with story progress segments; a play badge only when the asset is a clip |
| `Text Only` | no media |
| `Link Share` | wide link-preview block |

Video formats fill the card width rather than sitting in a narrow 9:16 column with dead space
beside them. The play badge and the motion are what say "this one moves".

A **Story is the exception**: it is a still photo about as often as it is a clip, so it earns
the play badge and the sheen only when the `Files` cell names a video (`.mp4`, `.mov`,
`.webm`, `.avi`). That field is the only place a post ever states a file type - the Drive
listing is bare URLs, and a Drive thumbnail looks identical whether it was made from a photo
or from a video - so this is positive evidence or nothing, and a Story with no filename is
drawn as a still. Write the filename into `Files` and the badge comes back.

### Statuses

Seven, ordered the way work actually moves through the pipeline. That order is what the filter
bar and the Stats donut use.

| Status | Meaning |
|---|---|
| `Needs Action` | nobody has picked it up yet |
| `For Revision` | came back with changes to make |
| `For Client Approval` | with the client, waiting |
| `Approved` | signed off, not yet queued |
| `Scheduled` | queued to publish |
| `Posted` | live |
| `Rescheduled` | moved to another date |

`Approved`, `Scheduled` and `Posted` count together as the **Locked in** KPI: everything that
no longer needs anyone to do anything.

---

## Using the page

### Header

| Control | What it does |
|---|---|
| **Month** | The month every tab shows. The arrows step a month; a click on the month opens a list of every month with posts or in the contract; **Today** goes to this month (and today, in the Day view) |
| **New post** | Opens an empty record card. The post is added to the Posts table when you press **Add post** |
| **Refresh** | Reads Lark again without reloading the page. Shortcut: `R`. A red dot on the button shows while a read is in flight |
| **Auto** | Ticked by default; reads Lark again every minute. Untick to hold the data still. The choice is remembered |
| **Settings** (the gear) | A small panel: **Open in Lark** opens the Base in Lark in a new tab, for anything easier done there; **Posts** switches between Simple and Layout (see below); **Theme** is light, match-system or dark. A click outside it or `Esc` closes it |
| **The pill** | Your photo and the time left on your login; its menu has **Log in again** and **Log out** |

The line under the title shows the post count and how long ago the data was read. The
version beside the title is `APP.version` in `js/config.js`.

### Keeping up to date

With **Auto** ticked - it is on by default - the page reads Lark every minute. Two details make
that safe to leave running on a wall display:

- Each poll compares a fingerprint of what Lark sent against the last one. When nothing in the
  Base has changed, the page touches no DOM at all; it only bumps the "synced" clock. It never
  redraws itself under someone who is reading.
- Polling pauses while the tab is in the background and catches up the moment you return.

Untick **Auto** and the page holds whatever it last loaded until you ask for more. Ticking it
again reads straight away if the data has gone stale.

A **red dot** on the Refresh button shows whenever a read is actually in flight, the silent
minute poll included, so there is always a visible sign that the page is talking to Lark.

The **Refresh** button (or `R`) does the same thing on demand and tells you what it found.

Everything you were looking at survives a refresh - active filters, collapsed posts, the
month, the selected day and the rail's scroll position. If a refresh fails, the data on screen
stays put; a manual one says so, an automatic one stays quiet, because the next attempt is a
minute away. A save on this page puts Lark's copy of the post on screen at once, then reads
the rest again quietly.

### Notifications

Two notices share the bottom-right corner, stacked with past due above coming up, because a
missed deadline outranks an approaching one. Both stay put while open and bounce every few
seconds to keep catching the eye; hovering stops the movement so neither is moving as you
reach for it. Passing toasts queue above them rather than landing on top.

**Dismissing either is "not now", not "never".** A notice comes back when:

- its count goes **up** - acknowledging today's backlog does not also silence tomorrow's;
- a refresh brings **changed** data, because whatever was dismissed was dismissed about a
  different set of postings; or
- **ten minutes** go by. Work that is still past due ten minutes later is still past due, and
  a box that stayed shut for the rest of the session would quietly turn a real backlog into
  nobody's problem. The window is `ALERT_SNOOZE_MS` in `js/config.js`.

A refresh that finds the Base **unchanged** deliberately does not re-raise anything. Nothing
about the situation changed, and with a poll every minute a notice that returned each time
would just train people to close it without reading it.

#### Coming up

A posting due **today or tomorrow** that is not yet marked `Posted` is *coming up*. The notice names how many there are, which brands, and when the soonest one is
due; **Review them** clears the other filters and opens the day the soonest one sits on.

The window is keyed on the **date**, not on the exact timestamp. Many posts have no Posting
Time, so a timestamp window would count them as already in the past one minute after midnight
and never warn anybody about them. The day is the unit the team
plans in, so the day is the unit the warning uses. Change `UPCOMING_WINDOW_DAYS` in
`js/config.js` to look further ahead.

Anything already past its date belongs to the past-due notice instead, so the two never
describe the same posting.

#### Past due

A posting whose date has gone by while it is still not marked `Posted` is **past due**, and
the page goes out of its way to make that hard to miss:

| Where | What you see |
|---|---|
| A notification, bottom right | `5 posts past due`, the brands involved, how old the oldest is, and a **Review them** button |
| The filter bar | A red **Past due** lens; click it to narrow to just those |
| Calendar | The day is tinted red with a red edge, and its count gains a `!` |
| Day view | The strip is outlined red and its header reads `1 past due` |
| The day ruler | That day's number and dot turn red, so the backlog is findable by scrubbing |
| Each post | A red `Past due` badge, right beside the status pill it contradicts |
| Stats | A **Past due** KPI |

**Review them** does more than apply a filter: it clears the other filters, switches to the
day view and opens the month containing the *oldest* one, so the button lands somewhere
useful rather than filtering whatever month happened to be on screen.

Two decisions worth knowing:

- **Today is never past due.** The day is not over yet; the cutoff is strictly *before* today.
- **`Rescheduled` counts as past due.** The row still carries the date that went by, and
  something was meant to go out on it - the note usually says where it moved to. If you would
  rather treat a rescheduled row as handled, exclude it in `isOverdue` in `js/selectors.js`.

### Filters

Four dropdowns - Brand, Platform, Status, Type - built from the values actually present in the
data, each showing its own counts. They are multi-select, and the menu stays open while you
pick so choosing three platforms does not mean opening it three times. The button reports what
is selected, so the bar still reads at a glance when everything is closed.

They were a wall of chips before. With four facets and a dozen values each that pushed the
calendar most of a screen down; as dropdowns the whole bar is one row.

Filters apply to **all three views at once**, including the Stats numbers. Click outside or
press `Escape` to close a menu. On narrow screens the whole bar collapses behind a **Filters**
button with a badge showing how many are active.

### Simple view vs Layout view

- **Simple** lists each day's posts as compact rows grouped by brand: platform, status, format,
  caption, asset links and any note. Best for scanning and for checking what still needs work.
- **Layout** draws each post as a mock-up of the platform it is going out on, so you can see
  roughly how it will read once it ships. All six platforms have one; a row with no platform
  set stays a simple card.

### While it loads, and when nothing matches

The **loading screen** fans the three brand marks out from a single point in the middle, then
settles them into a slow bob. They are written straight into `index.html` rather than built
from `BRAND_META`, because the loader has to be on screen before a single module has parsed —
covering that gap is the whole point of it. It holds for a minimum of `LOADER_MIN_MS`; a
spinner that appears and vanishes inside two frames reads as a glitch, not as loading.

When the filters exclude everything — or a month is simply empty — the notice is **one row**,
not a panel. A blank month is not an error and there is nothing to read about it; the old
block ran to about 175px of mostly empty space, and in the day view that came straight off the
strips, which are sized from wherever the rail ends up sitting. The button now says what the
sentence used to.

### Deep links

The address bar tracks the current view, month, selected day and filters, so a particular day
or a filtered slice can be pasted to a colleague:

```
index.html#v=day&m=2026-09&d=2026-09-18&b=funalomax&p=instagram
```

---

## Editing posts

Every post can be changed from the page, straight into the Posts table, through its **record
card**. It opens from:

- a row in the [Table](#table) view (click it, or `Enter` when it has focus);
- the **pencil** in every post's header in the Day view, and **Edit** under a post in the
  spotlight;
- **New post** in the app bar or the Table view's header, the **+** on a day strip, or the **+**
  that appears when you point at a day in the Calendar (those last two start on that day).

### The record card

One row of the Posts table laid out as a filled-in document: its name, brand, status and date
at the top with **Open in Lark ↗** (which opens that very row in Lark), then every field in
five groups (*Post*, *Schedule*, *Content*, *Links and files*, *Notes*), each with an editor
that fits it: chips for Platform and Type of Post, menus for Brand and Status, date and time
pickers, and text boxes. Addresses in the link fields are listed under them as links. *Where
it's from* shows the workbook row an imported post came from and its Lark record ID (click to
copy).

A field you change is marked **changed**, with what Lark has under it (`Was: …`), and the Save
button counts the changes. `Ctrl`+`Enter` saves. `Esc`, **Cancel** or a click outside the card
closes it, after asking first if anything is unsaved.

### What a save does

1. **Reads the row again** and checks that the fields you changed still hold what the card
   opened with. If someone changed one of them in the meantime, nothing is written: the card
   lists what moved and offers **Reload it** (Lark's version where it moved, your other changes
   kept) or **Save anyway**.
2. **Writes only the fields you changed.** Nothing else in the row is touched.
3. **Reads the row back** and compares it with what was sent. The notice says
   `Saved “…”` / `All N changed fields were checked in Lark`, or names any field where Lark
   holds something else, with a link to the row.

If the answer from Lark is unclear (a dropped connection, a timeout), the page **looks before
saying anything**: it reads the row and tells you whether your change is there. It never
retries a save on its own.

- **Nothing blank is ever written.** An empty field is left out; a field is cleared in Lark
  only when you empty one that had a value.
- **Select values must be options in Lark.** The card offers Lark's own options and never
  adds new ones. A value that isn't an option (say, a status typed in Lark's grid) is kept as
  it is unless you pick another; to offer a new one, add the option in Lark first.
- **New posts** need a Posting Date and a Brand. Each new post carries a token, so pressing
  **Add post** again after an unclear answer can't add it twice.
- **Delete post** asks twice, then removes the row from the Posts table for everyone. It can't
  be undone from this page. If your Lark account isn't allowed to delete rows, the card says so
  and nothing is deleted.
- **Unsaved work survives a re-login.** An edit in progress is kept for the tab
  (sessionStorage) and a new post's draft for two days (localStorage); both come back once the
  posts have loaded again. Log out drops them.

The page can't rename a table or a column, or add a select option: the Lark proxy passes only
reads and `POST`, and those changes need other methods. Do them in Lark itself.

## The views in detail

### Calendar

A month grid running Sunday to Saturday, with the date in the corner of each cell and today
circled. The page opens on the first month that actually contains posts rather than the real
current month, which would often be empty.

Each cell groups its posts **by brand** — a coloured bar and the brand name — and within each
brand shows **one chip per platform with a count**, so `f 2` under FUNalo MAX means two
Facebook posts that day for that brand. Clicking a day switches to the Day view scrolled to it.

On narrow screens the brand names are dropped and only the coloured bars remain; the legend
under the grid maps colours to brands.

**Busy days do not stretch the month.** The chip area of a cell is capped, and anything that
does not fit is summarised as **+N more**. Left uncapped, one heavy day stretches its cell
*and every other cell in that week* - a day with three brands across six platforms took the
grid from 822px to 979px on its own, and a month with a few of those stops being scannable.
Nothing is hidden for good: the count in the corner is always the true total, and clicking
the day opens all of it. The cap is a CSS variable (`--cell-chips-max`) if you want a
different balance, and it is already lower on phones, where a cell is only about 55px wide.

### Day view

A horizontal rail with **one column per day of the month, including empty days** — so a gap in
the schedule is as visible as a busy stretch. Each column fills the height of the window and
scrolls its own posts vertically, at full size; posts are never squeezed to fit.

Ways to move through the days:

| Input | Result |
|---|---|
| **The day ruler above the rail** | Click a date to go to it, or drag across to scrub through the month |
| **Any other day column** | Click anywhere on it to bring it to the middle |
| Drag a strip sideways | Free scroll, with a flick landing on a day |
| Left / Right arrow | One day |
| PageUp / PageDown | One week |
| Home / End | First / last day of the month |
| The arrow buttons | One day |

**The selected day sits in the middle of the rail**, not at the left edge, so you always see
the days either side of whatever you are looking at. The rail carries half a screen of padding
at each end, which is what lets the 1st and the 30th reach the middle too rather than clamping
against the edges.

**Strip width is derived from the window, not fixed.** The day view takes the full window
width, and the rail divides it into a whole number of columns, so every strip on screen is a
*whole* strip. A fixed width leaves the leftover pixels as a sliced-off sliver at each edge -
the centred day fits, and its neighbours get cut by however many pixels do not divide evenly.

The count is forced **odd**, because the active day is centred: with an even count, centring
one column necessarily splits the two at the ends in half, which is the very thing this
avoids. On a 1600px window that works out to three columns of about 520px each, and the two
either side of the middle end exactly at the rail's edges.

Columns stay between 360px and 680px wide. The lower bound is where a mock stops being
readable; the upper is where the posts just get airier rather than clearer. Below about
1150px only one column fits, and it keeps a gutter either side.

Resizing the window re-fits the columns and re-centres the selected day - every strip moved,
so the offset that had it in the middle a moment ago would leave it half off the edge.

Neighbouring strips are **darkened** so the day you are on reads as the subject and the ones
beside it as context. That is a wash painted over them, not reduced opacity: fading a card only
moves it towards whatever is behind it, which on the light theme makes the inactive strips
*lighter* and the active one the heaviest thing on screen — the opposite of what is wanted. The
wash is lighter on the light theme, because the same strength over white goes grey very fast.
It is click-through, so a dimmed neighbour is still perfectly usable.

### The day ruler

A slot per day of the month, with a box that tracks whichever day the rail is centred on:

- **A dot** under a number means that day has posts — so the ruler doubles as a map of where
  the work sits, and empty stretches are obvious at a glance.
- **Weekends** are tinted, and today's date is underlined.
- **Click** a date to glide to it; **drag** across the ruler to scrub through the month. A
  press that has not moved still counts as a click, so a click never turns into an accidental
  scrub.
- **Clicking several dates quickly** re-targets rather than queueing: you land on the last one
  you clicked, and the rail glides faster while you are still clicking rather than playing the
  full easing curve for every date you passed through.
- Every date is a real button, so Tab reaches them and Enter lands on that day.

It replaces a proportional scrollbar because at this scale the days themselves are the useful
landmarks: you scrub to "the 18th", not to "62% of the way along".

**The mouse wheel does not move the rail.** It does only what the browser does with it: scroll
the posts in the day you are on, or the page. Scrolling down a long day and moving between
days were fighting each other, so crossing the month is the ruler's job. A genuine horizontal
trackpad gesture still scrolls the rail, because the rail is a real `overflow-x` scroller.

**A day you are not on takes no input except "bring me here."** Its contents are marked
`inert`, so nothing inside answers a click, a hover, a drag-select or the Tab key: you cannot
copy a caption, open a link, collapse a post or filter by platform on a column that is only
half on screen. A click anywhere on it moves the rail to that day instead — one target from
edge to edge.

The strip element itself stays live, which is what receives that click. The `inert` goes on its
header and body rather than on the strip, so the strip keeps its `role="option"` and
`aria-selected`: marking the whole thing inert would leave the rail's listbox reporting a single
day to a screen reader.

**Only the day you are on scrolls its own posts.** The wheel acts on whatever is under the
cursor, and the strips either side are half under it — so scrolling a busy day used to drag a
neighbour along too, or scroll the wrong day entirely when the pointer drifted.

A wheel over a neighbour is **not swallowed**, though: with nothing to scroll there the browser
hands it to the page, the way the gesture behaves anywhere else on screen. Note the day view is
sized to fit the window on purpose, so the page itself has only a few dozen pixels of travel —
the wheel is no longer dead, but there is not much for it to move either.

### Reading one platform at a time

The per-platform chips in a day's header are buttons, on the day you are on. **Clicking one
narrows that strip to that platform** - a day carrying a Facebook post, an Instagram crosspost and two TikToks can
be read one channel at a time. Click the same chip again, or the **show all** link, to clear
it.

It filters the *cards*, not the rows, so a crosspost shows just the one platform you are
looking at rather than disappearing or dragging its other platform along with it.

The selection is deliberately **local and temporary**: it belongs to the day you are reading,
and it clears the moment the rail settles on a different day. Carrying it along would quietly
hide posts on days nobody ever filtered. Use the filter bar for anything that should apply
across the month.

A day with only one platform on it leaves its chip as a plain label - there is nothing to
narrow to.

### Collapsing a post

**Clicking a post's header collapses it** - the mock or card body folds away and the chevron
turns, leaving the header and any internal note visible. It is the quick way to flatten a busy
day of tall mocks into a scannable list without losing the one thing you probably still want
to read. Click again to reopen. Collapsed posts stay collapsed across filtering and refreshes.

The note deliberately sits outside the collapsible body; collapsing hides the creative, not
the instruction attached to it.

### Examining a post up close

Both of these black out the page and show the post at full size, whatever the Simple/Layout
toggle is set to - a mock is the point when you are inspecting one.

- The **expand button on a post header** opens that post on its own.
- The **expand button on a day's header** opens every post for that day as a carousel, so you
  can step through the day's output without closing and reopening.

**The whole post always fits the window.** Nothing scrolls in this view: if a post is taller
than the space it has, the entire thing is scaled down until it fits. An overlay opened to
examine a post that then makes you scroll to see the bottom of it is not doing its job.

The scale is measured per post, not guessed once. A Facebook static post, a 9:16 reel and a
simple card for a platform with no mock are wildly different heights, and one hardcoded factor
would either crop the tall ones or shrink the short ones for nothing. Anything that already
fits is left alone rather than being blown up into a blurry poster.

**It is laid out exactly like the day rail**, for the same reasons. Every post sits side by
side in one track, the ones either side stay on screen rather than being clipped away, and the
track slides. You can see what is coming, and moving reads as one continuous strip rather than
as a page swap. They are all built when the overlay opens, so the next post is already drawn
before you ask for it.

The posts either side are **darkened** with the same wash the day strips use, so the one you
are reading is the bright one. The wash sits on the card itself, not on its column — a column
is full height, so scrimming that painted a dark band from the top of a neighbour all the way
down the page, past the bottom of the post it was meant to be dimming.

| Input | Result |
|---|---|
| **Scrolling** | One post. There is nothing to scroll inside a post, so the wheel has one job here |
| **Clicking a post beside it** | Brings that one over |
| The **arrows at the edges** | One post |
| Left / Right arrow | One post |
| `Escape`, the ×, or clicking any empty space | Close |

A click is measured against the **cards**, not against the full-height columns they sit in.
Clicking a card always moves to it and never dismisses — so walking along the carousel by
clicking the same spot cannot close the overlay by accident — and everything that is not a
card is backdrop.

Moving on has to be **earned** - 120px of wheel travel, then a short cooldown. Acting on the
first event would turn one trackpad flick into five posts, because momentum keeps delivering
events long after the fingers have left.

In a carousel the posts are **top-aligned**, so stepping between a tall one and a short one
does not jump the header up and down the screen. A single post has nothing to stay in step
with, so it is simply centred.

The carousel shows exactly what the strip behind it shows — the global filters, **and** that
strip's own platform lens if one is set. Opening a day narrowed to Instagram and getting the
Facebook posts back would make the overlay disagree with the thing it was opened from.

Only the post on screen is reachable by Tab or a screen reader, which is also why a click is
resolved from where the pointer landed rather than from what it hit: the posts either side are
inert, so the event never reaches them. Focus returns to whatever opened the overlay.

A post's own controls work here too: **See more** on a long caption expands it in place, and
clicking the caption copies it — the confirmation is drawn above the overlay, not under it.

**Expanding a caption here does not expand the copy of it in the strip behind.** The same post
can be on screen twice at once, and they are two separate things to read. Captions therefore
remember their expanded state per context as well as per post, and a click in the overlay
redraws only the overlay: before this, one click toggled both copies and rebuilt the whole day
view behind the spotlight, which is why the strip underneath visibly shifted every time.

The header is informational in this view rather than a collapse toggle - there is nothing to
collapse into an overlay whose only job is to show the post - and a post that is collapsed
back in the strip still opens in full here.

Day columns are built as you approach them rather than all at once, so switching to Layout
mode over thirty days stays instant.

### Table

Every post as one row: date (and weekday), time, the post's title with the start of its
description or caption, brand, platforms, type, status, owner, approval deadline, and links to
the live post and the Drive folder. A post with no title, description or caption yet (most of
OCT-MASTERSHEET) is named by what it is and where, *Reels/Shorts on Instagram*, marked *No title
yet*.

- **Group by** week (the default), month, day, brand, platform, type of post, status or owner,
  or no grouping. Each group's header shows its count and how many of its posts are late, and
  folds away with a click; **Fold all groups** folds or opens them all. Grouped by platform, a
  crosspost is listed under each of its platforms.
- **Sort** by clicking a column header; click again to reverse. Blank owners and deadlines stay
  at the bottom either way.
- **Search** matches the title, description, caption, notes, owner, files, brand, platform,
  type, status and source, every word you type.
- **Show** *The month picked* (in the header) or *Every month*. Picking a month in the header
  while it shows every month switches it back to that month.
- The **filter bar** applies here as everywhere else.
- A late post (its date has passed without it being marked Posted) has its date in red.

Clicking a row, or `Enter` on it, opens its [record card](#the-record-card). Links in a row
open where they point without opening the card. The grouping, sort and range are remembered.

### Stats

Every number respects the active filters, and every number counts **posts, not platforms** -
see [What counts as one post](#what-counts-as-one-post).

**Brand distribution and Monthly deliverables**

The top of the tab is laid out the way the client deck lays out the plan: three brand tiles,
a content-type x brand grid, then one tile per format with its purpose underneath. Every
figure is the Posts table set against the plan, three deep:

| | Meaning |
|---|---|
| The big number | posts scheduled this month, any status |
| `/ 56` beside it | what the monthly plan commits to |
| The bar | green for posted, the accent for scheduled but not yet out, the empty track for the gap still to the plan |

The brand tiles also give each brand's share of the month against its share of the plan
(`53% of the month's creatives · plan 50%`); the format tiles give the pace per week against
the plan's (`~6 / wk · plan ~7`) and the deck's description of what the format is for. In
the grid a line that meets its plan turns green.

These two cards are **month-scoped**, unlike the rest of the tab — the plan is a monthly
commitment, so they cover the month selected in the calendar. Filters still apply; narrowed
to `Posted`, they read as delivered against committed.

Planned brands and formats always appear, even at zero: `0 / 12` Carousels is exactly what
this is for. Anything the Posts table has that the plan does not — a Story, an unassigned brand —
is added after them and marked `not in plan`.

**The plan lives in `PLAN` in `js/config.js`.** Only the brand x format grid is stored; the
brand totals (56 / 28 / 28), format totals (30 / 40 / 15 / 12 / 15) and the grand total
(112) are all derived from it, so they can never disagree. Edit a cell and every total
follows. The format names, descriptions and the non-creative line items at the foot come
from the same place.

Tile colours are the brand and format colours, each darkened just far enough for white text
to clear 4.6:1 — Solaire's gold needed 25%, the rest almost nothing. They are `--tile-*` in
`css/tokens.css`, and the Type of post donut uses the same ones, so a format is one colour
everywhere on the tab. Dynamic / Moving is amber rather than TikTok's pink, which sat right
beside Reels.

The old KPI cards are gone; what they said is still on the tab. The posted share is in the
middle of Status breakdown, the busiest day and date range are on Posts per day, and the
past-due count is in the filter bar and the notices.

**Charts**

- **Posts per brand** and **Platform mix** — where the volume is going.
- **Status breakdown** — how much of the plan is actually shipped.
- **Type of post** — the format mix.
- **Posts per day** - the month as a stacked column chart: the green foot of each bar is what
  actually shipped that day, the rest is what did not. Every date is labelled, so a spike can
  be named rather than counted along the axis. Each bar carries its **total above it** and its
  **shipped count inside the green**, because reading a stacked bar off a gridline is
  guesswork and the split is the whole point of the chart. The colour of that in-bar number
  comes from `--on-posted`, which flips with the theme: `--st-posted` is a dark green on the
  light theme and a light one on dark, so a single fixed colour is unreadable on one of them.
- **Follower growth** — one small chart per channel of the weekly follower count, from the
  workbook's second tab. See [Follower counts](#follower-counts).
- **Content readiness** — the share of posts that have a caption, an asset link and a live
  post link. This is the panel that tells the team what is still outstanding.

Charts are hand-built inline SVG with no charting library, which is also why they re-colour
instantly when the theme changes.

**Type and colour on this tab follow a fixed convention**, set as tokens at the top of
`css/stats.css` rather than picked per component. Six sizes (32 / 24 / 16 / 14 / 12 / 11) and
three colour roles: `--text` for the figure or name itself, `--text-dim` for everything
supporting it, and `--text-faint` for the genuinely absent and nothing else.

That last rule is not stylistic. `--text-faint` measures 3.1:1 against a light surface and
4.0:1 against a dark one — both under the 4.5:1 small text needs — and it had been carrying
card hints, table headers, axis labels and the footnote, which is most of the small text here.
It now marks one thing: a matrix cell with nothing in it. If you add to this tab, use the
tokens; a raw `px` or colour in a rule is the bug.

---

### Boosting & GP

The project's money side, read from the five finance tables (see
[The data](#the-data-the-base-in-lark)).

**Gross profit.** Four figures at the top: *GP to date* at the end of the last full week (after
deductions, with the figure before them), *This week* (to date if the week goes to plan, and
the week on its own), *At the end* (the last week in the forecast: after deductions, before them
and after loan interest), and *Billed to date* against the project total. Below them, GP to
date week by week (before and after deductions, the weeks still ahead dashed because they are
the forecast), billing against cost per week, and the week-by-week table.

How the numbers are worked out (also spelled out at the bottom of the tab):

- Every row of the **GP Ledger** has a Kind (Billing, Cost or Deduction), a Category, Start
  and End dates, an Amount and a Basis (Actual or Forecast). Its amount is **spread evenly
  over the days** from Start to End, then added up per week: Monday to Sunday, numbered the ISO
  way, so Dec 7–13 2026 is W50 and 2026 has a W53.
- **Actual or Forecast** is decided per Kind, per Category, per month (the month its Start
  falls in). A month that has ended counts its Actual rows (the Forecast only when nothing
  actual was recorded); the running month and the months ahead count whichever is larger,
  since a forecast is the floor for a month still in progress and actuals that already passed
  it are the better number. The months where the two differ are listed, with which was used.
- **GP** = billing − cost. **After interest** also takes off loan interest. **Final GP** takes
  off every deduction (loan interest, allowances, value-add spend). *To date* adds up every
  week from the first one, so "at W50 the project is at x% GP" is everything billed and spent
  up to the end of W50.

**Boosting.** Budget against spend, impressions and reach, clicks, link clicks and CTR, cost
per 1,000 impressions and per click; spend per week by brand (a campaign with no daily rows is
spread evenly over its dates); every campaign with its use of budget; the Meta ad review
(status of every ad, and how appeals went); and the paid-ads margin per month (what Adspark
charged against what was billed to the client).

The finance tables are edited in Lark itself: each card has an **Open in Lark** link to its
table. **Refresh** picks up the changes. The weeks of the month picked in the header are
marked in the week-by-week table.

### Mancom

The Mancom deck (the management report) page by page, worked out from the Base for the month
picked in the header. Nothing in it is typed in by hand: it reads the Posts, Contract Lines,
GP Ledger, Boosted Ads and Account Health tables.

- **Account health.** The events logged in the Account Health table (page, platform, what
  happened, when it was resolved), and the Meta ad review record from Boosted Ads by month:
  flagged, pushed through and flagged, rejected, and how the appeals went, with the list of
  those ads underneath.
- **Deliverables for the month** (the deck's December FTM page). The plan for the month, what
  was delivered period by period, % delivered, what is planned but not posted yet, the variance
  for the month and for the contract.
- **Total contract deliverables** (the deck's variances page). Budgeted, actual and variance
  for every month of the contract, totals, variance as of the day the report stands on, and
  the same at contract rates: unit rate, budgeted, consumed and pending amounts.
- **Budget consumption.** The contract budget (cost, ASF, less discount) with and without the
  paid media lines, against what was billed each month, remaining and % used, and by section.
- **Gross profit, month by month**, from the GP Ledger, as on the Boosting & GP tab.

The rules, also spelled out at the bottom of the tab:

- **A deliverable** is a post marked Posted in the Posts table, once (a crosspost too), in the
  line its type belongs to (`MANCOM.buckets` in `js/config.js`): Static Post to Static;
  Reels/Shorts and Dynamic/Moving to Reels / Motion; Album/Carousels to Carousel; a post tagged
  KOL/UGC Shares to KOL / UGC, whatever its format.
- **The plan** is the Qty of each deliverable line in Contract Lines, every month from its From
  to its To. A reallocation is an edit there: end the old line (To) and add the new one (From),
  so the months before keep their plan.
- **Consumed amount** is each delivered post at its line's Rate, for the section its brand is
  charged to (`MANCOM.brandSection`).
- **The budget** is Qty × Freq × Rate for every contract line, plus its ASF, less its discount.
  *Without paid media* leaves out the lines ticked Paid Media.
- **Billed** is the GP Ledger's actual billing (ASF in, discount out), split back into cost,
  ASF and discount at the rates of the section it is billed under (`MANCOM.billingSection`).
- **Periods.** A month the deck splits by date shows the deck's own splits (`MANCOM.periods`:
  December 2026 is Dec 1–9, 10–16, 17–23, 24–31), so the two read the same. Any other month is
  shown in normal weeks, Monday to Sunday, the weeks of the Boosting & GP tab.
- **As of.** The report stands on the last day of the month picked, or today if that is
  sooner. The **As of** box picks an earlier day of the month, to see the report as it stood
  then (the deck is as of the day before Mancom); **Latest** goes back.

## Mock layouts

Reference screenshots used while building these live in `mock_layouts/` for comparison. They
are development references only and are not loaded by the site.

### It says it is a mock-up

A modal that has to be acknowledged, raised the first time the mocks are opened — entering the
day view or the spotlight, however you got there. Both now show real creative in
platform-accurate chrome, which is exactly what makes them easy to mistake for a proof.

It names the three kinds of "not real" separately, because they are not equally provisional:
the engagement figures are **invented outright**, the layouts are **approximations**, and the
creative is **whatever the Drive link holds today**.

Shown **once per page load**, and deliberately not remembered beyond it. A reload is a new
viewing, and anyone about to put this in front of a client has almost certainly just opened it
fresh — persisting the click would mean the person who most needs to see it never does. Within
a session it never reappears. `Escape` and `Enter` both count as acknowledging it; a dialog
that cannot be dismissed from the keyboard is worse than one that can.

It sits above the spotlight, since it can be raised from inside it.

### The real creative

Posts draw the **actual assets** out of Drive, not only the CSS placeholders. The file ids come
from `Drive Folder File List` (or from `Files Chip URL` when that points at a single file), and
each is requested from Drive's thumbnail endpoint.

Three things about that are worth knowing before touching it:

- **`referrerpolicy="no-referrer"` is not optional.** Drive refuses the request when it carries
  a `Referer` from an origin it does not recognise — every image 403s from `localhost` or any
  non-Google host — and the whole page falls back to placeholders. Suppress the header and the
  same URL serves the asset. This is the single easiest thing to break here.
- **The placeholder stays underneath.** A real image is drawn *over* the placeholder that was
  already in the box, and a delegated `error` listener in `js/main.js` hides any image that
  fails, revealing what was always there. The endpoint is undocumented and a share link can be
  made private at any moment; a broken frame in front of a client is worse than a placeholder.
  The listener is on the capture phase because an image's `error` event does not bubble.
- **Resolution follows the source.** `sz=w1200` is a request, not a cap — Drive returns up to
  the asset's own size.

**Several files means an album — but only where a set makes sense.** A post whose folder holds
more than one image is drawn as an album on Facebook and LinkedIn (a 2×2 grid with `+N`) and as
a swipeable carousel on Instagram, with the real slide count.

That applies to a **Static Post** that turned out to have several images, and to any row
explicitly marked **Album**. It does *not* apply to a Story, a Reel, a GIF or a UGC share: a
Story with three files in its folder is still a story, and those extra files are versions,
sizes and re-cuts, not slides anybody will swipe through. One predicate, `isImageSet` in
`js/render-post.js`, decides this for both the media builder and the Instagram carousel, so the
two can never disagree about the same post.

A row with nothing attached still renders from its declared type, so an Album with no assets
yet still looks like one.

**Shared behaviour**

- Every post carries the **same header strip**, mock or simple card alike: platform logo and
  name, a `crosspost` marker where relevant, the status, the format and the time. However
  convincing a mock looks, which platform it belongs to is never a guess.
- Clicking the media or the page name opens **this platform's Post Link**; if the row has none
  for it, it opens the **Files Chip URL** instead. If the row has neither, the element is inert
  and does not pretend to be clickable.
- **Post Link can hold more than one URL.** A crosspost carries one per platform in the same
  cell, one per line:

  ```
  https://www.facebook.com/122168490602961112/posts/122170272254961112

  https://www.instagram.com/p/DdVwPfrlluA/
  ```

  Each is matched to its platform **by hostname**, so the Facebook card opens the Facebook post
  and the Instagram card the Instagram one. Links are *extracted* from the cell rather than
  assumed to be its whole contents — somebody occasionally leaves feedback in there, and a
  paragraph of notes must never end up as an `href`.
- **A card never borrows another platform's link.** A crosspost usually goes live on one
  platform first, so for a while the cell holds a Facebook URL and nothing else. That URL is
  not the Instagram post, and sending the Instagram card to it would be a click landing
  somewhere the card never claimed to go. So a link another platform has already claimed is
  left alone: the card falls back to the asset in Drive, which every platform on the row
  genuinely shares, and hovering it says why — *"Not live on Instagram yet: the post has a
  link for Facebook only"*. Add the Instagram URL to its Post Link and the card starts opening it.

  The cell's link is still used for a platform of its own when nothing in it belongs to anybody
  else: a single-platform row, or a shortened URL whose host tells us nothing.
- **A simple card lists the siblings too**, each named: an Instagram card on a crosspost that
  is only live on Facebook offers `View on Facebook`. Naming it is the point — a button reading
  "View live post" that opens a different platform is a trap; one reading "View on Facebook" is
  a useful thing to know.
- **Clicking a caption copies it** - the whole thing, line breaks and emoji intact - and a
  "Copied to clipboard" confirmation pops out of the middle of the screen. Links inside the
  caption still behave as links.
- The mocks are **not text-selectable**. They are a preview, not a document, so dragging
  across one moves the day rail instead of smearing a selection over it. The caption is the
  one thing worth lifting out, and clicking it does that in full.
- Hashtags, `@mentions` and links are all coloured **blue**, the way the real platforms colour
  them, and both shades adapt to the theme. Bare links such as `bit.ly/FUNaloMAX` are detected
  even without `https://`.
- Long captions clamp with a **See more** toggle — but only the ones that are actually clipped.
  Whether a caption overflows depends on how it wraps at the width it ends up with, which
  differs between a 4:5 Instagram mock, a 16:9 X card, a 300px phone screen and the same post
  again inside the spotlight, so it cannot be answered while building the markup. The button is
  emitted hidden and `js/captions.js` measures each caption after layout and reveals only the
  ones with something to reveal. Re-checked on resize and once the web font lands, since both
  change how text wraps.
- **Notes/Comments** render as a mock comment under the post, labelled `Internal note` and
  styled apart from the engagement figures so a scheduling remark is never mistaken for real
  audience activity.

**Facebook** — avatar and page name top-left, posting date and time underneath, the `...` and
`x` controls top-right; caption; media placeholder by format; bottom strip with Like, Comment
and Share each carrying a count, and three reaction emoji on the right. On a narrow card the three words drop and the
glyphs keep their counts, rather than letting the row cram together. The three reaction
bubbles are drawn from Facebook's own set.

**Instagram** — gradient-ringed avatar and handle top-left, hamburger top-right; 4:5 media;
carousels get a `1/4` counter, arrows and swipe; action row of like, comment,
repost and share with a bookmark pushed to the right edge; handle in bold followed by the
caption; date and time underneath.

**X** — avatar on the left; name, `@handle`, a dot and the date in `m/d/yy`; caption; media in
a rounded frame; bottom strip of reply, repost, like, views, bookmark and share.

**LinkedIn** — structurally the Facebook card, which is what it is. What tells them apart at a
glance is LinkedIn's own chrome: a rounded-**square** avatar rather than a circle, a `+ Follow`
control in the header, the caption above the media, and an action bar of outline icons where
only like, comment and repost carry a count. The reactions are LinkedIn's own six — Like,
Celebrate, Support, Love, Insightful, Funny — with three drawn per post from the same seed
everything else uses, so they never reshuffle.

**TikTok** has two layouts, because the app does. A video goes in the **feed** chrome described
below. Anything still is a **photo post** (reference: `mock_layouts/tiktok_post.png`), which is
a different screen entirely: light rather than black, the image contained rather than bled to
the edges with carousel dots under it, the channel and its sound in a top bar with a Follow
pill, and the actions along the bottom beside an "Add comment" field. Drawing a static post in
the video chrome would be a picture of the wrong screen.

**TikTok** (video) and **YouTube Shorts** are not cards at all — they are **phone screens**. The
creative fills a 9:16 display and everything else floats on top of it: a status bar, the feed
chrome, a right-hand rail of actions with their counts, the handle and caption bottom-left, and
the app's own bottom navigation. Drawing them as cards would be a picture of the wrong thing.

Four things follow from that, and they are deliberate:

- **The screen is always dark, in both themes.** Both apps are black behind the video, and a
  light-mode "phone" would look like neither. The theme tokens are redefined inside `.phone`,
  which is also what lets the shared caption builder come out legible in there with no
  special-casing in JavaScript.
- **The screen is width-capped.** Left to fill a day strip it would be 500px across and read as
  a poster rather than a phone.
- **A play badge appears over video** even though neither app shows one during playback. It is
  our marker for "this one moves", not a copy of their UI, so it is drawn small.
- **There is no status bar.** A clock and a battery say "phone" but say nothing about the post,
  and on a planning tool a rendered time is exactly the sort of set dressing somebody could
  read as data from the Base.

TikTok adds the follow `+` on the avatar and the sound credit under the caption; Shorts adds a
Subscribe pill beside the channel and labels Save and Share with a word rather than a count,
the way it does.

### About the engagement numbers

The Posts table holds no performance data, so the likes, comments, shares and views on the mock
layouts are **fabricated**. They exist to make the mock-ups read like real posts and mean
nothing.

They are generated from a seed derived from each post's own identity, so they stay identical
across re-renders, filter changes, theme switches, refreshes and reloads — a number that
reshuffled every time you touched a filter would make the whole view feel broken. Every figure
on the **Stats** tab, by contrast, is counted from the Posts table and is real.

---

## Setting up the Base

`tools/lark-setup/` is a separate page, served by the same server at
<http://127.0.0.1:9128/tools/lark-setup/>, that made the Base what it is. It uses the same
login.

| Button | What it does |
|---|---|
| **Check** | Reads the Base and compares every table and column with `js/lark/tables.js`. Changes nothing |
| **Build** | Creates the tables and columns that are missing, with their types and options |
| **Import** | Adds the workbook rows from a `seed.json` placed beside the page, matching on each table's key (Posts: Source + Source Row), so a second run adds nothing twice |
| **Verify** | Reads everything back and compares it with `seed.json`, cell for cell |

`seed.json` is built from the workbooks outside this folder and is **not kept here**: it
holds the finance figures, and this folder is meant to be hosted. Put it in place for a run,
then delete it.

Build can't rename a table or a column or add a select option (the Lark proxy passes only
reads and `POST`); where one is needed it says exactly what to change in Lark, then you run
Build again.

## Settings and storage

| Key | Where | Holds | Cleared |
|---|---|---|---|
| `fmcal.v1` | localStorage | theme, view, Simple / Layout, Auto, the Table view's grouping, sort and range | never (preferences) |
| `fmcal.edits` | sessionStorage | an edit in progress: the record, what it opened with and your changes | on save, discard, or Log out |
| `fmcal.draft` | localStorage | a new post in progress and its token | on add, discard, Log out, or after 2 days |
| `fmcal.auth.pending` | sessionStorage | a login under way (the PKCE verifier and state) | when Lark sends you back |
| `mineski.auth.token`, `mineski.auth.user` | localStorage | the Lark login shared by every Mineski tool, and your name and photo | on Log out or when the login ends |

## Security and privacy

- **No secret is in the page or this folder.** The Lark app's secret lives only in the
  proxy's environment, which adds it to the one call that swaps a login code for a token.
  The proxy never hands out an app token: everything is read and written as the person who
  logged in, with their own Lark permissions.
- **The login token only travels in the `Authorization` header** to the proxy, never in an
  address, and the page's Content-Security-Policy lets it talk to nothing but itself and the
  two proxies. No inline script runs.
- **The login is shared.** One login covers every Mineski tool in this browser, closing the tab
  doesn't log you out, and Log out (local only) logs you out of all of them. On a shared
  computer, log out when you're done: that also drops any unsaved edit kept in the browser.
- **Nothing from the Base is stored by the page** except an unsaved edit or draft (above).
  Everything else lives in memory and is dropped when the login ends.
- Post images load from Google Drive by file ID; nothing else goes to Google.

## Code map

No build step, no framework, no CDN, no dependencies (`package.json` only names the two
scripts). `index.html` links the stylesheets, runs `js/boot-guard.js` and loads `js/main.js` as
a native ES module.

```
index.html              markup shell only; everything else is rendered
css/
  fonts.css             the two Inter variable faces, loaded from font/
  tokens.css            every colour, light and dark
  base.css              reset, typography, the .glyph icon primitive
  shell.css             app bar, tabs, filter bar
  controls.css          buttons, toggles, chips, status pills
  calendar.css          month grid and its brand-grouped chips
  dayview.css           the rail and the day columns
  post-card.css         simple card, caption and note styling
  media.css             the media placeholders
  mock-facebook.css     |
  mock-instagram.css    |
  mock-x.css            |  one stylesheet per mock, paired 1:1 with its module
  mock-linkedin.css     |
  mock-tiktok.css       |
  mock-youtube.css      |
  mock-phone.css        the phone scaffold TikTok and Shorts share
  lightbox.css          the overlay
  stats.css             KPI cards and charts
  states.css            loading, error and empty states
  auth.css              the login screen, the session pill, warning toasts
  editor.css            the record card, and the buttons that open it
  table.css             the Table view
  finance.css           the Boosting & GP tab
js/
  boot-guard.js         classic script: explains file:// and a page that never started
  config.js             APP, the Lark proxy, the Lark app, the Base and its table ids,
                        and the brand / platform / type / status tables
  session.js            the login shared by every Mineski tool (a copy, not edited)
  lark/
    errors.js           Lark errors in plain words; which codes mean the login ended
    net.js              every call to Lark, through the proxy (and its backup)
    auth.js             logging in (OAuth + PKCE), the login clock, Log out
    base.js             Base calls: search, read, create, update, delete; cell helpers
    tables.js           what every table should look like (columns, types, options)
    store.js            reads a whole table and checks its columns; links into Lark
  utils.js              escaping, formatting, the seeded RNG
  csv.js                CSV parser (only test.html still uses it)
  dates.js              date parsing and the keys everything buckets on
  data.js               Posts table -> normalised Post records
  state.js              the store, localStorage, deep links
  selectors.js          filtering, grouping and the stats, memoised
  theme.js              light / dark / system
  render-shell.js       filter bar, the two notifications, login screen, session pill,
                        status panels, toasts
  editor.js             the record card: edit, add and delete posts
  render-table.js       the Table view
  render-calendar.js    the month grid
  render-dayview.js     the rail and day columns
  render-post.js        captions, media, notes, the simple card
  captions.js           reveals "See more" only where a caption is really clipped
  mocks.js              the one registry mapping a platform to its renderer
  mock-facebook.js      |
  mock-instagram.js     |
  mock-x.js             |  one module per mock
  mock-linkedin.js      |
  mock-tiktok.js        |
  mock-youtube.js       |
  followers.js          the Followers table -> per-platform series
  charts.js             the SVG chart helpers
  lightbox.js           the blacked-out overlay: spotlight and day carousel
  render-plan.js        the plan tiles: brand distribution and monthly deliverables
  render-stats.js       the dashboard
  finance.js            the GP and boosting numbers (pure: rows in, numbers out)
  finance-load.js       reads the seven finance tables into plain rows
  render-finance.js     the Boosting & GP tab
  mancom.js             the Mancom report's numbers (pure: rows in, numbers out)
  render-mancom.js      the Mancom tab
  interactions.js       drag, the rail, the carousel
  main.js               boot and the render dispatcher
data/                   the old CSV snapshots; no longer read by the page
tests/run-all.mjs       offline tests (npm test)
tools/serve.py          the local server (port 9128, no caching)
tools/lark-setup/       builds and fills the Base (see Setting up the Base)
font/                   Inter, self-hosted (two variable .ttf files)
img/                    logos, profile pictures, icons (incl. clip_black.png,
                        the Files paperclip). Everything named *_black is a
                        black stencil used as a CSS mask; tiktok_red_plus.png
                        and tiktok_menu_upload.png are full-colour artwork and
                        are drawn as images (see TT_ART in config.js)
mock_layouts/           reference screenshots (not used by the site)
```

### Typography

The page is set in **Inter**, self-hosted from `font/`. Two files cover all of it:

```
font/Inter-VariableFont_opsz,wght.ttf          upright, every weight
font/Inter-Italic-VariableFont_opsz,wght.ttf   italic, every weight
```

These are **variable** fonts. One file carries the whole 100-900 weight range as a continuous
axis, which is why `css/fonts.css` has two `@font-face` blocks rather than one per weight, and
why there is no weight the page can ask for and not get. The `font-weight: 100 900` descriptor
is what tells the browser the file spans that range - without it the face is treated as a
single static weight and everything else is faked.

Inter also carries an optical-size axis, and `font-optical-sizing: auto` lets the browser drive
it from the font size. That is what keeps a 10px status pill and a 26px KPI number reading as
the same typeface rather than as one scaled up.

`font-display: swap` means text stays readable in the fallback stack while the faces load, and
the upright file is preloaded from `index.html`. The italic is not: almost nothing on the page
is italic, and fetching it up front would compete with the first read from Lark.

Everything inherits `var(--font)` from `body`, so changing the typeface is one line in
`css/base.css` plus the `@font-face` blocks.

Imports run strictly one way, so there are no circular dependencies:

```
config, utils  ->  csv, dates  ->  data  ->  state, selectors
               ->  render-*, mock-*  ->  interactions  ->  main
```

A few conventions worth knowing before editing:

- Functions ending in `HTML` are pure and return strings. Only `render*` and `sync*` functions
  touch the DOM.
- All click handling is delegated from `document` and dispatched on a `data-act` attribute, so
  replacing any chunk of markup can never leave a dead button behind.
- Every value coming from Lark is HTML-escaped before it reaches the page, and links are only
  made clickable when they are `http(s)`.
- Switching tabs and switching Simple/Layout are driven by attributes on `<html>` and are pure
  CSS — they rebuild nothing.

### Notes for anyone editing

Two things in here are counter-intuitive enough to be worth flagging, because both were bugs
first:

- **Icon masks are set inline, not in the stylesheet.** A `url()` routed through a CSS custom
  property resolves relative to the stylesheet that *uses* it, so `img/fb_like_black.png`
  declared in `css/base.css` would be fetched as `css/img/fb_like_black.png`. `glyph()` in
  `js/render-post.js` sets `mask-image` on the element instead.
- **Captions are tokenised before escaping, not after.** Escaping first turns an apostrophe
  into `&#39;`, and the hashtag pattern then matches the `#39` inside it and splits the entity,
  which renders as literal `&#39;` on screen. The parser walks the raw text and escapes each
  fragment as it emits it.
- **Strip bodies are built from scroll arithmetic, not an IntersectionObserver.** Browsers
  suspend observer callbacks for occluded or backgrounded windows, and when that happens the
  day view is left showing nothing but skeletons.
- **Every `requestAnimationFrame` has a timer backstop.** An occluded window starves rAF while
  `document.visibilityState` still reports `"visible"`, so there is nothing to feature-detect.
  Without the backstop the UI freezes while JavaScript keeps running - exactly what would
  happen to this page left open on an office display behind another window.
- **The rail re-measures itself with a `ResizeObserver`, not just on window resize.** Strip
  heights, lazy building and the ruler box are all derived from the rail's width, and it
  can be built before the layout has settled - a pane resizing, a sidebar opening, fonts
  swapping in. A window resize listener alone misses all of those and leaves the view showing
  skeletons sized from a width that no longer exists.
- **The ruler is driven from the glide, not from the rail's `scroll` event.** When the page
  moves the rail itself, waiting for the scroll event to come back round leaves the box
  lagging behind the pointer.
- **Calendar overflow is measured with rects, not `offsetTop`.** The cell is
  `position: relative`, so a chip's `offsetTop` is counted from the cell - header included -
  rather than from the chip box, which made even a one-chip day report as overflowing.
- **The post header is a grid, not a wrapping flex row.** With `flex-wrap` every chip found
  its own line independently and a loaded header sprawled over three or four ragged rows.
  As a grid the platform stays pinned left, the time and chevron stay pinned right, and only
  the tags wrap - as one block, in their own column.
- **Strips are built whenever the rail lands on a day, not only on its `scroll` event.** A
  deep link, a ruler click or the keyboard can move the rail without a scroll event ever being
  delivered, which left the day you asked for sitting there as a skeleton.
- **The thumbnail height is handed down through `.mediawrap`.** `clickableMediaHTML` wraps the
  placeholder, so a `height: 100%` on the placeholder alone resolves against an auto-height
  parent and collapses to zero.

---

## Limitations

- **Only the Posts table is edited from the page.** The finance tables are read-only here and
  edited in Lark (each card links to its table).
- **No new select options, renamed columns or renamed tables from the page.** The Lark proxy
  passes only reads and `POST`. Make those changes in Lark.
- **No file uploads.** Drive Files and Post Link hold links; attach the creative in Drive.
- **Engagement figures on mock layouts are invented** — see above.
- **Engagement figures differ per platform on a crosspost** - deliberately, since the same
  creative would not perform identically on Facebook and Instagram. They are invented either
  way.
- **Album tile counts default to four.** The Base does not record how many images a carousel
  contains; change `CAROUSEL_DEFAULT` in `js/config.js` if a different default suits better.
- **Logging in only works at registered addresses** (see [Hosting it](#hosting-it)).

---

## Troubleshooting

| What you see | What it means, and what to do |
|---|---|
| "This page needs to be served over HTTP" | It was opened from disk. Run `python tools/serve.py` and open <http://127.0.0.1:9128/> |
| The login screen says this address isn't allowed, or isn't registered | The address isn't in the proxy's allowed origins, or isn't a Redirect URL on the Lark app. Use `http://127.0.0.1:9128/`, or ask the admin to add the new address to both |
| "Login cancelled" | You pressed Cancel on Lark's page. The page needs your OK to read and edit the Base |
| "That login started in another tab" | Two logins crossed. Press **Log in with Lark** again in this tab |
| "Your login ended after about 2 hours" | Logins last about 2 hours. Log in again; an unsaved edit comes back |
| "The calendar couldn't read the Posts table" | Lark refused or didn't answer. The panel says which; check your account can open the Base, then **Try again** |
| "The Posts table needs a look in Lark" | A column is missing or has changed type. The notice names it; fix it in Lark (or run **Check** in the setup tool) and refresh |
| "… changed in Lark since you opened it. Nothing was written." | Someone edited the same field at the same time. **Reload it** to see theirs, or **Save anyway** to write yours |
| "Check these in Lark" after a save | Lark stored something other than what was sent (it trims or reformats some values). The notice names each field; open the row and check |
| "… isn't an option in Lark" | A select value the Base doesn't offer. Pick another, or add the option in Lark first |
| "You aren't allowed to delete rows in this Base" | Your Lark role can edit but not delete. Change the Status instead, or ask the Base's owner |
| Edits to the CSS or JS don't show up | Reload the page. `tools/serve.py` turns caching off; other servers may need `Ctrl`+`Shift`+`R` |
| Boosting & GP stays on its grey placeholders | The finance tables are still being read (five tables, a few seconds). If it says it couldn't read them, press **Try again** |

**A post is missing from the calendar** — its Posting Date is empty in the Posts table. Rows
without a date cannot be placed and are skipped. Find it in Lark (or search the Table view with
*Every month*) and give it a date.

**A post shows as "Unspecified"** — its Platform or Type of Post is blank in the Posts table.
That is intentional: the row stays visible so the gap gets noticed. Filter by `Unspecified` to
list them all.

**The page shows the wrong month** — it opens on the first month containing posts. Use the
month picker in the header, or `Today`.

**The same post appears twice in a day** - it is a crosspost, going out on two platforms. Each
copy is labelled `crosspost` in its header and names the other platform on hover, and each
counts as its own post. Filtering to one platform shows only that copy, and counts only it.

**A day strip shows more cards than its count** - it has a crosspost on it. One row is one
post and counts once, but it is drawn once per platform so you can see each mock; the extra
card carries a `crosspost` marker. See [What counts as one post](#what-counts-as-one-post).

**A caption will not copy** - clipboard access needs a secure context. `https://` and
`localhost` both qualify; a plain `http://` internal host does not, and the page falls back to
an older copy method that some browsers also block. Hosting over HTTPS fixes it.

**The text is not Inter** - the two variable `.ttf` files under `font/` did not upload, or the
folder was renamed. The page falls back to the system UI font and stays perfectly readable;
check the browser console for 404s under `font/`. Note the filenames contain a comma
(`Inter-VariableFont_opsz,wght.ttf`); some upload tools and sync clients rename it, and the
name has to match `css/fonts.css` exactly.

**Bold text looks blurry or too heavy** - the variable font did not load and the browser is
synthesising bold from the fallback. Same check as above.

**The mouse wheel will not move across days** - that is deliberate. Use the day ruler above
the strips, drag a strip sideways, or press the arrow keys. The wheel scrolls the posts within
a day.

**A day is showing fewer posts than its count says** - one of the platform chips in that day's
header is pressed, which narrows the strip to that platform. Click it again, or the **show
all** link beside the chips. Moving to another day clears it automatically.

**A post looks empty** - its header was clicked, which collapses it. Click the header again;
the chevron points right when a post is collapsed.

**The data stopped updating** - check the **Auto** box beside Refresh. Unticked, the page holds
whatever it last loaded until you press Refresh.

**A post opens a link when I wanted to look at it** - the media and the page name are
click-throughs to the real post. Use the expand button in the post's header to examine it
instead.

**A post is flagged past due but it did go out** - its Status is not `Posted`. The flag is
driven entirely by that field, so setting it to Posted (on its record card, or in Lark) clears
it.

**The past-due notification keeps coming back** - it reappears only when the count goes *up*, which
means another posting has just fallen overdue. Dismissing it again acknowledges the new
number.
