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
   └──WebSocket──▶ PageDocument Durable Object (one per page, Yjs; also one per shared room)
                 ▶ WorkspacePresence Durable Object (one, who is online, "pages changed" signals)
                 ▶ RateLimiter Durable Object (shared counters, unauthenticated routes)
                 ▶ ChatRoom Durable Object (one per chat room, only while 2+ people are in it)
                 ▶ MailStream Durable Object (one per member, live Mail updates, hibernating)
   └──WS────────▶ ChatHub Durable Object (one per workspace, chat unreads while 2+ are live)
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

`PageDocument` owns the Yjs document. Updates are applied and relayed to peers the moment they
arrive, and logged to the Durable Object's own SQLite (`updates(seq, bytes, ts, user_id)`) a
burst at a time: the first update after a quiet second is written at once, the rest of the burst
is held in memory and written as one merged row a second later (sooner past 64 KB or when a
different editor starts typing; on close, on the snapshot alarm and before a blank document is
refused, anything held is flushed). `seq` is numbered by the object rather than AUTOINCREMENT, so
an insert costs one row, not two. The log is compacted to a single state vector every 50 updates
or 256 KB and whenever a snapshot is written, and mirrored to D1 two seconds after the last edit
(at least every ten seconds while edits keep arriving): BlockNote JSON into
`page_documents.snapshot_json`, derived text into `plain_text`, and block references into
`page_block_index`. The DO remembers hashes of what it last wrote, so the block index rewrite,
reminder statements and `index_page` job are skipped when an edit didn't change them.
Read-only clients have their update messages dropped by the DO rather than being trusted to
behave.

Durable Objects are billed for requests, for duration while an object can't hibernate, and for
SQLite rows read and written, so both classes are built to stop holding anything and to write
as few rows as they can. Keepalive pings are answered by `setWebSocketAutoResponse`, which never
wakes the object. Editor clients send no awareness at all while nobody else is on the page and
re-announce their state when a peer appears (see "Durable Object cost" below for the rest of
the client-side rules). `PageDocument` releases its `Y.Doc` once the
last socket closes and the snapshot is durable, keeps one pending snapshot alarm rather than
re-arming per keystroke (the alarm pushes itself back while typing continues), and
holds `locked` in memory instead of reading storage per message. Cursor and selection
awareness is relayed between sockets without loading the document and without a server-side
awareness timer, so an open tab doesn't keep the object awake; clients coalesce their own
awareness updates to one per 100ms and time out silent peers themselves. `WorkspacePresence`
derives its whole state from socket attachments, so it carries no per-user memory and survives
eviction intact. Tight compaction is what makes waking cheap: a rehydrate replays one blob.

### Shared rooms and live data

A database (`db:<databaseId>`) or base (`base:<baseId>`) is a *room*: everyone looking at it
sees who else is there, where their pointer and selection are, and changes landing as they are
committed. Rooms reuse `PageDocument` in a relay-only mode (`/ws/room/<roomId>` → the object
named `room:<roomId>` → `/room`), so there is no new Durable Object class. A room object loads
no document, runs no timer or alarm, and hibernates between messages. The Worker checks access
before forwarding the upgrade (`src/server/collab/rooms.ts`): both kinds are pages, so both need
view permission on that page id (`admitPageSocket`); the object re-checks workspace membership
every five minutes.
Read-only viewers may join and show a cursor, since presence is not a write.

Three kinds of traffic cross a room socket:

* **Awareness** (cursors, selections, who is here): the same Yjs awareness protocol and client
  rules as page cursors, written once in `src/collab/room-client.ts`. The client API is
  `useRoom(roomId)` in `src/collab/room.ts`.
* **Ephemeral events** (`room.broadcast`): relayed byte for byte to the other sockets. Only for
  things that do not matter if missed.
* **Data deltas** (`room.onData`): *server-authored*. After a write commits, the code that wrote
  it calls `publishRoomDelta` (`src/server/collab/publish.ts`); the object stamps a per-room
  `seq` plus an `epoch` (fresh each wake, because the counter restarts after hibernation) and
  relays it. Clients never accept data from another client: a forged data message is ignored.
  Peers apply a delta in place (the database store re-uses its own filter and sort code to place
  a new row), drop the echo of their own write (the writer's client id travels in the
  `x-easel-room` request header), never overwrite a cell the local user is changing, and fall
  back to one quiet refetch only on a `resync` delta, a `seq` gap inside one epoch, a reconnect,
  or a change they cannot place with certainty (a grouped view, a search, aggregations).
  Mass writes (imports, more than 200 rows) publish a single `resync`. Computed values arrive
  as later upserts from the recompute job.

