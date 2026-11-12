# Bases

A base is a set of linked tables built for volume: real typed columns, server-side paging,
filters and aggregates in SQL, imports in chunks, and automations, interface pages and forms
built in. It sits a tier above standard databases, which keep one `property_values` row per
cell and are tuned for documents first.

## A base is a page

A base is a `pages` row with `kind = 'base'` plus a `bases` registry row with the same id. The
page gives it everything pages have: the `/<pageId>` URL, a place in the sidebar tree (Private,
a teamspace, or under another page), drag-and-drop moves, favourites, recents, breadcrumbs,
title and icon, sharing, trash and restore. `/w/<slug>/bases` lists every base you can open.

Access is the page permission, mapped onto what a base allows:

| Page permission | Base access |
|---|---|
| none | cannot open it |
| view, comment | read records, views, automations, interfaces, forms |
| edit | create, edit and delete records; create and change views; press buttons |
| full | change structure (tables, fields), automations, forms, interfaces, sharing |

Trashing the page closes the base (its API answers 404) and pauses its schedules; restoring it
brings everything back. When the daily cron purges the page from the trash, `purgeDeletedBases`
destroys the base's storage and registry rows. Bases cannot be duplicated yet; Duplicate is
hidden for them and the API refuses it.

## Storage

Each base's tables, fields, views, records, link tables, automations, run log, interface pages,
forms and connector settings live in the base's own database, behind a small driver
(`src/server/bases/store`):

- **Dedicated database (`d1`)** — used when `CLOUDFLARE_D1_API_TOKEN` and an account id
  (`CLOUDFLARE_ACCOUNT_ID`, falling back to `R2_ACCOUNT_ID`) are set. Creating a base creates a
  D1 database named `easel-base-<id>` over Cloudflare's REST API; queries go to
  `POST /accounts/:account/d1/database/:uuid/query` (`{ sql, params }`, or `{ batch: [...] }` for
  atomic batches). The registry stores the database uuid.
- **Shared storage (`shared`)** — the fallback for local development and unconfigured installs:
  the same schema inside the main `DB` binding, every table name prefixed with `bx_<baseid>_`.
  Nothing is second-class about it; it is what the test suite and `next dev` run on.

The base header shows which one a base uses. A base created as shared stays shared.

Only what must be found without opening a base stays in the main database (`drizzle/0019_bases.sql`):

| Table | Holds |
|---|---|
| `bases` | id (= page id), workspace, storage driver, D1 database id, creator, timestamps |
| `base_tokens` | public form tokens and incoming-webhook tokens → base and target |
| `base_schedules` | next run time of scheduled automations and connector syncs |

### Real columns

A table is a physical table `t_<tableId>` with `id INTEGER PRIMARY KEY AUTOINCREMENT`, created
and modified time and author, and one column `c_<fieldId>` per stored field. Every identifier is
built in `src/server/bases/ident.ts` from server-generated ULIDs checked against a strict regex;
names people type are only ever data, and every value is a bound parameter. Columns are declared
without a type so a field can change type with one `UPDATE`.

Filters (nested and/or groups), multi-sorts, grouping, search and summary aggregates compile to
SQL (`src/server/bases/sql.ts`). The same semantics run in memory in `src/bases/filter-eval.ts`
for colour rules, automation transitions and form conditions, and a test checks both agree.
Lists and select options are bound as one JSON parameter and read with `json_each`, so a filter
never approaches D1's 100-parameter limit.

Links are a junction table `l_<fieldId>(a, b)` with an index on `(b, a)`, shared by the field and
its inverse in the other table. Lookups, rollups and counts are correlated subqueries over the
junction, so they filter and sort in SQL too. Formulas run in the existing formula engine
(`src/server/formulas`) when records are read, and keep their last result in a column so they
filter, sort, group and total like any other field (see "Formula results in SQL").

Indexes: sorting or grouping a view by a field creates an index on its column.

### Limits

| Limit | Value | Why |
|---|---|---|
| Stored fields per table | 90 | D1 allows 100 columns; 5 are system columns |
| Tables per base | 50 | |
| Bound parameters per statement | 100 | D1; inserts are sized to it (rows per INSERT = ⌊100 / (columns + 4)⌋) |
| Statement size | 100 KB | D1 |
| Rows per page request | 500 (grid pages 100) | |
| Import chunk | 2,000 rows, 4 MB per request | the browser parses files and uploads in chunks |
| URL / Google Sheets source | 8 MB | |
| Scheduled sync | 20,000 rows per run | |
| Records per bulk write | unbounded (one `UPDATE … WHERE id IN (SELECT …)`) | |
| Select options | 500 | |
| Database size | 10 GB per base on `d1`; the main database's limit on `shared` | D1 |

