# API

Base path `/api`. Authenticate with the `easel_session` cookie, or with a personal token as
`Authorization: Bearer easel_…` (create one in Settings → My account → Integrations). Cookie
requests are origin-checked on every mutation.

Errors are `{ "error": { "code", "message", "details"? } }` with codes `unauthorized`,
`forbidden`, `not_found`, `bad_request`, `conflict`, `rate_limited`, `payload_too_large`,
`internal`.

A machine-readable OpenAPI 3.1 document is generated from the same zod schemas the routes use:

```bash
pnpm docs:api   # writes docs/openapi.json
```

## Routes

```
GET    /api/me
POST   /api/auth/logout
GET    /api/sidebar

GET    /api/workspace                       PATCH  /api/workspace
GET    /api/members                         PATCH  /api/members/:id       DELETE /api/members/:id
POST   /api/members/resync-roles
GET    /api/role-mappings                   PUT    /api/role-mappings     DELETE /api/role-mappings

GET    /api/teamspaces                      POST   /api/teamspaces
GET    /api/teamspaces/:id                  PATCH  /api/teamspaces/:id    DELETE /api/teamspaces/:id
PUT    /api/teamspaces/:id/members/:userId  DELETE /api/teamspaces/:id/members/:userId
GET    /api/teamspaces/:id/discord-roles    PUT    …                      DELETE …

POST   /api/pages                           GET/PATCH/DELETE /api/pages/:id
POST   /api/pages/:id/move  /duplicate  /archive  /restore  /lock  /favorite
GET    /api/pages/:id/document              PUT    /api/pages/:id/document
GET    /api/pages/:id/versions              POST   /api/pages/:id/versions
GET    /api/pages/:id/versions/:vid         POST   /api/pages/:id/versions/:vid/restore
GET    /api/pages/:id/activity  /backlinks  /children  /breadcrumbs
GET    /api/pages/:id/export?format=markdown|html&zip=1
GET/POST /api/pages/:id/comments            PATCH/DELETE /api/comments/:id
POST   /api/comments/:id/resolve            POST   /api/comments/:id/reactions
GET/PUT/DELETE /api/pages/:id/shares        GET/POST/DELETE /api/pages/:id/publish

GET/POST /api/databases                     GET    /api/databases/:id
POST   /api/databases/:id/query             POST   /api/databases/:id/aggregate
GET/POST /api/databases/:id/rows            POST   /api/databases/:id/bulk-update
POST   /api/databases/:id/delete-rows       POST   /api/databases/:id/duplicate-rows
GET/POST /api/databases/:id/properties      GET/POST /api/databases/:id/views
GET/POST /api/databases/:id/templates
POST   /api/databases/:id/import            GET    /api/databases/:id/export.csv
GET/POST/PATCH /api/databases/:id/sources   PATCH/DELETE /api/databases/:id/sources/:sourceId
POST   /api/databases/from-template

GET/PATCH/DELETE /api/views/:id             POST   /api/views/:id/duplicate
PATCH/DELETE /api/properties/:id            POST   /api/properties/:id/convert  /restore
POST   /api/properties/:id/options          PATCH/DELETE /api/properties/:id/options/:optionId
GET    /api/rows/:pageId                    PATCH  /api/rows/:pageId/values
POST   /api/rows/reorder                    POST   /api/rows/:pageId/button

GET/PATCH /api/forms/:viewId                GET    /api/forms/:viewId/responses
GET    /api/forms/:viewId/responses.csv     POST   /f/:token/submit          (public)

POST   /api/files/presign                   POST   /api/files/:id/complete
GET    /api/files/:id?v=thumb|medium|large  DELETE /api/files/:id
GET    /api/files/lookup?ids=               GET    /api/pages/lookup?ids=

GET    /api/search?q=&teamspaceId=&createdBy=&titleOnly=&limit=&offset=
GET    /api/notifications                   POST   /api/notifications/read
POST   /api/notifications/unread
GET/POST /api/notifications/prefs
GET/POST /api/tokens                        DELETE /api/tokens/:id
POST   /api/export/workspace.zip            POST/GET /api/import/notion
GET/POST /api/jobs/failures
GET    /api/bookmark?url=                   GET    /api/places?q=

GET    /ws/:pageId                          (WebSocket upgrade, Yjs)
GET    /ws/presence                         (WebSocket upgrade, presence)
```

## Querying a database

```http
POST /api/databases/01J.../query
{
  "viewId": "01J...",
  "filter": { "op": "and", "conditions": [
    { "property": "01J...", "operator": "is", "value": "01J..." },
    { "property": "01J...", "operator": "is_within", "value": { "kind": "past_week" } }
  ]},
  "sorts": [{ "property": "01J...", "direction": "desc" }],
  "groupBy": { "propertyId": "01J..." },
  "limit": 50
}
```

Returns `{ rows, groups?, aggregations?, nextCursor, total }`. Filters compile to SQL where
they can; operators SQL cannot express are applied in JavaScript using the same definitions,
and both paths are tested against each other.

## Data sources

A database holds one or more data sources. Its own rows and properties are the first source;
`POST /api/databases/:id/sources` adds another, either a new empty one (`{ "mode": "new",
"title": "Deals" }`, created as a child database of the container) or an existing database
(`{ "mode": "link", "sourceId": "01J..." }`). Either way the response includes a view of the
new source hosted by the container.

Views carry `databaseId`, the source they read, and `containerId`, the database they appear in
when that differs. Query a view through its source: `POST /api/databases/:sourceId/query` with
the view's id. Creating a view takes an optional `sourceId`, and `PATCH /api/views/:id` with
`sourceId` moves a view to another source of the same database, resetting its filters, sorts
and grouping. View edits are checked against the container; reading rows still needs access
to the source, and `GET /api/databases/:id` reports a source the viewer cannot open with
`accessible: false` and no title or properties.

## Database templates

`POST /api/databases/from-template` takes a `target` (`{ "pageId" }` to turn an empty page
into a database, or `{ "parentType", "parentId" }` for a new page) and exactly one of
`templateId` (see `src/templates/databases.ts`), `layout` for an empty database, or
`linkSourceId` to put a linked view of an existing database on the page. Templates with more
than one source, such as `crm`, create the extra sources as child databases and wire their
relations.

With a `templateId`, `features` lists the optional features to turn on (the ids in the
template's `features`, for example `["priority", "past-due"]` for `tasks`). Leave it out to get
the template's defaults; an empty list gives only the core properties. A feature brings its
properties, sample values and any views that need it, and features that depend on another one
are dropped unless that one is on too.

## Rate limits

| Endpoint | Limit |
|---|---|
| `POST /f/:token/submit` (anonymous) | 10 per minute per IP |
| `GET /api/search` | 120 per minute per user |
| `POST /api/files/presign` | 120 per minute per user |
| `GET /api/bookmark` | 60 per minute per user |
| `GET /api/places` | 30 per minute per user |
