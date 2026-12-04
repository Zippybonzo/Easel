# Mail

A Notion Mail–style inbox where **mail is a database**. Connect Gmail, Outlook or any IMAP
mailbox, receive mail on an address at your own domain (e.g. `thomas@zippee.me`) through the
Worker, and write with the block editor. Every email is a page; everything Easel databases do
works on it.

Mail is personal and **follows the person**: one mailbox per member, the same in every workspace
they open it from. Nobody else sees it unless they share an email, and guests have no mailbox.

## The Mail app (`/mail`)

Mail is its own app at `/mail`, like the admin console: no workspace sidebar, the same mail from
any workspace (`/w/<slug>/mail` redirects there). It looks like Notion Mail
(`src/ui/mail/app/`):

- **Sidebar** — who you are (the menu switches between *All inboxes* and one inbox, adds one,
  opens settings, goes back to the workspace) and the pen to write; Search; **Views** (the Mail
  database's own views, Inbox first; ⋯ renames, re-icons, duplicates, deletes; + adds one);
  **Mail** (All mail, Sent, Drafts, Spam, Trash: views marked `options.mailFolder`, made by
  `ensureMailFolders` when missing); **Labels** (a quick filter on the open view); Settings.
- **The list** — the open view's rows drawn as a mailbox (`mail-list.tsx`): a grid without
  rules, unread dot, sender (with the conversation's count), subject with label chips and any
  extra properties the view shows, date. A conversation's emails fold into one line (by the
  hidden *Thread ID* property). Ungrouped date-sorted views split into Today / Yesterday /
  Last 7 days / Last 30 days / months; a view grouped by Labels gets a section per label with the
  chip as its heading. Hover shows archive, trash, read/unread, star and labels; ⇧/⌘-click and
  `x` select, with a bulk bar. Board and calendar views still draw as the database draws them.
  Moves are instant (`optimistic.ts`): an email the change takes out of the view (by the view's
  own filter, checked in the browser) leaves at once; it comes back if the change fails or is
  undone, and the reload behind it takes over.
- **The header** — the view's name (its menu), Auto label, search (`/`), the database's own
  filter and sort editors, display settings, and ⋯ (fold conversations, sections by date,
  preview text, which inbox).
- **The reader** — an email opens in a slide-over (`mail-reader.tsx`): subject, labels, the AI
  summary, the conversation (earlier messages fold to a line), Reply / Reply all / Forward.
  Replies open docked under the conversation (`inline-compose.tsx`); *Pop out* moves one to the
  corner, and leaving the email with a started reply moves it there folded, so nothing written
  is lost (one only opened just closes). Archiving or trashing from the reader moves on to the
  next email. *Share* gives a workspace member view access to that one email's page: they're
  notified and read the email (just that message, read-only, through
  `GET /api/mail/rows/:pageId`). The database properties sit under *Details*.
- **No page body, no comments.** An email's page has no editor and no discussion anywhere (the
  reader, the database peek, the full page): the email is the content.

## The Mail database

The first time someone opens Mail, Easel makes them a database called **Mail** in the Private
section of their *home workspace* (the workspace they first opened Mail in; it moves if they
leave that workspace). From any other workspace, Mail links across to it.

Every email (and every draft) is a page in it:

| Property        | Type                     | What it holds                                                  |
| --------------- | ------------------------ | -------------------------------------------------------------- |
| Subject         | title                    |                                                                |
| From            | text                     | `Ada Lovelace <ada@x.com>`, or `Me (…)` for mail you sent       |
| To, Cc          | text                     | the recipients                                                 |
| Date            | date (with time)         | when it was sent or received; a scheduled email's send time    |
| Labels          | multi-select             | categories. Its options *are* the labels; Auto labels file here |
| State           | multi-select             | Inbox, Unread, Starred, Sent, Draft, Scheduled, Archived, Spam, Deleted |
| Source          | select                   | which mailbox it came through (one option per account)         |
| In reply to ⇄ Replies | relation (two-way, to itself) | the reply chain                                  |
| Preview, Summary, Conversation, From address, Attachments | (hidden) | snippet, AI summary, thread, sender's address, has files |

