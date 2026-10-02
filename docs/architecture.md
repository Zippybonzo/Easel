# Architecture

Easel is one Cloudflare Worker. Next.js (App Router) is compiled by `@opennextjs/cloudflare`
into `.open-next/worker.js`; `worker/index.ts` re-exports that fetch handler and adds the
queue consumer, the cron handler, and the Durable Object classes, so there is no HTTP hop
between the app and its realtime layer.

```
Browser ──HTTP──▶ Worker (Next.js app + REST API)
   │                 ├─ D1        relational store, FTS5 search
   │                 ├─ R2        files and image variants
   │                 ├─ KV        sessions, notification digests
   │                 ├─ Cache API external-fetch caches (OpenGraph, geocoding), ISR reads
   │                 ├─ Queues    indexing, recompute, file processing, notifications
   │                 └─ Cron      trash purge, version compaction, role resync
   └──WebSocket──▶ PageDocument Durable Object (one per page, Yjs)
                 ▶ WorkspacePresence Durable Object (one, who is online)
                 ▶ RateLimiter Durable Object (shared counters, unauthenticated routes)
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
(`updates(seq, bytes, ts, user_id)`), compacted to a single state vector every 50 updates or
256 KB and whenever a snapshot is written, and mirrored to D1 two seconds after the last edit
(at least every ten seconds while edits keep arriving): BlockNote JSON into
`page_documents.snapshot_json`, derived text into `plain_text`, and block references into
`page_block_index`. The DO remembers hashes of what it last wrote, so the block index rewrite,
reminder statements and `index_page` job are skipped when an edit didn't change them.
Read-only clients have their update messages dropped by the DO rather than being trusted to
behave.

Durable Objects are billed by memory held over wall-clock time, so both classes are built to
stop holding anything. Keepalive pings are answered by `setWebSocketAutoResponse`, which never
wakes the object. Editor clients skip y-protocols' 15-second awareness renewal while nobody
else is on the page (it exists so peers do not time the state out) and re-announce their state
when a peer appears, so an idle tab sends only those pings and the page's object stays
hibernated instead of waking four times a minute. `PageDocument` releases its `Y.Doc` once the
last socket closes and the snapshot is durable, keeps one pending snapshot alarm rather than
re-arming per keystroke (the alarm pushes itself back while typing continues), and
holds `locked` in memory instead of reading storage per message. Cursor and selection
awareness is relayed between sockets without loading the document and without a server-side
awareness timer, so an open tab doesn't keep the object awake; clients coalesce their own
awareness updates to one per 100ms and time out silent peers themselves. `WorkspacePresence`
derives its whole state from socket attachments, so it carries no per-user memory and survives
eviction intact. Tight compaction is what makes waking cheap: a rehydrate replays one blob.

The worker entry (`worker/index.ts`) handles socket upgrades, queue batches and cron outside
Next.js. Each runs inside `runWithEnv` (`src/server/cf.ts`), an `AsyncLocalStorage` scope that
carries that invocation's env and execution context, so concurrent handlers in one isolate
never see each other's bindings.

## Computed values

Formula and rollup results are persisted in `property_values` like any other value. A write
to a property enqueues `recompute` for the properties that depend on it, using the dependency
graph stored in `databases.dep_graph_json`. Formulas that call `now()` or `today()` are also
recomputed hourly. The client evaluates the same formula code optimistically so edits feel
instant.

## Form sections and routing

A form is a BlockNote document. A `section` block is a divider: the blocks after it, up to the
next divider, are one section, so a document with no divider is a single-page form. Each
divider carries the routing for the section it opens — an ordered list of rules matched against
the answers so far, first match wins, falling back to a default target. A target is the next
section, a named section, or the end of the form.

`src/forms/sections.ts` holds that logic with no React and no server import, so the builder,
the public runtime and `submitForm` all route identically. The endpoint does not trust a
client-supplied path: it replays the routing over the submitted answers with `visitedSections`
and only validates and stores the questions in the sections that walk reaches, which is what
keeps a required question in a skipped section from blocking a submission. The replay carries a
visited set, so a form whose rules loop back on themselves terminates.

## Caching and invalidation

KV writes are the scarcest quota here, so each cache sits in the cheapest tier that is still
correct for it. `cache/local` is an isolate-scope Map (free, single-flighted, bounded) kept on
`globalThis`, so the Worker entry's copy of `src/server` (sockets, queue, cron) and the Next.js
bundle's copy read and invalidate the same entries; `cache/edge` is the colo-local Cache API
(free, unmetered); KV is reserved for state that must be readable from any colo.

| Cache | Where | Invalidated by |
|---|---|---|
| Session | `sess:<id>` in KV, fronted by a 60s isolate cache (not renewed on hits) | logout, role change, user disabled |
| Page → workspace | `pws:<page>` in the isolate, 60s | TTL (a page never changes workspace) |
| Inline file redirect | browser, 5 min private / 1 h published, inside the presigned URL's lifetime | expiry only |
| Permission | `perm:<user>:<page>` in the isolate, 30s | TTL, plus `bumpPermissionVersion` locally on share, move, role change |
| Sidebar | not cached — read from D1 | n/a |
| OpenGraph | `og:<url>` in the Cache API, 24h | expiry only |
| Geocoding | `places:<query>` in the Cache API, 24h | expiry only |
| Next.js ISR | R2, fronted by the Cache API | Next.js revalidation |

Rate limits are counters, not caches. Authenticated guards (`search`, `presign`, `bookmark`,
`places`) use an isolate-local fixed window: exact per isolate, approximate globally, free.
The unauthenticated form endpoint uses the shared `RateLimiter` Durable Object, which keeps
counters in memory only and lets itself be evicted between bursts.

## Measuring

Set `EASEL_PERF_LOG=1` in `.dev.vars` and run the preview. Each request then logs one `[perf]`
JSON line (D1 statements and batches, rows read and written, KV reads and writes, Durable
Object calls, the most frequent SQL) once its body and `waitUntil` work have finished, and the
Durable Objects log `[perf-do]` lines for wakes, messages, alarms, compactions and snapshot
writes. Unset, production pays one string comparison per request.
