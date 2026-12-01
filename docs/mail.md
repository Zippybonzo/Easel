# Mail

A Notion Mail–style inbox inside the workspace: connect Gmail accounts, receive mail on addresses
at your own domain (e.g. `thomas@zippee.me`) through the Worker, write with the block editor and
send from any of them. It is personal to each member — nobody else in the workspace sees your
mail — and guests have no mailbox.

## The model

| Mail           | Like a database…                                                        |
| -------------- | ----------------------------------------------------------------------- |
| a **thread**   | a row. From, Subject, Labels, Account, Received, Status are properties. |
| a **view**     | a saved filter + sort + group + layout (**List** or **Table**).         |
| a **label**    | a multi-select option. **Auto labels** carry a description.             |
| built-in folders | views with a fixed filter (Inbox, Starred, Sent, Archive, Spam, Trash). |

Table layout shows the properties as columns, lets you group by label / account / sender / day,
and edit labels in place. "Save as view" keeps the current filter chips as a sidebar entry.

Auto labels: describe what belongs ("Recruiting: candidates, interviews, offers") and the AI files
new mail under it, then catches up on the last 25 inbox threads when the label is created or its
description changes. It only ever *attaches the member's own labels*; the model's answer is
constrained to their ids and mail text is treated as untrusted data. Needs the Autofill AI
feature on for the workspace. Thread summaries use the Writing tools feature.

## Accounts

### Gmail

1. In Google Cloud, create an OAuth client (type *Web application*) and enable the Gmail API.
   Authorised redirect URI: `https://<APP_URL host>/api/mail/google/callback`.
2. `wrangler secret put GOOGLE_CLIENT_ID` and `wrangler secret put GOOGLE_CLIENT_SECRET`.
3. The scope is `gmail.modify` (read, send, label, archive, trash — not permanent delete). Google
   treats it as a *restricted* scope: an app in "Testing" works for up to 100 listed test users;
   a public app needs Google's verification.

Tokens are sealed with `SESSION_SECRET` (AES-GCM, `src/server/ai/secrets.ts`) before they reach D1.
Rotating the secret means reconnecting accounts.

Sync is pull-based: the open tab calls `POST /api/mail/accounts/:id/sync` every minute and the
`*/10 * * * *` cron queues a `mail_sync` job per account. A pass lists the newest 60 inbox + 20
sent threads and refetches only those whose `historyId` moved. Actions taken in Easel (read,
star, archive, trash, spam) are applied locally first and mirrored to Gmail in the background.
Labels are Easel-side and are not written to Gmail.

### Live updates

`GET /api/mail/stream` is a server-sent-event stream per member, backed by the `MailStream`
Durable Object (one per `workspace:user`, memory only). Mail to a worker address is announced the
moment `email()` files it; a Gmail sync announces what it found; actions in one tab or device
update the member's others; Auto labels arrive as they are applied. The screen refetches counts
and the list on each event and toasts "Ada · Subject" with an **Open** action for new inbox mail.
`EventSource` reconnects on its own and catches up on reconnect.

Gmail itself is still polled (open tab every minute, cron every 10): true push needs Gmail
`watch` with a Pub/Sub topic, which is not set up. Worker addresses are instant.

### Worker addresses (`@zippee.me`)

Inbound: Cloudflare Email Routing delivers to the Worker's `email()` handler
(`worker/index.ts` → `src/server/mail/inbound.ts`).

1. Put the domain on Cloudflare and enable **Email Routing** (Dashboard → Email).
2. Add a routing rule: custom address or *catch-all* → **Send to a Worker** → `easel`.
   Unknown recipients are rejected with `550 5.1.1`, so catch-all is safe.
3. Set `MAIL_DOMAINS` in `wrangler.jsonc` (comma separated). Members claim `name@domain`
   in Mail → Add address; an address has exactly one owner on the whole platform.

Outbound: the `send_email` binding `EMAIL` (Cloudflare Email Service).

1. `npx wrangler email sending enable zippee.me` (adds the SPF/DKIM records).
2. Deploy. Replies keep `In-Reply-To` / `References` so they thread at the recipient.

Received mail is parsed with `postal-mime`; the raw `.eml` and each attachment are kept in R2 under
`mail/<workspace>/<account>/…` and deleted when the address is removed. Messages up to 25 MB are
accepted; threads are joined by `In-Reply-To`/`References`, falling back to the same subject with
the same correspondent inside two weeks.

## Writing

Compose is a floating window with the same block editor as pages (slash menu, markdown
shortcuts, callouts, dividers, tables, images, **Snippets** from `/`). `blocksToEmail`
(`src/lib/mail/html.ts`) renders the blocks as email-safe inline-styled HTML plus a plain-text
alternative. Pasted images are attached as inline `cid:` parts at send time. Send has an
8-second **Undo**; drafts autosave, and replies quote the original as escaped plain text
(sender HTML is never re-sent).

## Shortcuts

`j` / `k` move · `Enter` open · `e` archive · `#` trash · `s` star · `Shift+U` unread ·
`c` compose · `r` / `a` / `f` reply / reply all / forward · `l` label · `/` search ·
`g i` / `g s` / `g t` / `g d` go to Inbox / Starred / Sent / Drafts · `⌘/Ctrl+Enter` send · `?` help.

## Where things live

- `src/lib/mail/` — types (the contract), address/subject helpers, `blocksToEmail`.
- `src/server/mail/` — `accounts`, `google` (OAuth + Gmail client), `sync`, `inbound`, `send`,
  `mime`, `images`, `store` (threads, folders, filters), `labels` (labels, views, snippets, drafts,
  contacts), `ai` (Auto labels, summaries).
- `app/api/mail/**` — routes, listed at the top of `src/lib/mail/types.ts`.
- `src/ui/mail/**` — the screen; `src/ui/mail/compose/**` — the compose window.
- Migration `drizzle/0030_mail.sql`.

## Not (yet) here

Attachments on outgoing mail (inline images only), scheduled send, Gmail push (Pub/Sub) instead of
polling (worker addresses already push), mirroring labels to Gmail, other providers (IMAP / Outlook).
