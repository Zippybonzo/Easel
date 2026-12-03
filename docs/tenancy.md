# Multi-tenancy

One Easel deployment serves many workspaces. Each workspace is bound to exactly one Discord
server (guild). Everyone signs in with Discord; what they can reach depends on their membership
in each workspace.

## Model

| Thing | Where it lives |
|---|---|
| Identity (Discord id, name, avatar) | `users` — global, one row per account. Discord accounts take their name and avatar from Discord at each sign-in; accounts without Discord (`discord_id` `local:…`) upload their own picture from Account settings (`PUT /api/me/avatar`, a 256px square cropped in the browser, stored in R2 under `avatars/<userId>/<hash>` and served from `/api/avatars/…` to signed-in people only) |
| Membership and role | `workspace_members (workspace_id, user_id)` — `role` is `owner`, `admin`, `member` or `guest`; `status` is `active`, `suspended` or `removed` |
| Workspace | `workspace` — `discord_guild_id` (unique), `status` (`active`, `suspended`, `deleted`), `slug` (unique) |
| Tenant key | `workspace_id` on `teamspaces`, `pages` (every page, database and row), `files`, `activity`, `notifications`, `api_tokens`, `import_jobs`, `job_failures`, `published_pages`, `search_rowmap`; everything else is reached through a page |
| Limits | `workspace_quotas` — storage, per-file size, pages, members, guests, invites per day, exports per day, tokens per user |
| Usage | `workspace_usage_daily` — one row per workspace per day, written by the daily cron in a single statement |
| Platform admins | `PLATFORM_ADMIN_DISCORD_IDS` (comma-separated Discord user ids, break-glass) plus `platform_admins` |
| Audit | `admin_audit_log` — append-only (update and delete abort) |

### Roles

Roles come from Discord and are refreshed at every sign-in and hourly by the bot:

