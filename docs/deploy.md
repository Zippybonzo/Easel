# Deploying Easel

Run these from `apps/web` (the web app's folder in the monorepo); `pnpm db:*` and `pnpm run
deploy` also work from the repo root. Steps 1–5 are one-time; step 6 is every deploy, or let
GitHub Actions do it (below).

## 1. Log in and install

```bash
pnpm install
npx wrangler login
```

## 2. Create the Cloudflare resources

```bash
npx wrangler d1 create easel
npx wrangler r2 bucket create easel-files
npx wrangler kv namespace create SESSIONS
npx wrangler kv namespace create CACHE
npx wrangler queues create easel-jobs
npx wrangler queues create easel-jobs-dlq
```

Each command prints an id. Paste them into `wrangler.jsonc`:

- `d1_databases[0].database_id`
- `kv_namespaces[].id` for `SESSIONS` and `CACHE`

The Next.js ISR cache uses the `easel-files` R2 bucket (under an `incremental-cache/` prefix)
rather than a KV namespace, so there is nothing extra to create for it.

In the same file set `vars.APP_URL` to your real origin (no trailing slash) and
`vars.WORKSPACE_DISCORD_GUILD_ID` to your Discord server id.

## 3. Discord application

At <https://discord.com/developers/applications>:

1. **OAuth2 → Redirects** — add `https://<your domain>/auth/discord/callback`.
2. **Bot** (optional but recommended) — create one, enable **Server Members Intent**, invite it
   to your guild. Without a bot, roles refresh only on sign-in; with one, the hourly cron keeps
   roles and teamspace membership in sync and disables people who leave the server.

## 4. Secrets

```bash
npx wrangler secret put DISCORD_CLIENT_ID
npx wrangler secret put DISCORD_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET          # openssl rand -hex 32
npx wrangler secret put DISCORD_BOT_TOKEN       # optional: hourly role sync
npx wrangler secret put DISCORD_WEBHOOK_URL     # optional: form notifications
npx wrangler secret put R2_ACCOUNT_ID           # optional: direct-to-R2 uploads
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put R2_BUCKET               # easel-files
npx wrangler secret put TURNSTILE_SECRET_KEY    # optional: anonymous forms
npx wrangler secret put GOOGLE_CLIENT_ID        # optional: connect Gmail in Mail (docs/mail.md)
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put UNSPLASH_ACCESS_KEY     # optional: Unsplash tab in the cover picker
npx wrangler secret put GIPHY_API_KEY           # optional: GIF search in chat (or TENOR_API_KEY)
npx wrangler secret put VAPID_PRIVATE_KEY       # optional: chat notifications with Easel closed
```

`VAPID_PRIVATE_KEY` is a P-256 private key as JWK JSON. Make one with
`node -e "crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign']).then(k=>crypto.subtle.exportKey('jwk',k.privateKey)).then(j=>console.log(JSON.stringify(j)))"`.
Changing it later means browsers subscribe again the next time they open chat.

Without the R2 keys, uploads are proxied through the Worker instead of going straight to R2.
Everything still works; large files are just slower.

With the keys, browsers upload straight to the bucket and the PDF block reads files back
from it, so it needs a CORS rule for your origin. Save this as `r2-cors.json` and run
`npx wrangler r2 bucket cors set easel-files --file r2-cors.json`:

```json
{
  "rules": [
    {
      "allowed": {
        "origins": ["https://<your domain>"],
        "methods": ["PUT", "GET"],
        "headers": ["content-type"]
      },
      "maxAgeSeconds": 3600
    }
  ]
}
```

Without it, each upload falls back to the Worker after the direct attempt is refused, and PDF
blocks show an "open in a new tab" link instead of the inline viewer.

## 5. Migrate and seed production

```bash
pnpm db:migrate:remote
pnpm db:seed -- --remote      # optional demo content; skip for an empty workspace
```

## 6. Deploy

```bash
pnpm run deploy
```

`run` is required here: `pnpm deploy` is a built-in pnpm command for deploying a workspace
package, so it shadows the script and fails with `ERR_PNPM_CANNOT_DEPLOY`. `npm run deploy`
works too.

That runs `opennextjs-cloudflare build` and then `wrangler deploy`, which uploads the Worker,
the static assets, the three Durable Object classes, the queue consumer and the two cron
triggers in one go.

Point your domain at the Worker in the Cloudflare dashboard (Workers & Pages → easel →
Settings → Domains & Routes) and make sure it matches `APP_URL`.

### Next.js 16

Easel runs on Next.js 16 with `@opennextjs/cloudflare` 1.20.17 or later (the first release that
supports it). Three choices are deliberate:

- **webpack, not Turbopack.** Next 16 builds with Turbopack by default; the `dev` and `build`
  scripts pass `--webpack` because `next.config.ts` configures webpack to load
  `@cf-wasm/photon`'s WebAssembly for image variants.
- **`middleware.ts`, not `proxy.ts`.** Next 16 deprecates `middleware.ts` in favour of
  `proxy.ts`, but `proxy.ts` only runs on the Node.js runtime, which OpenNext describes as
  experimental on Workers. `middleware.ts` keeps the edge runtime OpenNext supports, so the
  deprecation warning in the build log is expected.
- **Dev bindings only for the dev server.** `initOpenNextCloudflareForDev` runs only in the
  `phase-development-server` phase. Under Next 16 the build process otherwise looks like dev to
  OpenNext, and `wrangler.jsonc`'s remote bindings would demand a Cloudflare API token just to
  compile.

`pnpm typecheck` runs `tsc` with a 6 GB heap: once a build has generated route types under
`.next/`, the program no longer fits in Node's default.

## 7. First sign-in

Open `https://<your domain>/login` and sign in with Discord. **The first person to sign in
becomes the workspace owner.** Sign in yourself before sharing the link.

Then, as owner: Settings → Members → map Discord roles to workspace roles, and
Settings → Workspace → set the name and the Discord invite link shown to people who are not in
the server yet.

## Every deploy after that

```bash
pnpm db:migrate:remote   # only when drizzle/ has a new migration
pnpm run deploy
```

### From GitHub Actions

`.github/workflows/deploy-web.yml` does the same on every push to `main` (and on demand from
the Actions tab): it builds with OpenNext (which typechecks), applies any new D1 migrations
with `--remote`, then runs `wrangler deploy`. It doesn't wait for the tests: `ci.yml` runs
those on the same push, so watch that run too. It needs two repository secrets:

| Secret | What |
|---|---|
| `CLOUDFLARE_API_TOKEN` | An API token with Workers Scripts, D1, Workers KV Storage, Workers R2 Storage and Queues edit permissions on the account |
| `CLOUDFLARE_ACCOUNT_ID` | The account's id (Workers & Pages overview, right-hand side) |

The job runs in a `production` environment, so you can add required reviewers under Settings →
Environments to gate deploys. Production's own secrets stay in Cloudflare (step 4); the
workflow never touches them. Deploys queue rather than overlap, and one is never cancelled
partway through a migration.

## Useful checks

```bash
npx wrangler tail                      # live logs
npx wrangler d1 execute easel --remote --command="SELECT COUNT(*) FROM pages"
pnpm db:verify -- --remote             # denormalised-column drift
```

## Backups

```bash
npx wrangler d1 export easel --remote --output backups/easel-$(date +%F).sql
```

D1 also has point-in-time recovery: `npx wrangler d1 time-travel restore easel --timestamp=…`.
Mirror the R2 bucket separately (rclone or bucket replication) and restore both to the same
point in time, or `pnpm db:verify` will report files with no object behind them.
