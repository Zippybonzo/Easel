# API

Base path `/api`. Authenticate with the `easel_session` cookie, or with a personal token as
`Authorization: Bearer easel_…` (create one in Settings → Developer). Cookie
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
GET    /api/workspace/policy                PATCH  /api/workspace/policy          (admin)
GET    /api/workspace/teamspaces            (admin: every teamspace, incl. archived and private)
GET    /api/workspace/public-pages          DELETE /api/workspace/public-pages?pageId  (admin)
GET    /api/workspace/emoji                 POST   /api/workspace/emoji   DELETE /api/workspace/emoji/:id
GET    /api/workspace/webhooks              POST   /api/workspace/webhooks        (admin)
PATCH  /api/workspace/webhooks/:id          DELETE /api/workspace/webhooks/:id
POST   /api/workspace/webhooks/:id/test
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
GET    /api/pages/:id/versions?limit&cursor POST   /api/pages/:id/versions
GET    /api/pages/:id/versions/:vid|current POST   /api/pages/:id/versions/:vid/restore
GET    /api/pages/:id/activity  /backlinks  /children  /breadcrumbs
GET/POST /api/pages/:id/wiki                GET    /api/pages/:id/wiki/pages
GET    /api/pages/:id/export?format=markdown|html&zip=1
GET/POST /api/pages/:id/comments            PATCH/DELETE /api/comments/:id
POST   /api/comments/:id/resolve            POST   /api/comments/:id/reactions
GET/PUT/DELETE /api/pages/:id/shares        GET/POST/DELETE /api/pages/:id/publish

GET/POST /api/databases                     GET    /api/databases/:id
GET    /api/databases/:id/open
POST   /api/databases/:id/query             POST   /api/databases/:id/aggregate
GET/POST /api/databases/:id/rows            POST   /api/databases/:id/bulk-update
POST   /api/databases/:id/delete-rows       POST   /api/databases/:id/duplicate-rows
GET/POST /api/databases/:id/properties      GET/POST /api/databases/:id/views
GET/POST /api/databases/:id/templates
POST   /api/databases/:id/import            GET    /api/databases/:id/export.csv
GET/POST/PATCH /api/databases/:id/sources   PATCH/DELETE /api/databases/:id/sources/:sourceId
POST   /api/databases/:id/sub-items
POST   /api/databases/from-template
GET/POST /api/databases/:id/operations    PATCH/DELETE /api/databases/:id/operations/:operationId
POST   /api/databases/:id/operations/preview
GET/POST /api/databases/:id/operations/runs GET/POST /api/databases/:id/operations/runs/:runId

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

GET    /api/search?q=&kind=&teamspaceId=|private=1|within=&createdBy=&editedBy=
              &after=&before=&titleOnly=&favorites=&shared=&sort=&typos=&counts=&limit=&offset=
GET    /api/search/home                     (quick find: recent pages and favourites)
GET    /api/notifications                   POST   /api/notifications/read
POST   /api/notifications/unread
GET/POST /api/notifications/prefs
GET/POST /api/tokens                        DELETE /api/tokens/:id
POST   /api/export/workspace.zip            POST/GET /api/import/notion
GET/POST /api/jobs/failures
GET    /api/bookmark?url=                   GET    /api/places?q=