It starts with views: **Inbox** (unread rows tinted by a colour rule), Unread, **By label**
(a board grouped by Labels), Starred, Sent, Drafts, **Calendar** (by Date), All mail and Deleted.
Members change, add and delete views, filters, sorts, groups and colour rules exactly as on any
database, add their own properties (a relation to a CRM, a formula, an AI autofill property…),
and open the database itself as a page.

Edits on a page are actions on the email: removing **Inbox** from State archives it, adding
**Deleted** trashes it, ticking **Starred** stars it, changing **Labels** relabels the
conversation, and deleting the page deletes the email. Those changes go back to the provider
(Gmail, Outlook, IMAP) like any other. Mail never writes the properties a member added.

How it stays in step: the mail tables (`mail_threads`, `mail_messages`) are what providers
know; `src/server/mail/database.ts` mirrors them onto pages (`mirrorThread`, queued after each
sync or delivery, inline for actions taken in Easel) and turns page edits back into mail
actions (`onMailRowEdited`, called from `setPropertyValues`). Mail pages don't count towards
the workspace's page quota.

Opened as a page (`/<rowId>`), an email shows `src/ui/mail/email-panel.tsx`: its actions, labels,
the AI summary and the conversation, built from the same pieces as the reader
(`src/ui/mail/email-view.tsx`).

Auto labels: describe what belongs ("Recruiting: candidates, interviews, offers") and the AI files
new mail under it, then catches up on the last 25 inbox threads when the label is created or its
description changes. It only ever *attaches the member's own labels*; the model's answer is
constrained to their ids and mail text is treated as untrusted data. Needs the Autofill AI
feature on for the workspace. Thread summaries use the Writing tools feature.

**The Auto label editor is a workbench** (`src/ui/mail/label-dialog.tsx`), so a description can be
tried before it files anything:

- **Scan my mail** (`POST /api/mail/labels/preview`) runs the draft over the 20 newest emails
  (Inbox or All mail; *Scan 20 older* pages back) with the same instructions filing uses, and
  shows *Would be labelled* / *Left alone*, each with the model's reason in a few words. Nothing
  is saved or labelled.
- Mark emails ✓ (belongs) or ✗ (doesn't); disagreements are highlighted. **Rewrite**
  (`POST /api/mail/labels/refine`) has the model rewrite the description to cover the ✓ and
  exclude the ✗, plus anything typed in "what to change"; with no description yet it drafts one
  from the name. The rewrite is only a suggestion in the box: the member edits and saves it.
- Every scanned or replaced description is kept as a **version** with its hit rate (6/10), one
  click to go back to.
- **Save** also files the previewed emails it matched (minus the ✗, plus the ✓) straight away;
  new mail follows as it arrives.

**The model** is the workspace's **Mail model** (Settings → AI → Quick tasks → Mail model, workspace
admins), used for filing, previews, rewrites and summaries. Unset, or no longer granted, it falls
back to the Fast model. The editor shows which model is sorting.

## Finding things, and Easel Agent

- **Search** (`/`, `src/ui/mail/app/search-field.tsx`) suggests people (with faces), labels and
  flags as you type; `from:`, `to:`, `label:`, `has:attachment` and `is:unread|read|starred`
  autocomplete and become chips. Chips are filter conditions on the Mail database, ANDed with the
  open view's filter; free text is the database's search. *Search all mail* keeps them.