*Occupancy* keeps publishing free when nobody is there. A room object writes
`room_occupancy(room_id, since)` to D1 when its first socket joins and deletes the row when its
last socket leaves, and re-asserts it at most every ten minutes while sockets exist (which
heals a lost row). `publishRoomDelta` reads that row through a 30s ("occupied") / 3s ("empty")
isolate cache and returns without touching the object when the room is empty, so a write with
nobody listening costs at most one cached D1 read. If a publish ever reaches an object with no
sockets, the object deletes the stale row. A client that joins an empty room refetches once
(only if it loaded before its socket connected), so the empty-room window loses nothing.

### Live sidebar

Page mutations (`createPage`, `updatePage` title and icon, `movePage`, `reorderPages`,
`archivePage`, `deletePagePermanently`, duplicates) call `notifyPagesChanged`, which coalesces
over 250ms in the isolate and posts one content-free `{ids, parents}` message to
`WorkspacePresence`. The object fans it out to its sockets and keeps nothing. Each client folds
bursts (300ms trailing debounce, 1.5s ceiling, nothing while the tab is hidden) and refetches
through the normal permission-checked endpoints (`/api/sidebar`, `/children`, the open page's
summary and breadcrumbs), so a private page's title never reaches someone who cannot read it;
only its id does. Rows inside a database do not signal. Guests have no workspace socket and do
not get the live sidebar.

The worker entry (`worker/index.ts`) handles socket upgrades, queue batches and cron outside
Next.js. Each runs inside `runWithEnv` (`src/server/cf.ts`), an `AsyncLocalStorage` scope that
carries that invocation's env and execution context, so concurrent handlers in one isolate
never see each other's bindings.

### Without WebSockets

Some networks (corporate proxies, a few antivirus suites) block WebSocket upgrades outright. The
client notices when two page sockets in a row never open (or open but never finish syncing),
then opens a probe socket to `/collab/probe`, which the Worker answers itself with an echo and
never touches an object. If the probe also fails while a plain fetch to the page succeeds, the
browser is marked blocked in `localStorage` (`easel:ws-blocked`, six hours, shared by every tab)
and pages, rooms and the workspace socket switch to HTTP. A blocked browser re-probes at most
every ten minutes and switches every tab back once a probe gets through (`src/lib/ws-health.ts`).

Pages talk to `POST /collab/page/<id>` with a small binary frame (`src/lib/collab-http.ts`): the
client's state vector, any unsent update, its awareness and a flag saying whether it wants the
object. The Worker reads the page's state in one D1 batch (workspace status, lock, whether a
socket is on the page, how many other HTTP clients are present, a revision) and decides:

- **Alone.** Nobody else is on the page, so the object is left asleep. Edits are saved by the
  Worker itself (`src/server/collab/http-save.ts`): the update is appended to
  `page_http_updates`, and the snapshot, plain text, block index, reminders, versions and
  `index_page` job are derived the same way the object derives them. The Worker never writes
  `yjs_state`; when the object next loads it merges the pending rows and deletes them in the
  same batch as its next snapshot, so the two writers never race. A page with no `yjs_state`
  yet is seeded once through the object. Polls that bring nothing and find an unchanged
  revision return without touching the document.
- **Someone else is here** (a socket, or another HTTP client seen in the last 150s). Edits and
  the occasional full sync go through the object's `/http-sync`, which applies the update,
  relays it to sockets, returns the diff and other people's cursors, and remembers the HTTP
  client for 90s so it keeps the document loaded only while someone is actually syncing.

Cadence (`src/editor/collab/http-sync.ts`):

| State | Saves | Polls |
|---|---|---|
| Alone | 4s after typing stops, at least every 20s while it doesn't | Worker only, every 30s (120s once idle) |
| Collaborating, active in the last 30s | 0.8s debounce, 2.5s max | object every 4s |
| Collaborating, quiet up to 3 min | same | object every 12s |
| Collaborating, quieter | same | Worker-only revision check every 20s, an object sync at least once a minute |
| Collaborating, idle | same | Worker only, every 60s |
| Hidden | unsaved edits sent at once | nothing |

A presence heartbeat goes to `http_presence` every 50s (the first ~20s in, so hover-prefetched
connections leave nothing behind), and closing the tab sends a keepalive goodbye with anything
unsaved. Two people collaborating over HTTP see each other's edits within a few seconds and each
other's cursors at the object poll rate.

