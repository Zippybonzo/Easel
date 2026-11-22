# Permissions

Levels, lowest to highest: `none`, `view`, `comment`, `edit`, `full`. Only `full` can share.

Resolution stops at the first rule that produces a level. The pure function is
`computePermission` in `src/server/permissions/compute.ts`, which the database-backed
resolver feeds; every row below is covered by `tests/unit/permissions.test.ts`.

| # | Rule | Result |
|---|---|---|
| 1 | An explicit `page_shares` row for this user | that role, overriding everything below |
| 2 | `guest` | only what is shared with them explicitly or workspace-wide; otherwise `none` |
| 3 | Page under `workspace_private`, or any sub-page, database or row beneath one | `full` for the creator of the private root page, `none` for everyone else, workspace owners and admins included |
| 4 | Workspace `owner` | `full` everywhere else |
| 5 | Workspace `admin` | `full`, unless the page is in a private teamspace and the workspace setting *Admins can open private teamspaces* is off — then their teamspace membership, or `none` |
| 6 | Teamspace membership | owner→`full`, editor→`edit`, commenter→`comment`, viewer→`view` |
| 7 | Non-member, `open` teamspace | the teamspace's default role |
| 8 | Non-member, `closed` teamspace | `view` |
| 9 | Non-member, `private` teamspace | `none` |
| 10 | `page_shares` with `subject_type = 'everyone'` | that role, combined with the above by taking the highest |
| 11 | Published page, no other rule matched | `view`, including for signed-out visitors |

Private means private: a workspace owner or admin can't open, search, export or see activity
from someone else's private pages unless that page (or a parent) is shared with them, the same
as any member. Everything that lists pages goes through `computePermission`, so search, Home,
Updates, Trash and workspace exports all follow this rule. Notifications, inbox snippets and the
guest list do too: nobody is told about, or shown the title of, a page they can't open. Moving a
page into your Private makes you its private owner.

An AI agent's own page (`parent_type = 'agent'`: its personality and memory) is neither private nor
in a teamspace, so it follows the ordinary rows above. It is made with these shares: the creator of
a custom agent at `full`, a workspace-visible agent or Easel Agent shared with everyone at `view`,
and nothing else for a private agent. Owners and admins therefore open every agent's page by role,
a private agent's included, exactly as they open any page that isn't someone's Private page. People
with edit access edit it like any page; the share dialog changes who may read it.

Access requests go to the people closest to the page who have `full` on it: anyone it's shared
with at `full`, the creators of it and its parents, and its teamspace's owners. Workspace owners
and admins are asked only when none of those can approve. A private page's request reaches only
its private owner and anyone shared `full`. Someone who can't open the page is never asked, and
the requester never learns the page's title.

A page in Trash is read-only for everyone until it's restored: the page API returns 409 for
writes, editors that were already open lock straight away, and new connections open read-only.

A page-level share with `subject_type = 'teamspace'` replaces what that teamspace would
otherwise grant on this page, which is how "restrict access" works without removing anyone
from the teamspace.

## Restricted pages, databases, rows and bases

Share → *Restrict to people added* limits a page (or a database, a database row, a base) and
everything beneath it to the people added to it by name. It is stored as a share with
`subject_type = 'restricted'` (subject id `""`), so it is inherited like any share. Its role is
what everyone else gets:

| Mode | Stored role | Everyone not added |
|---|---|---|
| Hidden from others | `none` | can't find or open it: not in the sidebar, search, a database view, a count or an export. Workspace owners and admins included, as with private pages |
| Others can only view | `comment` | reads it, comments and suggests edits, at most; an editor's teamspace role is capped |

"Added" means a `user` share given on the restricted page itself or on a page between it and
this one. A share inherited from *above* the restriction (someone invited to the parent) does
not open a restricted child: that is the point of restricting it. `computePermission` decides
this with the page's ancestry, which the resolver only fetches when a restriction is inherited
and the viewer's share came from a different page. The rule applies before everything else in
the table at the top except the person's own share.

