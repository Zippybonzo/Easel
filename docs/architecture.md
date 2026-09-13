# Architecture

Easel is one Cloudflare Worker. Next.js (App Router) is compiled by `@opennextjs/cloudflare`
into `.open-next/worker.js`; `worker/index.ts` re-exports that fetch handler and adds the
queue consumer, the cron handler, and the Durable Object classes, so there is no HTTP hop
between the app and its realtime layer.

```
Browser ──HTTP──▶ Worker (Next.js app + REST API)
   │                 ├─ D1        relational store, FTS5 search
   │                 ├─ R2        files and image variants
   │                 ├─ KV        sessions, permission cache, sidebar cache, rate limits
   │                 ├─ Queues    indexing, recompute, file processing, notifications
   │                 └─ Cron      trash purge, version compaction, role resync
   └──WebSocket──▶ PageDocument Durable Object (one per page, Yjs)
                 ▶ WorkspacePresence Durable Object (one, who is online)
```

## Request paths

| Path | What happens |
|---|---|
| `GET /:pageId` | Server component resolves permission, reads `page_documents.snapshot_json`, renders the shell and hydrates the editor. |
| `GET /ws/:pageId` | Session and permission are checked in the Worker, then the request is forwarded to the page's Durable Object with `x-easel-user` / `x-easel-role` headers. |
| `POST /api/databases/:id/query` | Filters compile to SQL against `property_values`; anything SQL cannot express falls back to the same operator definitions in JavaScript. |
| `POST /f/:token/submit` | Rate-limited, Turnstile-checked, validated per property type, then a row is created in one `db.batch`. |

## Write discipline

D1 has no long transactions, so every multi-statement write goes through `db.batch([...])`,
which is atomic. Denormalised columns (`pages.database_id`, `pages.teamspace_id`,
`pages.properties_cache_json`) are written in the same batch as the data they mirror, and
`pnpm db:verify` recomputes them and reports drift.

## Realtime

`PageDocument` owns the Yjs document. Updates are appended to the Durable Object's own SQLite
(`updates(seq, bytes, ts, user_id)`), compacted to a single state vector every 200 updates,
and mirrored to D1 two seconds after the last edit: BlockNote JSON into
`page_documents.snapshot_json`, derived text into `plain_text`, and block references into
`page_block_index`. Read-only clients have their update messages dropped by the DO rather
than being trusted to behave. WebSocket Hibernation keeps idle documents free.

## Computed values

Formula and rollup results are persisted in `property_values` like any other value. A write
to a property enqueues `recompute` for the properties that depend on it, using the dependency
graph stored in `databases.dep_graph_json`. Formulas that call `now()` or `today()` are also
recomputed hourly. The client evaluates the same formula code optimistically so edits feel
instant.

## Caching and invalidation

| Cache | Key | Invalidated by |
|---|---|---|
| Session | `sess:<id>` in KV | logout, role change, user disabled |
| Permission | `perm:<user>:<version>:<page>` in KV, 60s | `bumpPermissionVersion` on share, move, role change |
| Sidebar | `sidebar:<user>:<version>` in KV, 120s | `invalidateSidebar` on create, move, rename, archive |
| OpenGraph | `og:<url>` in KV, 24h | expiry only |
