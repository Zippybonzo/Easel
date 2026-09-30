# Multi-tenancy

One Easel deployment serves many workspaces. Each workspace is bound to exactly one Discord
server (guild). Everyone signs in with Discord; what they can reach depends on their membership
in each workspace.

## Model

| Thing | Where it lives |
|---|---|
| Identity (Discord id, name, avatar) | `users` — global, one row per Discord account |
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

Workspaces are created from requests. Someone who owns or manages a Discord server adds the Easel
bot to it, signs in, and requests a workspace from `/welcome`; a platform admin approves it in the
admin console. Requests are only accepted once `MULTI_TENANCY=on`.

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