Rooms poll `POST /collab/room/<id>` every 15s (60s idle) for a revision in `room_revs`, bumped by
`publishRoomDelta` only when an HTTP listener is present, and refetch on change. The workspace
socket is skipped and the sidebar refreshes when the tab becomes visible. Live room cursors and
workspace presence are not available over HTTP.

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
| Scripts, styles and fonts (`/_next/static/*`) | the browser and Cloudflare's edge, a year, `immutable` (`public/_headers`) | a new build names changed files afresh |

Rate limits are counters, not caches. Authenticated guards (`search`, `presign`, `bookmark`,
`places`) use an isolate-local fixed window: exact per isolate, approximate globally, free.
The unauthenticated form endpoint uses the shared `RateLimiter` Durable Object, which keeps
counters in memory only and lets itself be evicted between bursts.

## Durable Object cost

Three meters matter: requests (inbound WebSocket messages count 1 in 20), duration (128 MB ×
the seconds an object is handling something or can't hibernate; an idle object that can
hibernate is not billed), and SQLite rows written (deletes and alarms included). Measured on a
real build with `EASEL_PERF_LOG=1` (which logs per-handler rows, alarms and D1 calls), typing was
the biggest cost and it was rows, not wakes: each keystroke is one Yjs update and used to write
about 3.3 rows. Idle tabs, awareness and scrolling already cost close to nothing. Every inbound
WebSocket message (other than the auto-answered `"ping"`), alarm and `fetch` still wakes an
object, so the rules below keep idle-but-open tabs quiet as well.

| Source | Rule | Where |
|---|---|---|
| Keepalive | `"ping"` every 30s, answered by `setWebSocketAutoResponse` without waking the object. Kept while hidden: it is free, and an idle connection dropped by the edge would cost a reconnect. | `provider.ts`, `providers.tsx` |
| Awareness while alone | Nothing is sent (cursor moves, renewals, removals). When a peer appears — `added`, or a known peer coming back as `updated` — the client re-announces its current state, null included, so a stale copy held by the object is cleared. | `EaselProvider.onAwarenessUpdate` / `onAwarenessChange` |
| Awareness renewal | y-protocols' 3s check (15s renewal, 30s peer timeout) is replaced: unchanged state renews every `AWARENESS_RENEW_MS` = 60s, only while a peer is present; silent peers are dropped locally after `AWARENESS_PEER_TIMEOUT_MS` = 150s, and that timeout is not broadcast. | `EaselProvider.checkAwareness` |
| Hidden tab | After `HIDDEN_PARK_MS` = 15s hidden the local state is withdrawn (one removal message, only if a peer is present) and restored on `visibilitychange`. The socket stays open: a hibernated socket costs nothing, while closing and reopening would cost two wakes and a document load. | `EaselProvider.park` / `unpark` |
| Idle tab | After `IDLE_PARK_MS` = 5 min without pointer, key, wheel, touch or focus input, the same withdrawal; any input restores it. | same |
| Cursor bursts | Coalesced to one message per 100ms. This affects request count, not duration — the object is resident anyway while someone is moving. | `AWARENESS_DELAY_MS` |
| Presence navigation | Announced 1.5s after navigation settles (`PRESENCE_NAVIGATE_DEBOUNCE_MS`) and only when the page id changes, so view switches and quick hops cost nothing. | `providers.tsx` |
| Update log | Written a burst at a time: the first update after a quiet second at once, the rest merged into one row a second later (64 KB or a change of editor writes sooner). Rows numbered by the object, so no `sqlite_sequence` write. About 86% fewer rows while typing. The held-update timer keeps the object resident for the burst, a deliberate trade of a little duration for most of the rows. | `PageDocument.persistUpdate` / `flushHeld` |
| Agent edits | A paced agent edit on a page someone is watching writes one snapshot when the agent takes its cursor off the page, not one per step (and one `index_page` job, not one per step); an unwatched edit still saves at once. | `PageDocument` `/agent-presence` |
| Snapshot alarm | 2s after the last edit, at most 10s while edits continue; a session that ends while the alarm is pending writes its snapshot on close and deletes the alarm instead of being woken again. | `PageDocument.webSocketClose` / `alarm` |
| Room socket (cursors, selection) | Awareness follows the page rules above: nothing while alone, one message per 100ms, 60s renewal with a peer present, parked after 15s hidden / 5 min idle, slow peer timeout. One message on connect even alone (it is how the first peer sees you). Pointer movement is the same cursor, so ten moves a second is ten messages at most while a peer is present and none while alone. | `RoomClient` |
| Room occupancy | Two D1 writes per room session (first join, last leave) from the object, plus at most one re-assert per ten minutes while sockets exist. Writers read it through a 30s/3s isolate cache. | `PageDocument.setOccupied`, `publish.ts` |
| Data delta publish | Costs a Durable Object `fetch` only while the room is occupied, when the object is resident anyway. An unoccupied room costs no wake. The writer's own tab does not receive its echo. | `publishRoomDelta` |
| Room ping | Same auto-answered `"ping"` every 30s. | `RoomClient` |
| Pages-changed signal | One `WorkspacePresence` wake per coalesced burst of page mutations (250ms window), sent to every workspace socket. No state kept. | `notifyPagesChanged` |
| HTTP fallback, alone | Worker and D1 only: no object request or duration at all. A save is one D1 batch plus the derived writes; an empty poll is one D1 batch. | `soloSync` |
| HTTP fallback, collaborating | Object requests at the adaptive cadence above, falling to a Worker-only revision check and at most one object sync a minute when quiet, and none while hidden or idle. The object keeps the document only while an HTTP client synced in the last 90s. | `HttpSync.plan`, `PageDocument.httpSync` |
| Page occupancy | Two D1 writes per page session (first socket, last close), written alongside the document load so an HTTP saver stops when a socket arrives. Never re-asserted. | `PageDocument` |
| Chat room socket | Opened only while presence shows someone else in the same room; on your own, chat is plain HTTP and no object wakes. Typing relayed at most every 2.5s; `"ping"` auto-answered. Two D1 writes per room session (`room_occupancy`, first socket and last close). | `ChatRoom`, `src/ui/chat/realtime.ts` |
| Chat unreads | One hibernatable WebSocket per browser, only while someone else is online in the workspace; a write tells only members with a stream (`chat_live`) and nobody when fewer than two are live. Without WebSockets, a room polls only fast (3s) while another person is there. | `ChatHub`, `src/server/chat/realtime.ts`, [chat.md](chat.md) |
| Mail live updates | A hibernatable socket per open Mail tab, `"ping"` auto-answered, let go after 5 min hidden. Two D1 writes per session (`room_occupancy` `mail:<ws>:<user>`, first socket and last close). A publish reads that row (30s/3s cache) and wakes the object only while a tab is connected, for a few ms. No timers, alarms or streams. | `MailStream`, `src/server/mail/stream.ts`, [mail.md](mail.md) |
| Rate limiter | Memory-only, pruned lazily on the request path; no prune alarm (it used to wake each limiter shard every minute while any bucket lived). | `rate-limiter.ts` |