## Field types

Single line text, long text, number (precision, thousands separator), currency (symbol,
precision), percent, checkbox, single select and multiple select (coloured options), date and
date-time, email, URL, phone, rating (3–10), person (one or several workspace members),
attachment (uploads through the existing file pipeline, served by
`/api/bases/:id/files/:fileId` to anyone who can read the base, only for files the base
references), autonumber, created time, last modified time, created by, last modified by, link
to another record (both ways), lookup, rollup (sum, average, min, max, count, count values,
count unique, join), count, formula, and button (runs an automation for that record).

Changing a field's type converts values in place: numbers, dates and checkboxes are parsed from
text, and text becomes select options by distinct value.

A lookup holds the linked records' stored values (option ids, member ids, attachment and link
objects). Everything that shows one reads it through the field it comes from: grid cells and
cards draw chips, avatars and formatted numbers and dates (`CellView`), and copy, CSV export and
the query dialog's download use names (`valueToText` with `fieldById`, `lookupItemText`).

Formulas and rollups that produce a number take an optional **Decimal places**
(`config.precision`). Without one, a computed number shows at most four decimals
(`COMPUTED_DIGITS`) and a summary-row average two, where a number someone typed keeps up to ten.

## Imports and connectors

CSV and TSV, Excel `.xlsx` (one sheet, or every sheet as its own table), pasted cells, a Google
Sheet by link, a CSV or JSON URL, and any Easel database (through its CSV export). Files are
parsed in the browser (`src/bases/csv.ts`, `src/bases/xlsx.ts` — a zip reader on the platform's
`DecompressionStream`, no dependency), field types are inferred from samples
(`src/bases/infer.ts`), and the mapping is shown before anything is written. Rows go up 2,000
at a time; unknown select options are created on the way.

Google Sheets links are rebuilt from the sheet and tab id into the fixed export URL on
`docs.google.com`. URL sources go through `fetchPublic` (`src/server/bases/net.ts`): public
http(s) hosts only, every redirect re-checked, timeouts and size caps. A remote import can be kept
in sync — every 1 to 168 hours, upserting by a chosen key field — and synced on demand.

Export: `GET /api/bases/:id/tables/:tableId/export.csv?viewId=` streams the whole table as the view
shows it.

## Queries

**Query** in a table's toolbar reads one table, optionally matched against a second the way SQL
joins on keys, and either returns the records (**Find records**) or writes values into them
(**Fill fields**). It is what standard databases call data operations (`docs/data-operations.md`),
rebuilt for a base's storage: the match runs in the base's own database instead of in memory.
Nothing runs SQL a person wrote. A query is a small typed spec (`src/bases/query.ts`), validated
with zod (`src/server/bases/zod-query.ts`) and checked against the base's current tables and
fields (`checkQuerySpec`, `checkFillSpec`) before `src/server/bases/query.ts` compiles it.

```jsonc
{
  "tableId": "01J…",                            // the table being read or updated
  "filter": { "op": "and", "conditions": [] },   // optional, the view filter model
  "match": {                                     // optional second table in the same base
    "tableId": "01J…",
    "filter": null,
    "on": [{ "left": "<field>", "right": "<field>", "mode": "ignore_case" }]
  },                                             // up to three conditions, ANDed
  "keep": "all",                                 // Find: all | matched | unmatched | several
  "sorts": [{ "fieldId": "…", "dir": "asc" }],
  "assignments": [                               // Fill only
    { "fieldId": "…", "write": "overwrite",      // overwrite | fill_empty
      "value": { "kind": "match", "fieldId": "…" } }
  ],
  "multiple": "first"                            // Fill only: first | skip
}
```

Match modes: `ignore_case` (trimmed and lower-cased, the default), `equals`, `trimmed`, `number`
(numeric fields compare as numbers; text counts only when it is nothing but a number) and
`contains` (the queried table's key contains the matched table's). An empty key never matches.
Keys compare as the field's text, so a select matches by option name and a link by its labels;
a field holding several values matches as its joined text, not value by value.

