# Data model

```mermaid
erDiagram
  workspace ||--o{ users : "has"
  workspace ||--o{ teamspaces : "has"
  users ||--o{ sessions : "signs in with"
  users ||--o{ api_tokens : "owns"
  teamspaces ||--o{ teamspace_members : "has"
  teamspaces ||--o{ teamspace_discord_roles : "auto-grants"
  teamspaces ||--o{ pages : "contains"

  pages ||--o| page_documents : "has one"
  pages ||--o{ page_block_index : "references"
  pages ||--o{ page_shares : "shared by"
  pages ||--o| published_pages : "published as"
  pages ||--o{ page_versions : "versioned by"
  pages ||--o{ comments : "discussed in"
  pages ||--o{ property_values : "has values"
  pages ||--o{ activity : "logs"
  pages ||--o{ page_favorites : "starred by"
  pages ||--o{ page_visits : "visited by"

  pages ||--o| databases : "is a database"
  databases ||--o{ properties : "has columns"
  databases ||--o{ views : "has views"
  databases ||--o{ database_sources : "holds sources"
  database_sources }o--|| databases : "is a source"
  properties ||--o{ select_options : "has options"
  properties ||--o{ property_values : "typed by"
  properties ||--o{ property_history : "changes"
  pages ||--o{ relations : "relates from"
  views ||--o| forms : "may be a form"
  forms ||--o{ form_submissions : "collects"
  form_submissions }o--|| pages : "creates a row"

  files ||--o{ file_refs : "referenced by"
  users ||--o{ notifications : "receives"
  users ||--o| notification_prefs : "configures"
```

## The shape of a page

Everything is a page. `pages.kind` is `page` or `database`; a database's rows are pages whose
`parent_type = 'database'`. Content is not rowed per block — one Yjs document per page is the
source of truth, mirrored as BlockNote JSON in `page_documents.snapshot_json`. Only the
references the rest of the system needs (linked pages, embedded databases, attached files)
are extracted into `page_block_index`.

A page's `parent_type` is `teamspace`, `page`, `database`, `workspace_private` or `agent`. An `agent`
page is where an AI agent keeps its personality and memory: `parent_id` is the custom agent's id (or
`easel` for Easel Agent, one per workspace), `teamspace_id` and `created_by` are null, and its id is
derived from the workspace and the agent so that making it twice at once makes it once. It never
appears in the sidebar, can't be moved, duplicated, made a template or put in Trash on its own, and
goes to Trash and comes back with its agent.

## Page look and layout

How a page looks lives in three places, all copied by duplicate and by database templates:

- `pages.full_width`, `pages.small_text` and `pages.font` are the original toggles and stay the
  source of truth for full width and small text.
- `pages.style_json` is a `PageStyle` (`src/lib/page-style.ts`), stored compact: only the keys
  that differ from `DEFAULT_PAGE_STYLE`, or NULL. It holds the theme and its knobs (accent,
  background tint, heading font and style, callouts, dividers, links, text size, line height,
  spacing) and the layout: header preset (`classic`, `centered`, `compact`, `banner`,
  `minimal`), cover height / fade / hidden, icon size / position / shape, title size / weight /
  alignment, description position / hidden, width (`narrow`, `default`, `wide`; full width is
  the column above), content alignment, and `modules`, the ordered list of page sections
  (`verification`, `backlinks`, `properties`, `discussion`, `toc`, `content`, `subpages`,
  `byline`) with their on/off state. `resolvePageStyle` reads it field by field and
  `resolveModules` repairs the list, so old or partial values keep working. The API validates
  writes with `zPageStyle` and stores `compactPageStyle(...)`.
- `pages.page_settings_json` keeps `backlinks` (`expanded`, `popover`, `off`) and `wiki`. The
  layout panel reorders backlinks through `modules` but switches them through this key.
- A wiki is a page turned into a database (`wiki: true`; `src/server/wiki/wiki.ts`): its child
  pages become its rows and it gains Owner, Verification and Tags. It still opens as a page: its
  home (`/<pageId>`) shows its own notes on the left and its pages in a column on the right
  (`src/ui/wiki/wiki-home.tsx`, fed by `GET /api/pages/:id/wiki/pages`), with no view tabs or
  table. "Open as a table" goes to a view (`/<pageId>/v/<viewId>`), which shows the database as
  before with a link back to the home.

`workspace.settings_json.defaultPageStyle` (`{ style, fullWidth, smallText, font }`, set by an
admin from a page's Customize panel) is applied by `createPage` to new ordinary pages (not rows,
databases or templates).

## Data sources

A database page is also its own first data source: its `properties` and its rows. Further
sources are listed in `database_sources (container_id, source_id, sort_index)`, and each one
is an ordinary database with its own page, properties and rows. A source created from inside
a database is a child page of it (`parent_type = 'page'`), so it inherits the container's
permissions and goes to the trash with it; a linked source stays wherever it already lives.

`views.database_id` is always the source a view reads. `views.container_id` is set when the
view appears in a different database from the one it reads, so a database's views are those
with `container_id = id`, plus its own views with `container_id IS NULL`. View edits are
checked against the container; row access is still checked against the source.
`databases.source_title` names a container's own source when it should differ from the page
title (a "CRM" database whose first source is "Companies").

## Property values

| Column | Used for |
|---|---|
| `value_json` | the canonical value, exactly as the property type defines it |
| `value_text` | search, text filters, CSV export, the `properties_cache_json` mirror |
| `value_number` | numeric filters and sorts, checkbox 0/1, list lengths |
| `value_date` / `value_date_end` | date filters, calendar and timeline ranges |

Computed metadata (`created_time`, `last_edited_time`, `created_by`, `last_edited_by`) is not
stored in `property_values`; the query builder joins a derived table over `pages` that exposes
the same column names, so filters and sorts work identically.

## IDs

Every id is a ULID stored as `TEXT(26)`: sortable by creation time, URL-safe, and needs no
coordination between the Worker and the Durable Objects.

## Data operations

`data_operations` holds named operation specs saved on a database (`spec_json`, scoped by
`workspace_id` and `database_id`). `data_operation_runs` records each run: its spec, status
(`running`, `done`, `failed`, `reverted`), progress and the id cursor it resumes from.
`data_operation_cells` keeps one row per changed cell (`before_json`, `after_json`) and one per
row a run created (`property_id = '*'`), which is what undo reads. See
[data-operations.md](data-operations.md).

