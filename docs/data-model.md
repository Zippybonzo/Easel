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