**How it compiles.** Each side's keys are computed in their own materialised CTE (`L`, `R`), in
the scope the field compiler expects, and a third (`M`) joins them on the plain key columns,
which SQLite indexes on the fly, giving one row per queried record: its first match (lowest id)
and how many matched. Find orders and pages `M` and reads the two record sets through
`getRecords`, so cells decode exactly as in the grid; counts (records, with a match, with
several) come from the same CTEs over the whole scope. `keep` turns the join into an inner join,
an anti-join ("records with no match") or a duplicate finder.

**Fill** walks the table in id order, `FILL_CHUNK` (300) records per request; the dialog repeats
until `done` and shows progress, so a large table never holds a request open. With a match
defined it behaves like `UPDATE … FROM`: records without a match are left alone, and `multiple:
"skip"` also leaves records with several matches alone. Assignment values are `match` (a field
of the matched record), `field` (another field of the same record), `constant` (text, parsed
like a pasted cell), `link` (a link to the matched record; the target must be a link field to
the matched table) and `clear`. Values cross fields by meaning: the same type passes through,
anything else goes by its text, so select options map by name and unknown names become new
options, numbers and dates are parsed, and people resolve by name. A value that cannot be
converted is left alone and counted. Writes go through `updateAndEmit`, the path every edit
uses, so validation, links, stored formula results, realtime and automations behave as for a
normal edit. The preview is the same step with `dryRun`, so what it shows is what a run does.
Each step returns what its records held before; the dialog keeps up to 5,000 and offers **Undo**,
which puts those values back for records that still exist.

Find needs read access; Fill and Undo need edit access. **Show as query** renders the spec as
read-only, SQL-flavoured text (`queryText`). **Download CSV** pages through the whole result
(up to 20,000 records). The last query for a table is kept in the browser and offered again.

## Automations

Triggers: record created, record updated (optionally only when chosen fields change), record
matches conditions, record enters a view (both fire on the transition into matching), form
submitted, schedule (every N hours, daily, weekly, or cron), incoming webhook, and button pressed.

Actions: create record, update record(s), delete record(s), find records, Discord message,
Easel notification, HTTP request, if / otherwise if / otherwise, repeat for each, wait, and set
variables (formula expressions over `{{tokens}}`). Templates use `{{trigger.record.Field}}`,
`{{steps.<id>.…}}`, `{{vars.name}}`, `{{item}}` inside a repeat; the editor has a token picker.

- **Test run** runs the automation for real against a chosen record (or the newest) and shows
  each step's input and output.
- **Run history** keeps the last 200 runs per automation with status, duration and the step log.
- **Retries**: network failures and 5xx/429 answers retry from the failed step after 30s, 60s and
  120s. Five failed runs in a row turn the automation off and notify its creator.
- **Loop guard**: writes made by automations carry a depth; nothing fires past depth 3.
- **Rate cap**: 500 runs per automation per hour.
- Schedules are checked by the hourly cron, so a run starts within the hour it is due.
- Runs go through the `JOBS` queue (`base_automation`, `base_sync` jobs). Under `next dev`,
  which has no queue consumer, they run in the background of the request instead, and waits
  become timers capped at two minutes.

Incoming webhooks: `POST /api/bases/hooks/<token>` with up to 64 KB of JSON; rate limited per
token and per address. The URL is shown in the trigger; `PATCH …/automations/:id` with
`{ "regenerateWebhook": true }` issues a new token.

## Interfaces

Pages of elements on a 12-column grid: heading, text, divider, number, chart (bar, line, area,
pie, donut; recharts loaded on demand), record list, kanban, record detail (follows a list's
selection), filter control (applies to every element on the page showing the same table) and
button (runs a scheduled or webhook automation, or opens a form). Edit mode drags, resizes and
configures elements; starter layouts: dashboard, record review, list and detail. Numbers and
charts are aggregated in SQL (`POST /api/bases/:id/chart`).

## Forms

Each form writes to one table: pick and order questions, labels, help text, required, show-if
conditions on earlier answers, cover colour, title and description, thank-you message, optional
redirect, prefill from `?prefill_<Question>=`, and members-only. The public page is
`/bf/<token>`; submissions go to `POST /bf/<token>/submit`, which is rate limited (10 a minute per
address, 30 for signed-in people), checks Turnstile when configured and a honeypot, validates
every answer by field type on the server, creates the record and fires "form submitted".

## Pages and editor

- The `/base` slash item creates a base as a sub-page and inserts a link to it.
- The "Linked base view" block embeds a grid view of a base table in a page, with filters,
  sorts and hidden fields of its own; records open in a panel portalled to the body.