GET    /ws/:pageId                          (WebSocket upgrade, Yjs)
GET    /ws/presence                         (WebSocket upgrade, presence)
GET    /ws/mail?ws=                         (WebSocket upgrade, live Mail updates)
```

## Search

`GET /api/search` runs full-text search over the pages the caller can open; every hit is checked
with the same permission resolver as everything else, so a filter only ever narrows. Filters:

| Parameter | Meaning |
|---|---|
| `kind` | `page` (outside a database), `row` (a page inside a database), `database` or `base`. The older `types=page,database` still works and counts rows as pages. |
| `teamspaceId`, `private=1`, `within` | One place: a teamspace; pages outside every teamspace; or a page and everything under it. |
| `createdBy`, `editedBy` | User ids. `editedBy` is the last editor, or the creator when nobody has edited since. |
| `after`, `before` | ISO instants bounding the last edit (`before` is exclusive). |
| `titleOnly`, `favorites`, `shared` | `1` to search titles only, only the caller's favourites, only pages shared with the caller by name that someone else created. |
| `sort` | `relevance` (default), `edited`, `created`. |
| `typos=1` | With few results, add titles that match despite a typo (`similar: true`). |
| `counts=1` | Also return `counts: { all, page, row, database, base, capped }`, the caller's matches per kind ignoring `kind`, from at most 100 matches (`capped` when there were more). |

With no `q`, a request that sets at least one filter lists the matching pages, most recently
edited first (quick find's filtered view); with neither it returns nothing. Hits carry `row`,
`lastEditedBy` and `createdAt` besides the title, icon, snippet and breadcrumb `path`.

`GET /api/search/home` returns `{ recent, favorites }` for quick find's opening list: the
caller's most recent page visits (newest first) and favourites, only pages they can still open,
each with its breadcrumb and the facts the filters check (`favorite`, `shared`, `row`, editors),
so the client narrows them without another request.

The search screen (`/w/<slug>/search`) reads the same filters from its address (`type`,
`teamspaceId` | `private` | `within`, `createdBy`, `editedBy`, `edited=today|week|month|year|custom`
with `from`/`to` days, `titleOnly`, `favorites`, `shared`, `sort`), so quick find's "See all
results" carries every filter over.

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

## Opening a database

`GET /api/databases/:id/open` returns what a first paint needs in one request: `{ database,
level, viewId, result, chart, dateWindow, users, pages, files }`. `database` is the same as
`GET /api/databases/:id`, `result` is the first page of rows for one view (`?view=`, or else
the default view), and `users`, `pages` and `files` are what those rows name. A chart view has
`chart` in place of `result`; dashboards and forms have neither. Pass `timezone`, and `from` and
`to` (ISO times) for the dates a calendar or timeline shows; `dateWindow` says what was used.

## Data operations

`POST /api/databases/:id/operations/preview` with `{ "spec": … }` returns `{ preview: { totals,
sample, warnings } }` without writing anything. `POST …/operations/runs` with `{ "spec" }` or
`{ "operationId" }` starts a run and does its first step; `POST …/runs/:runId` with
`{ "action": "step" | "background" | "revert" }` continues it, hands the rest to the queue, or
undoes it (call `revert` until `done` is true). `GET/POST …/operations` lists and saves named
operations (`{ "name", "spec" }`). See [data-operations.md](data-operations.md) for the spec.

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

## AI

Only where AI is on for the workspace (see [ai.md](ai.md)). Requests signed with a personal
token also need **Agent API and MCP** switched on in Settings → AI; a token can never do more
than its owner could do in the app.

```
POST   /api/ai/v1/responses                 run Easel Agent or a custom agent (JSON, or SSE with stream: true)
GET    /api/ai/v1/agents                    the custom agents the caller can run
POST   /api/mcp                             Easel as an MCP server (JSON-RPC over HTTP)

GET    /api/ai/status                       what AI can do for the caller
POST   /api/ai/threads/:id|new/messages     send a message, stream the reply       GET /api/ai/threads
POST   /api/ai/write                        writing tools (stream)                 POST /api/ai/image
POST   /api/ai/autofill                     fill AI properties                     POST /api/ai/formula
GET/POST /api/ai/agents                     GET/PATCH/DELETE /api/ai/agents/:id     POST /api/ai/agents/:id/run
POST   /api/ai/hooks/:token                 a custom agent's webhook trigger (no session; the token is the secret)
GET/POST /api/ai/skills                     GET/POST /api/ai/connections
GET/PATCH /api/workspace/ai                 GET /api/workspace/ai/usage  /activity  (admin)
```

### Running an agent from your own code

```bash
curl https://easel.example.com/api/ai/v1/responses \
  -H "Authorization: Bearer easel_…" -H "content-type: application/json" \
  -d '{"input": "Summarise what changed in the Launch teamspace this week"}'
