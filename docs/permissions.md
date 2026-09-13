# Permissions

Levels, lowest to highest: `none`, `view`, `comment`, `edit`, `full`. Only `full` can share.

Resolution stops at the first rule that produces a level. The pure function is
`computePermission` in `src/server/permissions/compute.ts`, which the database-backed
resolver feeds; every row below is covered by `tests/unit/permissions.test.ts`.

| # | Rule | Result |
|---|---|---|
| 1 | An explicit `page_shares` row for this user | that role, overriding everything below |
| 2 | Workspace `owner` | `full` everywhere |
| 3 | Workspace `admin` | `full`, unless the page is in a private teamspace and the workspace setting *Admins can open private teamspaces* is off — then their teamspace membership, or `none` |
| 4 | `guest` | only what is shared with them explicitly or workspace-wide; otherwise `none` |
| 5 | Page under `workspace_private` | `full` for the creator, `none` for everyone else |
| 6 | Teamspace membership | owner→`full`, editor→`edit`, commenter→`comment`, viewer→`view` |
| 7 | Non-member, `open` teamspace | the teamspace's default role |
| 8 | Non-member, `closed` teamspace | `view` |
| 9 | Non-member, `private` teamspace | `none` |
| 10 | `page_shares` with `subject_type = 'everyone'` | that role, combined with the above by taking the highest |
| 11 | Published page, no other rule matched | `view`, including for signed-out visitors |

A page-level share with `subject_type = 'teamspace'` replaces what that teamspace would
otherwise grant on this page, which is how "restrict access" works without removing anyone
from the teamspace.

## Inheritance

Children inherit their parent's shares. On every share change a `materialise_shares` job walks
the subtree in batches of 500 and writes `inherited = 1` rows, so a read is a single lookup
rather than a walk up the tree. Inherited rows are replaced wholesale, never merged, so
removing a share at the top removes it below.

## Caching

Results are cached in KV at `perm:<userId>:<version>:<pageId>` for 60 seconds. Instead of
deleting keys, `bumpPermissionVersion` increments a per-user (or global) counter that is part
of the key, so invalidation is a single write. Share changes, moves, role changes and
teamspace membership changes all bump it.

## WebSockets

`/ws/:pageId` resolves the level in the Worker before the upgrade and passes it to the Durable
Object in `x-easel-role`. The DO drops Yjs update messages from anyone below `edit`, and from
everyone when `pages.locked = 1`, so a client cannot write by skipping the UI.