- Links, `@` mentions and page embeds work because a base is a page.

## Realtime

The base screen joins the shared room `base:<baseId>` (`src/collab`). People see who is here and
where (per table and view), live pointers in grid content coordinates, the cell each person has
selected or is editing, and rows they selected. Every write path publishes deltas after it
commits (`src/server/bases/publish.ts`, batched per request): `upsert` with the record's values
for up to 200 records, `delete`, `resync` for larger writes and import chunks (throttled to one
every 5 seconds plus one at the end), and `schema` / `views` for structure. Clients patch loaded
records in place, never over a cell being edited, flash changed cells in the editor's colour, and
refetch the window only when a change could move a record in the view.

## Environment

| Variable | Purpose |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Account for per-base D1 databases. Defaults to `R2_ACCOUNT_ID`; with neither set it is looked up from the token, which works only when the token can see exactly one account. Not a secret, so in production it can be a plain var. |
| `CLOUDFLARE_D1_API_TOKEN` | API token with **D1 Edit**; without it new bases use shared storage |

With a token set, a base is never quietly put in shared storage: if the account cannot be
worked out, or the token lacks D1 permission, creating a base fails and says why.

No new bindings. Before production: create an API token scoped to the account with
`Account › D1 › Edit`, set it with `npx wrangler secret put CLOUDFLARE_D1_API_TOKEN`, and apply
migration `0019_bases`. Bases created before the token is set stay on shared storage.

## API

```
GET/POST   /api/bases                                    list, create (page placement + starter)
GET        /api/bases/:id                                schema bundle
POST       /api/bases/:id/tables                         PATCH/DELETE /api/bases/:id/tables/:tableId
POST       /api/bases/:id/tables/:tableId/fields         PATCH/DELETE /api/bases/:id/fields/:fieldId
POST       /api/bases/:id/tables/:tableId/views          PATCH/DELETE /api/bases/:id/views/:viewId
POST       /api/bases/:id/tables/:tableId/query          filter tree, sorts, group, search, offset/limit or keyset
POST       /api/bases/:id/tables/:tableId/aggregate      summary row
POST/PATCH /api/bases/:id/tables/:tableId/records        create / update up to 500
POST       /api/bases/:id/tables/:tableId/records/bulk   update or delete by ids or "all matching, except"
POST       /api/bases/:id/tables/:tableId/records/restore
GET/DELETE /api/bases/:id/tables/:tableId/records/:recordId
POST       /api/bases/:id/tables/:tableId/records/:recordId/button/:fieldId
POST       /api/bases/:id/tables/:tableId/import         one chunk of rows
GET        /api/bases/:id/tables/:tableId/export.csv
POST       /api/bases/:id/chart                          grouped aggregates
POST       /api/bases/:id/query                          a query spec: one page of records with their match, and counts
POST       /api/bases/:id/query/fill                     one step of a fill (dryRun to preview), or { undo } to put a step back
POST       /api/bases/:id/fetch-source                   Google Sheet / CSV / JSON URL for the import preview
GET/POST   /api/bases/:id/syncs                          POST/PATCH/DELETE /api/bases/:id/syncs/:syncId
GET/POST   /api/bases/:id/automations                    GET/PATCH/DELETE …/:automationId, POST …/test, …/run, GET …/runs
GET/POST   /api/bases/:id/interfaces                     GET/PATCH/DELETE …/:interfaceId
GET/POST   /api/bases/:id/forms                          GET/PATCH/DELETE …/:formId
GET        /api/bases/:id/files/:fileId
POST       /api/bases/hooks/:token                       (public)
POST       /bf/:token/submit                             (public)
```

## Row order, views and dates

- **Row order.** Each record table has a `_pos REAL` column and an expression index on
  `(coalesce(_pos, id), id)`. A table's own order is `coalesce(_pos, id)`: records sit in
  creation order until someone drags one, and only moved records carry a `_pos` (the midpoint
  of its new neighbours; when a gap runs out of midpoints the table is renumbered once). An
  unsorted view shows that order, sorted views use it to break ties, and exports that page by
  "id greater than" keep ordering by id. Rows can be dragged only where the order shown is the
  table's own: no sort, grouping or search. `POST …/records/reorder` takes `{ ids, beforeId }`.
- **Storage version.** `_meta.schema_version` is 2. A base created at version 1 is upgraded the
  first time it is opened (`upgradeStorage`: add `_pos`, create the index); the upgrade is safe
  to repeat.