```

| Field | |
|---|---|
| `input` | what to ask or tell the agent (required) |
| `agent` | a custom agent's id; leave out for Easel Agent |
| `thread` | continue this conversation; leave out to start one |
| `model` | one of the models the workspace offers; leave out for the default |
| `mode` | `ask` (default) or `research` |
| `page` | a page the request is about |
| `timeZone` | an IANA time zone such as `Europe/London`, so “today” and “this week” mean the caller's day; anything that isn't a real zone is ignored and the agent uses UTC |
| `stream` | `true` for `text/event-stream`; default `false` |

The reply is `{ thread, run, model, output, sources, artifacts, steps, finish, usage }`. `output`
is markdown; `sources` are the pages and links it cited by number; `artifacts` are the pages,
databases and rows it made; `usage.costMicros` is what the run cost in millionths of a dollar.
Pass `thread` back to continue. The conversation also appears in the token owner's history in
the app, so a person can pick it up where your code left off.

With `stream: true` each `data:` line is one event: `text` (a piece of the answer), `tool` (a
step starting or finishing), `cite`, `artifact`, `meta` (ids and the model), and a final `done`
with the usage, or `error`. The agent needs a token with the `write` scope, because it may
change the workspace.

### MCP

`POST /api/mcp` speaks the Model Context Protocol over HTTP, so Claude, ChatGPT, Cursor or an
agent of your own can read and write the workspace. Point the client at
`https://<your domain>/api/mcp` with the header `Authorization: Bearer easel_…`.

It offers the same tools Easel Agent uses (search, read a page, list pages, query a database,
read comments and history, create and edit pages, create databases, add and update rows), each
checked against the token owner's permissions and the workspace's AI permissions. A token
without the `write` scope gets the read-only tools. Nothing here runs a model, so the server
itself costs no tokens; changes made through it are listed in Settings → AI → Activity.

In Easel Desktop, the workspace menu's **Connect your agent** walks through it: pick Claude Code,
Claude Desktop, Codex, Cursor or Grok, create a personal key, paste the ready-made config and test
the connection. The key is shown once and is listed (and revocable) in Settings → Developer.

The server is stateless: every call is one request, there is no session and no server-sent
stream (`GET` answers 405, which the transport allows).

## Rate limits

| Endpoint | Limit |
|---|---|
| `POST /f/:token/submit` (anonymous) | 10 per minute per IP |
| `GET /api/search` | 120 per minute per user |
| `POST /api/files/presign` | 120 per minute per user |
| `GET /api/bookmark` | 60 per minute per user |
| `GET /api/places` | 30 per minute per user |
| `POST /api/mcp` | 240 per minute per user |
| `POST /api/ai/autofill` | 30 per minute per user |
| `POST /api/ai/formula` | 20 per minute per user |
| `POST /api/ai/hooks/:token` | per agent, see docs/ai.md |


## Webhooks

Admins add outgoing webhooks in Settings → Connections. Easel POSTs JSON
`{ id, type, createdAt, workspaceId, data }` for the events a webhook subscribes to:
`page.created`, `page.updated` (rename, move, restore, lock, icon, cover), `page.deleted`
(moved to trash or deleted), `row.created`, `row.updated`, `comment.created`. Only pages in
open or closed teamspaces are sent; private pages never are. Content edits made in the editor
do not fire `page.updated`. "Send test" sends a `ping`.

Headers: `x-easel-event`, `x-easel-delivery`, and `x-easel-signature: t=<unix seconds>,v1=<hex>`
where `v1` is HMAC-SHA256 of `"<t>.<raw body>"` with the webhook's signing secret. URLs must be
public https addresses; redirects are not followed and requests time out after 8 seconds.

## Workspace policy

`PATCH /api/workspace/policy` (admin) sets, and the server enforces: `publishing`
(`members` | `admins` | `off`; `off` also takes existing public pages and public links offline),
`allowSearchIndexing`, `guestInvites` (`members` | `admins` | `off`), `exports`
(`members` = anyone who can view | `admins`), `teamspaceCreation` (`members` | `admins`),
`defaultTeamspaceIds` (new members from Discord or invite links join these), `allowJoinLinks`,
`allowPasswordSignup`.