Rough effect for one page open in two idle visible tabs: before, each tab renewed every 15s,
so the page's object was woken every ~7.5s and never hibernated (~100% resident). Now each tab
renews every 60s (~30% resident with the 10s grace) for at most five idle minutes, then nothing;
hidden tabs go quiet after 15s. A single tab, or tabs of a user alone on a page, send nothing.

Behaviour that follows from this: a collaborator's cursor disappears when their tab has been
hidden for 15s or idle for five minutes and returns on their next input; a peer whose tab dies
without closing its socket cleanly lingers for up to 150s (clean closes and navigation remove it
at once). Clients from before this change still renew every 15s and drop silent peers after
30s, so during a rollout an old client may hide a new client's idle cursor early.

Server-side, comment and bookmark broadcasts call `/broadcast` on the page object; they follow a
user action on a page whose object is usually already resident, so they are left as is.

## Measuring

Set `EASEL_PERF_LOG=1` in `.dev.vars` and run the preview. Each request then logs one `[perf]`
JSON line (D1 statements and batches, rows read and written, KV reads and writes, Durable
Object calls, the most frequent SQL) once its body and `waitUntil` work have finished, and the
Durable Objects log `[perf-do]` lines for wakes, messages, alarms, compactions and snapshot
writes. Unset, production pays one string comparison per request.

## Orphaned file clean-up

The daily cron (`gc_files`, `gc_r2` jobs; code in `apps/web/src/server/files/gc.ts`) keeps R2 from filling with dead files:

- Pending/failed uploads with no references are deleted (existing behaviour).
- Ready uploads that nothing uses for 14 days (no page ref, chat attachment, avatar/banner, backdrop, workspace icon, emoji, sticker or mail draft) are deleted along with their variants. When a feature starts storing file ids, add it to `fileInUse`.
- `gc_r2` walks the `avatars/` and `ws/` prefixes a page at a time and deletes objects older than 2 days that no `files` row or user avatar points at. Other prefixes (mail, desktop releases, the Next.js cache) are never touched.