- **Group summaries.** A grouped query also returns the view's column summaries per group, so
  group headers show them under their columns.
- **Locked views** (`config.locked`) refuse every layout change, on the server too, until
  unlocked from the view's menu. **Personal views** (`config.personalFor`) are listed only for
  their owner; a table always keeps at least one view everyone can see. Personal views are
  hidden in the client: their configuration is still present in the schema other editors load.
- **Digit-run timestamps.** `20241103110933` (also `YYYYMMDDHHMM` and `YYYYMMDD`) is read as a
  date: typed or pasted into a date field, inferred as a date-time column on import when every
  value is fourteen such digits, and converted in SQL when a number or text field is changed to
  a date. Times are taken as UTC, like every other date typed without a zone.

## Formula results in SQL

A formula is evaluated when a record is read, so what is shown is always current. For SQL to
filter, sort, group and total by it, each formula field also has a column (`c_<fieldId>`)
holding its last result as a scalar: a number, 0/1, an ISO date, or text (lists joined with
", "; errors and empties store nothing). `config.resultKind`, set when the expression compiles,
says which operators apply. `src/server/bases/formula-store.ts` keeps the column current:

- after every write, for the records it touched, before the write is announced (`emitWrite`);
- for records in other tables linked to them, whose lookups and rollups may feed a formula;
- for the whole table when any of its fields changes: the first 2,000 records before the
  request returns, the rest by `base_formulas` queue jobs of 10,000 records each.

Only changed results are written. Storage version 3 added these columns; a base at an earlier
version gets them, and a backfill, the first time it is opened.

## The base screen

- **URL.** The tab, table and view are kept in `?at=`: `t/<table>/v/<view>`, with `/r/<record>`
  while a record's panel is open. Opening a record adds a history entry, stepping to the next or
  previous one replaces it, so Back closes the panel; **Copy link to record** in the panel copies
  that URL. Switching table or tab closes the panel.
- **Views other than the grid** have their own tools in the toolbar: a board's **Stacked by**, a
  gallery's **Cover** and a calendar's date field, plus **Card fields** for boards and galleries.
  A card view nobody has configured shows its first four fields (`DEFAULT_CARD_FIELDS`); from the
  first change on, `config.hidden` says exactly which (`cardFieldState` in `grid/layout.ts`).
- **Colour** (by a select field, or by rules) applies to every layout through `recordColor`: a
  bar on a grid row and on a card's leading edge, the tint of a calendar entry. A rule with no
  conditions colours nothing.
- **Changing a filter, sort or search** keeps the rows already on screen, dimmed after 150ms,
  until the new window's first page arrives, so the view never blinks empty mid-typing.
- **Selecting rows** raises a floating bar over the grid rather than a strip above it, so rows do
  not move under the pointer. **Set field** lists the checkbox and single select fields, each
  with its values in a sub-menu.
- **Calendar.** A day shows as many records as fit; the rest are behind "+N more" on the date
  line, which opens the whole day.
- **Narrow screens.** The frozen first column is capped at 44% of the grid's width below 560px.
  Automations, Interfaces and Forms show their list or the open item, not both, with a way back.
- **Search this view** answers to Ctrl/⌘F on the base screen (not in an embedded view), and
  **Keyboard shortcuts** in the base's menu lists what the grid answers to
  (`shortcuts-dialog.tsx`; keep it in step with the key handling in `grid/grid.tsx`).
- Whether the list of views is showing is remembered per browser (`easel-base-views-sidebar`).

## Not done yet

- Duplicating a base.
- A formula that reads the clock (`now()`, `today()`) filters and sorts by its value as of the
  record's last change (the value shown is always current); nothing refreshes it on a timer.
- A formula reading another table through two or more links is refreshed one hop at a time, so
  its stored result can lag a change two tables away until the record itself next changes.
- Grouping is one level.
- Queries match tables of one base; a match across bases, saved queries on the server, and
  running a query from an automation are not built. A field holding several values (multiple
  select, people, links) matches as one joined text rather than value by value.
- Kanban, gallery and calendar are not virtualised (kanban loads 50 cards per column at a time).
- Record comments; field-level permissions; a public read-only share of a base or view.
- Scheduled automations and syncs run at most hourly (the existing hourly cron).
- A base moving between `shared` and `d1` storage.
- The `d1-http` driver has not been run against a real Cloudflare account.
