# Easel

A self-hosted workspace — block-based pages, databases with typed properties and seven view
layouts, block-based forms, teamspaces, realtime multiplayer editing, page history, comments,
search and publishing. It runs entirely on Cloudflare: one Worker, D1, R2, Durable Objects,
KV, Queues and Cron Triggers.

Sign-in is Discord by default, and workspace roles can follow Discord guild roles. Workspaces don't
need a Discord server: admins can share invite links that let people join with a username and
password.

**AI is optional and off by default.** Without an OpenRouter key there is no AI anywhere in
Easel. With one, it still stays off until a platform admin turns it on for a workspace and picks
that workspace's models and monthly budget; the workspace's own admins then choose how it is
used. Every model call goes through [OpenRouter](https://openrouter.ai) from one file, and
`pnpm audit:ai` fails the build if an AI SDK, an `ai` binding in a `wrangler*.json*` config, or a
provider call outside that file appears. See [docs/ai.md](docs/ai.md).

## The repository

A pnpm workspace:

| Path | What it is |
|---|---|
| `apps/web` | Easel itself: the Next.js app and the Cloudflare Worker |
| `apps/desktop` | **Easel Desktop**, the Electron app for macOS, Windows and Linux, downloadable from `/download` ([docs/desktop.md](docs/desktop.md)) |
| `apps/phoenix` | **Easel Phoenix**, a native desktop client in Rust, in progress ([docs/phoenix.md](docs/phoenix.md)) |
| `apps/raycast` | The Raycast extension: search, new pages and Easel Agent from the keyboard ([its README](apps/raycast/README.md)) |
| `packages/desktop-bridge` | The typed contract between the web app and the desktop app |

Commands run from the root. The web app's own scripts are forwarded (`pnpm db:seed`, `pnpm
test:do`, …), and `pnpm web <script>` runs any other one. Paths below such as `wrangler.jsonc`
and `src/` are inside `apps/web`.

## What is in the box

- **Pages** — BlockNote editor restyled to Notion, with Notion's block catalogue: callouts
  that hold nested blocks, toggles, toggle headings 1–4, code blocks with Shiki highlighting and
  Mermaid diagrams, tables, equations (KaTeX), 2–5 resizable columns, PDFs, bookmarks, any https
  site as a sandboxed embed plus 29 named embeds, synced blocks, buttons, table of contents,
  breadcrumbs, `:` emoji, and inline page/person/date mentions. Pages take a theme (Soft,
  Outline, Accent, Compact) with an accent colour, heading font, spacing and title alignment, and
  every block can take a text or background colour.
- **Databases** — 23 property types including formula, relation (one- and two-way), rollup and
  unique ID; table, board, gallery, list, calendar, timeline, chart, dashboard, map, feed and
  form layouts; filters up to three levels deep, multi-sorts, grouping and sub-grouping, and
  per-column calculations computed over the whole filtered set rather than the loaded page.
  Views have icons and a Notion-style menu, rows select by dragging a rectangle, and searching
  matches titles, text, option names and people.
- **Data sources** — a database can hold several data sources, each with its own properties
  and pages, and each view picks the source it shows. Add a new one from "Add a new view", or
  link an existing database so a CRM can hold Companies, Contacts and Deals side by side.
- **Bases** — a tier above databases for data at scale: a base is a page whose tables live in
  their own D1 database (or prefixed tables in the main one), with real typed columns, linked
  records with lookups and rollups, a virtualised grid that pages from the server, kanban,
  gallery and calendar views, CSV/Excel/Google Sheets/URL imports with scheduled syncs,
  automations with run history, interface pages and public forms. See [docs/bases.md](docs/bases.md).
- **Grafana charts** — a `/grafana` block that charts Prometheus metrics from the workspace's
  Grafana: a visual query builder with metric search and live label values, a PromQL editor
  with autocomplete, and time series, bar, stat, gauge, bar gauge and table visualisations that
  fit their width, columns included. Admins connect Grafana in Settings → Connections with a
  Viewer service account token, which stays on the server; members' queries run through it.
- **Templates** — 19 ready-made databases (tasks, projects, CRM, content calendar, hiring,
  classes and assignments, budgets and more) with a Customize step that switches optional
  features on and off against a live preview, plus page templates such as a Student hub and a
  Team home. Reachable from an empty page's "Get started with" bar and the sidebar's "+" menu.
- **Forms** — built out of question blocks bound to properties, with conditional logic, file
  questions, Turnstile on anonymous forms, and a responses tab with per-question summaries.
- **Realtime** — one Durable Object per page running the Yjs sync protocol over hibernating
  WebSockets, with cursors, presence and read-only enforcement in the DO itself.
- **History** — a version at the end of each editing session, a full-screen viewer that renders
  any version with its changes highlighted, restore (which is itself versioned), and
  per-property change history.
- **AI** (optional) — Easel Agent, a personal agent that searches, answers with citations,
  reads links and images, and creates and edits pages and databases with your permissions, up to
  whole linked systems in one go; custom agents that run on a schedule, a trigger or a webhook,
  keep one continuing conversation or a thread per task, have a personality and memory in a page
  of their own, watch pages and databases and reach out
  when something changes, call each other, and can be embedded in a page; @-mention any agent in a comment or a page and it answers there or privately; skills;
  writing tools, AI blocks and image generation in the editor; summaries of page history and
  comment threads; database autofill, filters from a sentence and databases from a description;
  Grafana queries from a description; connected tools over MCP; an agent API and an MCP server. Admins choose models from the OpenRouter
  catalog per workspace, set budgets, and see usage and every action AI took.
- **Easel Chat** — channels (public or private, gated by workspace role and teamspace access),
  group chats and DMs inside each workspace, in the sidebar's Chat layout and ⌘K. Inline
  replies instead of threads, reactions, edits, pins, mentions, full-text search, and agents
  brought into the conversation. Messages live in D1; Durable Objects only relay, and only while
  two or more people are in the same room.
- **Sharing** — Notion's permission model exactly, including teamspace access types, page-level
  overrides, guests, access requests, and publishing to the web.

## Setup

### 1. Install

```bash
pnpm install
cp apps/web/.dev.vars.example apps/web/.dev.vars
```

### 2. Create the Cloudflare resources

Run these, and the `wrangler secret` commands in step 4, from `apps/web`.

```bash
npx wrangler d1 create easel
npx wrangler r2 bucket create easel-files
npx wrangler kv namespace create SESSIONS
npx wrangler kv namespace create CACHE
npx wrangler queues create easel-jobs
npx wrangler queues create easel-jobs-dlq
```

Put the ids each command prints into `wrangler.jsonc`, and set `APP_URL` and
`WORKSPACE_DISCORD_GUILD_ID` in the `vars` block.

### 3. Discord

Create an application at <https://discord.com/developers/applications>.

- **OAuth2 → Redirects**: add `https://<your domain>/auth/discord/callback` and
  `http://localhost:8787/auth/discord/callback`.
- **Bot** (optional but recommended): create one, enable the **Server Members Intent**, and
  invite it to your guild. Without a bot, roles refresh only when someone signs in; with one,
  the hourly cron keeps roles and teamspace membership in sync and disables people who leave.

The Discord server's owner becomes the workspace owner, and anyone with Manage Server becomes an
admin. One deployment can host many workspaces, one per Discord server; see
[docs/tenancy.md](docs/tenancy.md) for the model, the admin console and the rollout.

### 4. Secrets

```bash
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put DISCORD_BOT_TOKEN        # optional, for role sync
npx wrangler secret put DISCORD_WEBHOOK_URL      # optional, for form notifications
npx wrangler secret put SESSION_SECRET           # any long random string
npx wrangler secret put R2_ACCOUNT_ID            # for presigned direct uploads
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put R2_BUCKET                # defaults to easel-files
npx wrangler secret put TURNSTILE_SECRET_KEY     # optional, for anonymous forms
npx wrangler secret put UNSPLASH_ACCESS_KEY      # optional, enables the Unsplash tab in the cover picker
npx wrangler secret put GIPHY_API_KEY            # optional, enables GIF search in chat (or TENOR_API_KEY)
npx wrangler secret put OPENROUTER_API_KEY       # optional, enables AI (still off per workspace until an admin turns it on)
```

Locally the same names go in `.dev.vars`; `.dev.vars.example` lists every variable with a
placeholder value and a one-line hint, so `cp .dev.vars.example .dev.vars` is the whole setup.
R2 credentials are optional: without them uploads are proxied through the Worker instead of
going straight to R2. Turnstile on anonymous forms also needs `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
set at build time. `UNSPLASH_ACCESS_KEY` is an access key from <https://unsplash.com/developers>;
without it the cover picker's Unsplash tab explains that it isn't set up.

### 5. Migrate, seed, run

```bash
pnpm db:migrate:local
pnpm db:seed
pnpm dev
```

`pnpm dev` runs Next.js with Miniflare-backed bindings, so D1, R2, KV and Queues work locally.
Durable Objects don't run under `next dev`, so the realtime editor never syncs there; use
`pnpm preview` (the real Worker on `:8787`) to work on anything inside a page's body.

### 6. Deploy

```bash
pnpm db:migrate:remote
pnpm run deploy
```

Or let GitHub do it: `.github/workflows/deploy-web.yml` builds, migrates and deploys on every
push to `main`, once the repository has `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
secrets. See [docs/deploy.md](docs/deploy.md).

### 7. Easel Desktop (optional)

```bash
pnpm dev:desktop
```

opens the desktop app in development, pointed at whatever server you sign in to (`localhost:3000`
works). `pnpm --filter @easel/desktop package` builds an installer for the platform you're on.
See [docs/desktop.md](docs/desktop.md).

## Everyday commands

| Command | What it does |
|---|---|
| `pnpm dev` | Next.js with local Cloudflare bindings |
| `pnpm preview` | build with OpenNext and serve the real Worker on `:8787` |
| `pnpm run deploy` | build and `wrangler deploy` (note: `run` is required — `deploy` is a built-in pnpm command) |
| `pnpm db:generate` | generate a Drizzle migration from the schema |
| `pnpm db:migrate:local` / `:remote` | apply migrations |
| `pnpm db:seed` | demo workspace, teamspace, database with every property type, and a form |
| `pnpm db:verify` | recompute denormalised columns and report drift |
| `pnpm lint` | Biome lint and format check (`pnpm lint:fix` to apply fixes) |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | unit tests (properties, filters, formulas, permissions, aggregations) |
| `pnpm test:do` | Durable Object and Yjs convergence tests |
| `pnpm test:e2e` | Playwright against the preview build |
| `pnpm audit:ai` | fail if an AI SDK, an `ai` binding, or a provider call outside `src/server/ai/openrouter.ts` appears |
| `pnpm ai:mock` | a local stand-in for OpenRouter, for developing AI features without a key |
| `pnpm docs:api` | regenerate `docs/openapi.json` |
| `pnpm dev:desktop` | Easel Desktop in development |
| `pnpm build:desktop` | bundle Easel Desktop (`pnpm --filter @easel/desktop package` for an installer) |

To preview without Cloudflare credentials, build and serve against the local bindings in
`wrangler.local-verify.jsonc` (from `apps/web`):

```bash
WRANGLER_CONFIG=wrangler.local-verify.jsonc EASEL_SKIP_BUILD_TYPECHECK=1 \
  pnpm exec opennextjs-cloudflare build -c wrangler.local-verify.jsonc
pnpm exec wrangler d1 migrations apply easel --local -c wrangler.local-verify.jsonc
pnpm exec wrangler dev -c wrangler.local-verify.jsonc
```

## Continuous integration

Three workflows, all on Node 22 with the pnpm version from `packageManager`:

- **`ci.yml`**: on every push, the quick checks: Biome over the whole repo, typechecks of the
  web app, desktop app and Raycast extension, the AI audit and a desktop build. Pull requests
  (and manual runs) also get the test suites: web unit tests (with and without tenancy
  enforcement), Durable Object tests and desktop unit tests. Playwright is not part of CI; run
  `pnpm test:e2e` locally against a preview build.
- **`deploy-web.yml`**, on pushes to `main` (and by hand): OpenNext build, remote D1
  migrations, `wrangler deploy`. No tests; those run on pull requests.
- **`desktop.yml`**, when the desktop app changes (and by hand): installers for macOS, Windows
  and Linux as workflow artifacts. A `desktop-v*` tag publishes them as a GitHub release.

## Backup and restore

**D1** — `wrangler d1 export` writes a full SQL dump; keep it somewhere durable and restore
with `wrangler d1 execute --file`.

```bash
npx wrangler d1 export easel --remote --output backups/easel-$(date +%F).sql
npx wrangler d1 execute easel --remote --file backups/easel-2026-09-13.sql
```

Cloudflare also keeps its own point-in-time recovery for D1; `wrangler d1 time-travel restore
easel --timestamp=…` rolls the database back within the retention window.

**R2** — mirror the bucket with rclone or `wrangler r2 object get`, or turn on bucket
replication. File rows in D1 and objects in R2 must be restored to the same point in time, or
`pnpm db:verify` will report files with no object behind them.

**Durable Objects** — page documents are mirrored into `page_documents` (both the BlockNote
snapshot and the raw Yjs state) within two seconds of the last edit, so a D1 restore brings
documents back with it. A restored DO rehydrates from `page_documents` the next time someone
opens the page.

## Documentation

- [docs/deploy.md](docs/deploy.md) — the production deploy runbook, start to finish
- [docs/architecture.md](docs/architecture.md) — how the Worker, Durable Objects and queues fit together
- [docs/data-model.md](docs/data-model.md) — schema diagram and the shape of a page
- [docs/permissions.md](docs/permissions.md) — the full permission matrix
- [docs/tenancy.md](docs/tenancy.md) — workspaces, roles from Discord, quotas, rollout
- [docs/formulas.md](docs/formulas.md) — the formula language reference
- [docs/bases.md](docs/bases.md) — Bases: storage, limits, automations, interfaces and forms
- [docs/chat.md](docs/chat.md) — Easel Chat: rooms, gates, live delivery and what it costs
- [docs/ai.md](docs/ai.md) — AI: how it is controlled, what it costs, and how each feature works
- [docs/api.md](docs/api.md) — REST API, with OpenAPI generated from the same zod schemas
- [docs/desktop.md](docs/desktop.md) — Easel Desktop: tabs, caching, notifications, Spotlight, packaging
- [docs/ui-tokens.md](docs/ui-tokens.md) — design tokens and the rules they encode

## Licence

AGPL-3.0-or-later. This is deliberate: it permits `@blocknote/xl-multi-column` (GPL-3.0 for
open-source use) for the column layout block. If you ever need to close the source, swap that
package for the in-house `columnList` / `column` blocks and relicense.

Easel matches Notion's design language. It does not use Notion's name, logo, wordmark, icons
or marketing assets — the mark in `apps/web/public/logo.svg` is original, the interface icons are
Phosphor (MIT) plus a few original glyphs, the icons people can pick for pages are Lucide, and
the typeface is Inter.