- **⌘K** (or the sidebar's Search) is Mail's switcher: emails (open in the reader), people
  (search mail from them), views, folders, labels and actions.
- **Easel Agent** has a launcher in Mail, and *Ask Easel Agent* in the reader's ⋯ menu starts
  from the open email. In a chat with someone who has Mail, Easel Agent (never a custom agent or a
  scheduled run) gets `search_mail`, `read_email` and, with page-making allowed, `draft_email`
  (`src/server/ai/agent/tools/mail.ts`). They only ever see that person's mailbox, quote email as
  untrusted `<email>` text, and never send: a draft waits in Drafts.

## Writing, faster

- **To / Cc / Bcc** suggest the people you write to most first (`mail_contacts.sent`), with
  workspace members' pictures; workspace members can be addressed before any mail has passed.
- **@** in the body: a person (named in bold and copied in on Cc), an Easel page (a link), a date.
- **AI writing** (⌘J or ✨ in the footer, `POST /api/mail/ai/write`): improve, fix, shorter,
  longer, tone, translate, ask, and *Draft a reply* from the conversation; on the selection or the
  whole email, one ⌘Z-able step. Runs on the workspace's Mail model.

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

The guided version of these steps, with this deployment's own redirect URI ready to copy, is in
Mail → Settings → **Connecting Google**.

**The whole mailbox.** Connecting runs one ordinary pass (the newest inbox and sent mail) and then
queues `mail_backfill`: page after page of `threads.list` over everything except Spam and Trash,
50 conversations a job, fetching only what Easel doesn't hold. Progress shows under Settings →
Inboxes; an inbox connected before this has an **Import everything** button. Backfilled mail is
filed quietly (no toasts, no Auto labels).

**Send mail as.** Addresses set up in Gmail → Settings → Accounts → "Send mail as" (verified
ones) are read every few hours (`settings/sendAs`) and offered in compose's From menu under the
account; sending as one sets `From` to it and Gmail sends it.

Sync is pull-based: the open tab calls `POST /api/mail/accounts/:id/sync` every minute and the
`*/10 * * * *` cron queues a `mail_sync` job per account. A pass lists the newest 60 inbox + 20
sent threads and refetches only those whose `historyId` moved. Actions taken in Easel (read,
star, archive, trash, spam) are applied locally first and mirrored to Gmail in the background.

**Labels** are mirrored to Gmail as `Easel/<label>` (created on first use; ids kept in
`mail_label_remote`). Adding one of those `Easel/…` labels in Gmail brings the label back to the
thread here on the next sync. Gmail's own labels are left alone.

#### Gmail push (optional)

Without this, Gmail is polled. With it, Gmail tells Easel the moment a mailbox changes and a
`mail_sync` job runs straight away.

1. In the same Google Cloud project: create a Pub/Sub topic, e.g. `projects/<id>/topics/easel-mail`,
   and grant `gmail-api-push@system.gserviceaccount.com` the **Pub/Sub Publisher** role on it.
2. Create a **push** subscription on the topic with endpoint
   `https://<APP_URL host>/api/mail/google/push?token=<a long random secret>`.
   Optionally turn on authentication (an OIDC token) with an audience of your choice.
3. Set `GOOGLE_PUBSUB_TOPIC` (the full topic name) and `GOOGLE_PUBSUB_TOKEN` (the same secret)
   with `wrangler secret put`; if the subscription sends an OIDC token, also set
   `GOOGLE_PUBSUB_AUDIENCE` and the token is verified (RS256, issuer, audience, expiry).

The cron (`*/10`) calls `users.watch` for each Gmail account whose subscription is missing or
lapses within a day (Gmail's last seven days), and disconnecting calls `users.stop`. Polling
carries on as a safety net either way.

### Outlook and Microsoft 365

1. In Microsoft Entra (portal.azure.com → App registrations) register an app for "Accounts in any
   organizational directory and personal Microsoft accounts". Redirect URI (Web):
   `https://<APP_URL host>/api/mail/outlook/callback`.
2. API permissions (Microsoft Graph, delegated): `offline_access`, `User.Read`,
   `Mail.ReadWrite`, `Mail.Send`, `openid`, `email`, `profile`. Create a client secret.
3. `wrangler secret put MICROSOFT_CLIENT_ID` and `wrangler secret put MICROSOFT_CLIENT_SECRET`.

Sync uses Graph with immutable ids, so a message keeps its id when it moves. Each pass lists the
newest 40 inbox and 20 sent messages (ids, read state, flag, folder, categories only), fetches
new ones in full (30 per pass at most), and checks where recent inbox mail went when it drops
out of the list. Conversations are threads. Read, flag, archive, delete and junk go back as
Graph updates and moves to the well-known folders; labels become Outlook categories, and a
category set in Outlook that Easel made comes back as the label. Replies are created with
Outlook's `createReply`, so they stay in the conversation; attachments over 3 MB go up through an
upload session.

### Other mailboxes (IMAP + SMTP)

Anything that speaks IMAP and SMTP: Fastmail, iCloud, Yahoo, Gmail or Outlook with an app
password, a company server. Mail → Add account → Other mailbox; presets fill in the servers.
Easel logs in to both servers before saving anything, the password is sealed like OAuth tokens,
and only TLS is used (implicit TLS or STARTTLS, never plain text) through Workers TCP sockets.

- Each pass takes mail that arrived in INBOX and the Sent folder since the last UID it saw (at
  most 25 per folder per pass; the first pass looks back 14 days), then re-reads the flags of the
  last 100 inbox messages, so reads, stars and moves made elsewhere show here.
- Messages over 15 MB are filed from their headers only, with a note to open them in the mail app.
- Actions go back as flags (`\Seen`, `\Flagged`) and moves between the special-use folders
  (Archive, Trash, Junk), using `MOVE` where the server has it and `COPY` + `EXPUNGE` otherwise.
- Sent mail is copied into the Sent folder unless the server does that itself (Gmail, Office 365).
- Server names must be public host names on mail ports (143, 993, 25, 465, 587, 2525).
- Protocol parsing lives in `src/server/mail/imap/protocol.ts` and `smtp-protocol.ts` (unit
  tested); `client.ts` is the thin socket layer.

### Live updates

Each open Mail tab holds a WebSocket on `GET /ws/mail?ws=<home workspace>`, admitted by the
Worker (`src/server/ws.ts`: signed in, an active non-guest member, Mail set up) and handed to the
member's `MailStream` Durable Object (one per `workspace:user`, keyed by their mail's home, memory
only). Mail to a worker address is announced the moment `email()` files it; a sync announces what
it found; actions in one tab or device update the member's others; Auto labels arrive as they are
applied. The screen refetches counts and the list on each event and toasts "Ada · Subject" with
an **Open** action for new inbox mail.

The object is built to be asleep (billed for no duration) almost all of the time:

- **Hibernatable sockets, no timers.** Sockets are accepted with the hibernation API, and the
  tab's `"ping"` every 30s is answered by the runtime's auto-response, so an open tab never wakes
  the object. The object has no `setInterval`, alarm or held stream, so it hibernates as soon as a
  handler returns.
- **Nobody connected, nothing woken.** While it holds sockets the object records itself in
  `room_occupancy` (`mail:<workspace>:<user>`, written on the first join and cleared on the last
  leave). `publishMail` reads that row through the same 30s/3s isolate cache as room deltas and
  skips the object entirely when it isn't there, so syncs from the cron, Gmail push and mail to a
  worker address cost no Durable Object request while Mail is closed. A publish that finds the
  object empty (sockets lost in a deploy) clears the row.
- **Hidden tabs let go.** A tab hidden for 5 minutes closes its socket; showing it again
  reconnects. Every (re)connect is a catch-up: the tab refetches, since anything announced while
  it had no socket was missed. Reconnects back off from 1s to 30s.
- **No WebSockets on this network** (`src/lib/ws-health.ts`): no socket is opened, and the
  minute sync tick also refreshes the list, so mail still shows up within a minute.

Pieces: `src/lib/mail/live.ts` (channel name, ping and hidden timings, backoff),
`src/ui/mail/use-mail-stream.ts` (the tab), `src/server/mail/stream.ts` (`publishMail`,
`deliverMail`, `openMailSocket`), `src/server/durable-objects/mail-stream.ts` (the object).

Syncing itself never runs in the object: the open tab calls `POST /api/mail/accounts/:id/sync`
every minute while visible, and the `*/10` cron queues `mail_sync` jobs. Gmail is polled that way
unless Gmail push is set up (above), when a change arrives within seconds. Outlook and IMAP are
polled. Worker addresses are instant.

### Worker addresses (`@zippee.me`)

Inbound: Cloudflare Email Routing delivers to the Worker's `email()` handler
(`worker/index.ts` → `src/server/mail/inbound.ts`).

1. Put the domain on Cloudflare and enable **Email Routing** (Dashboard → Email).
2. Add a routing rule: custom address or *catch-all* → **Send to a Worker** → `easel`.
   Unknown recipients are rejected with `550 5.1.1`, so catch-all is safe.
3. Set `MAIL_DOMAINS` in `wrangler.jsonc` (comma separated). Members *request*
   `name@domain` in Mail → Accounts; an address has exactly one owner on the whole platform.

**Addresses are approved and permanent.** A request waits (it receives nothing and cannot
send) until a platform admin approves it in **Admin → Mail**. From then on it is that person's:
they can't release it themselves unless a platform admin has given them the per-person
"Can release their own mail addresses" authorisation (Admin → Users → the person). Admins can
approve, decline, release (its mail and pages are deleted, the name is free again) or give an
address to someone else (old mail stays with the previous owner, read-only; new mail goes to
the new owner). Every decision is in the admin audit log.

Outbound: the `send_email` binding `EMAIL` (Cloudflare Email Service).

1. `npx wrangler email sending enable zippee.me` (or Dashboard → Compute & AI → Email Service →
   Onboard domain). This adds Email Sending's own records, separate from Routing's:
   `TXT cf-bounce.<domain> "v=spf1 include:_spf.mx.cloudflare.net ~all"` and the DKIM key at
   `cf-bounce._domainkey.<domain>`. Check them with
   `npx wrangler email sending dns get zippee.me`.
2. Deploy. Replies keep `In-Reply-To` / `References` so they thread at the recipient.

**Checking DNS.** Mail → Settings → **Domains & sending** looks up every `MAIL_DOMAINS` domain
over DNS-over-HTTPS (`GET /api/mail/domains`, `src/server/mail/dns-health.ts`): MX to
`route*.mx.cloudflare.net`, SPF on the root including `_spf.mx.cloudflare.net`, Routing's DKIM
(`cf2024-1._domainkey`), Sending's SPF and DKIM (`cf-bounce`, `cf-bounce._domainkey`) and DMARC,
with the record to add for anything missing. One SPF record per name: if Gmail also sends as the
domain, add `include:_spf.google.com` to the same record. Start DMARC at `p=none`, move to
`p=quarantine` once SPF and DKIM pass.

Threading: a message joins the conversation it replies to by `In-Reply-To` / `References`. Only a
message that *says* it is a reply (`Re:`, `Fwd:`, `AW:` …) and carries no headers we know falls
back to a recent conversation on the same subject with the same correspondent; a fresh message
never joins by subject (receipts and alerts reuse subjects, which used to merge unrelated mail by
sender). `mail_rethread` runs once per member to split conversations the old rule merged
(`splitMisjoinedThreads`) and to give rows their Thread ID.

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

`c` new email · `/` search · `j`/`k` next/previous · `Enter` open · `x` select · `e` archive ·
`#` trash · `s` star · `⇧U`/`⇧I` unread/read · `r`/`a`/`f` reply/all/forward in the reader ·
`g i` / `g s` / `g d` / `g a` / `g t` Inbox / Sent / Drafts / All mail / Trash · `⌘/Ctrl+Enter`
send · `?` help.

## Where things live

- `src/lib/mail/` — types (the contract), address/subject helpers, `blocksToEmail`.
- `src/server/mail/` — `accounts`, `google` (OAuth + Gmail client), `sync`, `inbound`, `send`,
  `mime`, `images`, `store` (threads, folders, filters), `labels` (labels, views, snippets, drafts,
  contacts), `ai` (Auto labels, summaries).
- `app/api/mail/**` — routes, listed at the top of `src/lib/mail/types.ts`.
- `src/ui/mail/**` — the screen; `src/ui/mail/compose/**` — the compose window.
- `src/server/mail/database.ts` — the Mail database: provisioning, mirroring, page edits → mail.
- `src/server/mail/providers/` — one file per kind of account behind `MailProvider`.
- `src/server/mail/admin.ts`, `app/api/admin/mail/**`, `app/(admin)/admin/mail` — approvals.
- Migrations `drizzle/0030_mail.sql` … `0033_mail_compose.sql`.

## Not (yet) here

Microsoft Graph change notifications (Outlook is polled), IMAP IDLE (IMAP is polled), JMAP.
