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