1. The server owner is the workspace **owner**.
2. Anyone with **Manage Server** or **Administrator** is an **admin**.
3. Otherwise the highest [role mapping](#role-mappings) the member holds.
4. With no mappings configured, everyone in the server is a **member**. Once any mapping exists,
   members need a mapped role (as before multi-tenancy).

Workspace admins can still set a role by hand; a manual role survives the sync. Removing someone
in settings is sticky while they stay in the server. Leaving the server suspends only that
workspace's membership. The owner migrated from the single-tenant install keeps owner.

Guests are memberships with `role = 'guest'` created from an invite link. They see only pages
shared with them (capped at edit), never "everyone" shares, teamspaces or presence.

### Access rule

`resolvePagePermission` takes the role from the viewer's **active** membership in the **page's**
workspace. No membership, or a workspace that is not active, means public access only. That one
rule is why an owner or admin of one workspace has nothing in another.

### Requests

Workspaces are created from requests. Requests are only accepted once `MULTI_TENANCY=on`.

**Asking.** "Request a workspace" in the workspace switcher (or on `/welcome`) opens a dialog: a
name, an address suggested from the name and checked as it is typed
(`GET /api/onboarding/slug`), and an optional note on what it is for. Two kinds share the dialog:

- **Invite links** (no Discord). Anyone signed in, including password-only accounts. On approval
  the workspace has no Discord server, the requester becomes its owner (`role_source = 'manual'`,
  `source = 'link'`), and people join with invite links. No Discord call is made.
- **Discord server.** Someone who owns or manages a server adds the Easel bot and picks the server
  (`GET /api/onboarding/guilds` lists each server's state). On approval the server owner becomes
  the workspace owner (a manager becomes an admin) and the member sync starts.

Each person can have three pending requests at a time, and addresses are reserved while a request
is pending. A pending request shows in the switcher and on `/welcome`, where it can be withdrawn.
Both poll `GET /api/onboarding/status` (every 60 s in the app, 15 s on `/welcome`, and when the tab
comes back), so an answer shows up without a reload.

**Reviewing.** Every platform admin (environment list and `platform_admins`, not banned, not the
requester) gets an in-app notification. They can approve (one click, default limits) or decline
(a reason the requester sees) from the Inbox, or from `/admin/requests`, which also offers
"Approve with changes" (name, address, limits). The admin entry in the switcher shows the number
waiting.

- Approving claims the request with a conditional update (`status = 'pending'`) before creating
  anything, so two admins at once, or a withdrawal at the same moment, produce exactly one outcome;
  the loser is told who got there first. If creating the workspace then fails (the address was
  taken meanwhile), the claim is released and the request stays pending.
- When a request is answered or withdrawn, every admin's notification about it is marked read.
- The requester gets `workspace_approved` (one click opens it) or `workspace_declined` (with the
  reason). People who turned on Discord DMs also get a DM.

**Automatic approval.** `platform_settings.auto_approve` (`{ enabled, maxPerPerson }`, off by
default, set on the console's overview) approves invite-link requests straight away while the
requester has fewer than `maxPerPerson` approved, undeleted workspaces. Discord server requests and
anything over the cap still wait for a person. The audit row is `request.approve` with
`actor_kind = 'system'` and `metadata.automatic`.

### Platform notifications

Notifications about the platform rather than a workspace live in `platform_notifications` (no
`workspace_id`, so the tenancy enforcement triggers on `notifications` don't apply and people with
no workspace can have them). `listNotifications`, `unreadCount`, `markRead` and `markUnread` merge
them into every workspace's Inbox; `/welcome` shows the unread ones as notices.

| Kind | To | Payload |
|---|---|---|
| `workspace_request` | each platform admin | `requestId, name, slug, guildName, message, requester` (actor: requester); listed with the request's live state |
| `workspace_approved` | requester | `requestId, workspaceId, name, slug, automatic?`; listed with the workspace's current slug and status |
| `workspace_declined` | requester | `requestId, name, slug, note` |

### Admin console

`/admin` renders inside the app shell of the workspace the admin was last in (sidebar, switcher,
Inbox), with the console's sections as tabs; an admin with no workspace gets it on its own. It is
reached from "Admin console" in the workspace switcher (platform admins only). Every action goes
through `requirePlatformAdmin` and writes the audit log as before. Usage numbers come from the
daily rollup when it is under two days old, otherwise they are counted live.

People who open a workspace they belong to but can't use (suspended, or their access is paused)
are sent to `/welcome?unavailable=<slug>`, which says why, instead of a "not found" page.

## Rollout

The migration is additive and the old worker keeps working through every step.

1. **Bookmark.** `npx wrangler d1 time-travel info easel --remote` and note the bookmark.
2. **Migrate.** `pnpm db:migrate:remote` applies `0002_file_refs_backfill`,
   `0003_multi_tenancy`, then the additive feature migrations `0004_wiki_verification` to
   `0008_page_reminders`. The existing workspace becomes the default workspace, every user becomes a
   member with their current role (disabled users become suspended members), role mappings move
   over capped at admin, quotas come from the old settings, and published slugs are kept so old
   `/p/{slug}` links still resolve. While only one workspace exists, `AFTER INSERT` triggers fill
   `workspace_id` for rows the previous worker writes.
3. **Deploy.** `pnpm run deploy`. Set `PLATFORM_ADMIN_DISCORD_IDS` first. Sign-in behaves exactly
   as before: people outside the server are refused and no user row is created for them.
   `WORKSPACE_DISCORD_GUILD_ID` binds the default workspace to its server on the first sign-in or
   cron run.
4. **Verify.** `pnpm db:verify` reports rows with no `workspace_id` and pages whose workspace
   differs from their parent's. Both counts must be zero after the first hourly cron.
5. **Switch on.** Set `MULTI_TENANCY=on` and redeploy. Anyone can now sign in, land on `/welcome`,
   and request a workspace for a server they manage.
6. **Enforce** (once step 4 stays clean): copy `drizzle-staged/tenancy_enforce.sql` into
   `drizzle/` under the next free migration number and run `pnpm db:migrate:remote`. It drops the single-workspace autofill triggers and
   adds triggers that refuse a missing or changed `workspace_id`, a page whose parent is in another
   workspace, and a teamspace share from another workspace. It lives outside `drizzle/` so a normal
   deploy never applies it early. CI runs the unit suite a second time with `EASEL_ENFORCE=1`, which
   applies it to the test database, so any write path that forgets `workspace_id` fails the build.
7. **Clean up** (two weeks later): drop the legacy `users.role`, `users.disabled`,
   `users.discord_roles_json`, `discord_role_mappings` and `search_pages`, and remove
   `WORKSPACE_DISCORD_GUILD_ID` and `DISCORD_WEBHOOK_URL`.

**Rolling back** before step 6: redeploy the previous worker. The default workspace's roles are
mirrored onto `users.role` and `users.disabled` on every change, so the old worker sees the same
members. After step 6, use D1 Time Travel.

## Password sign-in

Discord stays the main way in, but any user can also set a username and password in
**Settings → My account → Password sign-in**, then use "Sign in with a username and password" on
the login page. It exists mainly so platform admins can reach `/admin` when Discord is down or an
OAuth setting is broken.

- Passwords are 12–256 characters, stored as PBKDF2-SHA256 with a random salt and 100,000
  iterations (the most Workers' WebCrypto allows) in `user_credentials`. Usernames are unique,
  lower-case, 3–32 characters.
- Sign-in follows the same access rules as Discord: you need an active membership, `MULTI_TENANCY`
  on, or platform-admin rights. Banned users are refused. Memberships are not re-synced from
  Discord at a password sign-in; the hourly bot sync keeps them current.
- Five wrong passwords lock the account for 15 minutes. Attempts are also rate limited to 20 per
  15 minutes per address and 10 per username, through the rate-limiter Durable Object. Unknown
  usernames cost the same hash as real ones, so response times don't reveal which exist.
- Changing or removing a password needs the current one. A platform admin can remove anyone's
  password from the user page in the admin console, which also signs them out everywhere and is
  recorded in the audit log.
- **Break-glass**, when Discord is down and nobody has a password yet:
  `EASEL_PASSWORD='…' pnpm admin:set-password -- --user <discord id or username> --login <name> --remote`.
  The user must have signed in with Discord once, and must be listed in
  `PLATFORM_ADMIN_DISCORD_IDS` (or `platform_admins`) to open the admin console.
- **Password-only accounts**: `pnpm user:add` (add `--remote` for production) asks for a username,
  display name, email, and password, then a workspace and role (member, admin or guest), and
  whether to grant platform admin access. The account gets a placeholder `local:<id>` Discord id,
  and its membership is marked manual, so the Discord sync leaves it alone. Everything it writes
  goes in one batch, and the creation is recorded in the admin audit log.

## Invite links and workspaces without Discord

A workspace doesn't need a Discord server. Admins create invite links in **Settings → People →
Invite links**, optionally limited by expiry (1, 7 or 30 days) and number of uses, and can copy or
turn them off at any time. Opening `/join/<token>` offers **Continue with Discord** first and, below
it, a form to create an account with a name, username and password. People who already have an
account sign in and press **Join**.

- Joining creates an active `member` membership with `source = 'link'` and `role_source =
  'manual'`. The Discord sync never suspends, re-derives or pauses `link` memberships, even in a
  workspace that is also linked to a server, so leaving the server doesn't cost link members their
  access.
- The member seat limit applies, and the claim is atomic: the membership insert and the use count
  run in one batch guarded by the link's validity and the seat count, so a one-use link can't be
  claimed twice. A failed password sign-up deletes the account it just created.
- A guest who opens a member link becomes a member. Links never revive memberships an admin
  removed or paused; only people who left on their own can rejoin.
- Password sign-ups get a placeholder `local:<id>` Discord id, like `pnpm user:add` accounts, and
  never receive Discord DMs. They are limited to 10 per hour per network.
- Owners can **Disconnect** the Discord server in **Settings → Workspace**. Everyone keeps their
  access and role, their memberships become `link` memberships, role mapping and resync are
  hidden, and new people join with invite links.
- Tokens are stored as-is in `workspace_join_links` so admins can copy a link again later; the
  table is only readable by workspace admins through the API.

## Discord setup

- The bot needs the **Server Members Intent** (privileged). The hourly sync pages through the
  member list, 1,000 members per call.
- The OAuth scopes are unchanged: `identify email guilds guilds.members.read`.
- Discord redirect URIs are exact, which is why workspaces use paths (`/w/{slug}`) rather than
  subdomains.

## Performance notes

- Workspace, membership, quota and platform-admin lookups are cached in the isolate (10–30 s), so
  a request resolves its workspace without extra D1 reads once warm.
- `last_seen_at` and `last_active_at` are written at most every 5 and 15 minutes per user.
- The Drizzle client is built once per D1 binding.
- Search filters by workspace inside FTS (`ws` column), not after the fact.
- Usage rollup and version retention are single statements per run or per workspace, not per row.