Whoever restricts a page is added with full access first, and a restricted page always keeps
at least one person added with full access: removing or downgrading the last one is refused
(409), since nobody else could ever change it again. A published restricted page is still
readable at its public address: publishing is its own, explicit choice.

**Database rows.** A row is a page, so restricting one is the row's Share menu. A row restricted
on itself leaves `queryRows` for anyone not added (`HIDDEN_ROW_SQL`), so it is gone from every
view, count, group, aggregate and the row API; rows come back with `restricted: { mode, member,
people }`, which draws the lock beside the title. Writes check the row's own permission: the
values route by resolving the row, the bulk, bulk-update and delete routes with
`requireRowsEditable` (a filter-based bulk edit skips protected rows). A live update for a
hidden row is sent to the database's room as a `resync`, never with its values.

### Restricted records

Base records live in the base's own storage, so their rule lives in the main database:
`record_restrictions (base_id, table_id, record_id, mode, members_json)`. `openBase` loads the
base's rules once for the person opening it (`recordScopeFor`), and `whereClause` (every read,
count, group, aggregate, search and selection) leaves out the records hidden from them; a
selection (bulk edit, bulk delete) also leaves out the ones they may only view, and
`updateRecords` refuses them by id. System paths (automations, syncs) see every record but still
know the rules, so a write to a hidden record publishes a `resync` rather than its values. Only
the people added to a record can change who is; whoever restricts it is always one of them.
Rules outlive a deleted record (record ids are never reused), so restoring it keeps them.

**Many at once.** Select rows in a database (or records in a base) and pick *Restrict access…*
from the bulk bar's ••• menu (a base's selection bar has *Restrict*), or right-click a row. The
dialog (`src/ui/restrict/restrict-dialog.tsx`) sets one access for all of them: the people named
become exactly the people added to each, and whoever applies it stays on. For rows it takes full
access to every one (`POST /api/databases/:id/rows/access`); for records, edit access to the
base and being on any record that is already restricted, all or nothing
(`PUT /api/bases/:id/tables/:tableId/records/access`).

What isn't covered yet: a relation, lookup or rollup that points at a restricted row or record
can still show its title or value to someone who isn't added, and a published base app shows
whatever its pages expose.

## Teamspace membership

Workspace owners and admins, and a teamspace's own owners, manage it: settings, access,
roles and removal (`canManageTeamspace` in `src/server/permissions/teamspace-rules.ts`). When a
teamspace's "Who can add members" is "Owners and editors", its editors may add people who are
not yet members, never as owners, and may not change existing members. Anyone may leave, but a
teamspace keeps at least one owner while it has other members (workspace admins are exempt).
`POST /api/teamspaces/:id/join` adds the caller with the default role to an open teamspace
(admins can join any), notifies the owners of a closed one (rate limited), and 404s on a private
one the caller cannot see. Guests can never join. Discord role grants are unchanged.

## Inheritance

Children inherit their parent's shares. On every share change a `materialise_shares` job walks
the subtree in batches of 500 and writes `inherited = 1` rows, so a read is a single lookup
rather than a walk up the tree. Inherited rows are replaced wholesale, never merged, so
removing a share at the top removes it below.

## Caching

Results are cached in the Worker isolate at `perm:<userId>:<pageId>` for 30 seconds
(`src/server/cache/local.ts`), single-flighted so a page full of permission checks collapses
into one query burst per key. This used to live in KV behind a version counter, which cost two
reads and a write per check; the TTL was already the real staleness bound, so the local tier is
both cheaper and fresher. `bumpPermissionVersion` — called on share changes, moves, role
changes and teamspace membership changes — drops the entries immediately in the isolate that
made the change; other isolates converge within the TTL.

## WebSockets

`/ws/:pageId` resolves the level in the Worker before the upgrade and passes it to the Durable
Object in `x-easel-role`. The DO drops Yjs update messages from anyone below `edit`, and from
everyone when `pages.locked = 1`, so a client cannot write by skipping the UI.
