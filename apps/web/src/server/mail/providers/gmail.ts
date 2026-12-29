import { newId } from "@/lib/ids";
import { decodeMimeWords, htmlToText, parseAddressList, snippetOf } from "@/lib/mail/addresses";
import type { Recipient, ThreadPatch } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { env } from "../../cf";
import { all, db, first, run } from "../../db/client";
import { chunked, placeholders } from "../../db/in-list";
import { mailMessages, mailThreads } from "../../db/schema";
import { GmailAuthError, type GmailThread, gmail, header, parseBody, revokeGrant } from "../google";
import { base64Url, buildMime } from "../mime";
import { type MailAccountRow, type MailCtx, noteContacts, refreshThread } from "../store";
import type { LabelRef, MessageRecord, OutgoingMail } from "./types";
import { type AccountRecord, type MailProvider, ProviderAuthError, type SyncResult } from "./types";

/**
 * Gmail → Easel. Each pass lists the newest threads, refetches the ones whose historyId moved
 * and refreshes inbox threads that dropped out of the list (archived elsewhere). Cheap when
 * nothing changed: one list call per label. Changes made here go back with `pushThreadPatch`.
 */

const INBOX_PAGE = 60;
const SENT_PAGE = 20;
/** Full thread fetches per pass: stays well inside a Worker's subrequest budget. */
const MAX_FETCH = 36;

export const asRow = (a: AccountRecord): MailAccountRow => ({
  id: a.id,
  workspaceId: a.workspaceId,
  userId: a.userId,
  kind: a.kind as "gmail" | "worker",
  address: a.address,
  name: a.name,
});

const ctxOf = (a: AccountRecord): MailCtx => ({ workspaceId: a.workspaceId, userId: a.userId });

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

async function listIds(account: AccountRecord, label: string, max: number) {
  const res = await gmail<{ threads?: { id: string; historyId?: string }[] }>(
    account,
    `/threads?maxResults=${max}&labelIds=${label}&includeSpamTrash=false`,
  );
  return res.threads ?? [];
}

/** Pages of the unread list read per pass (100 a page); past this the comparison is skipped. */
const UNREAD_PAGES = 5;
/** Threads changed here this recently may still be on their way to Gmail: leave them be. */
const SETTLE_MS = 90_000;

/**
 * Read and unread changes made in Gmail, for threads anywhere in the inbox (the newest-page
 * sync above only sees the latest 60). Compares Gmail's unread inbox threads with the ones
 * held as unread and returns those that disagree: read elsewhere, or marked unread elsewhere.
 */
async function unreadMismatches(account: AccountRecord): Promise<string[]> {
  const gmailUnread = new Set<string>();
  let token: string | undefined;
  let complete = false;
  for (let page = 0; page < UNREAD_PAGES; page++) {
    const res = await gmail<{ threads?: { id: string }[]; nextPageToken?: string }>(
      account,
      `/threads?maxResults=100&labelIds=INBOX&labelIds=UNREAD&includeSpamTrash=false${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`,
    );
    for (const t of res.threads ?? []) gmailUnread.add(t.id);
    token = res.nextPageToken;
    if (!token) {
      complete = true;
      break;
    }
  }
  const held = await all<{ external_id: string; unread: number; updated_at: string }>(
    `SELECT external_id, unread, updated_at FROM mail_threads
     WHERE account_id = ? AND external_id IS NOT NULL AND in_inbox = 1 AND trashed = 0`,
    [account.id],
  );
  const settled = Date.now() - SETTLE_MS;
  const out: string[] = [];
  const heldIds = new Set<string>();
  for (const r of held) {
    heldIds.add(r.external_id);
    if (Date.parse(r.updated_at) > settled) continue;
    const here = !!r.unread;
    const there = gmailUnread.has(r.external_id);
    // A full list lets us see "no longer unread there"; a cut-off one only "unread there".
    if (here !== there && (there || complete)) out.push(r.external_id);
  }
  return out;
}

const recipients = (value: string | null): Recipient[] => parseAddressList(value);

/** Stores one Gmail thread: messages, then the thread row from them and Gmail's labels. */
export async function storeGmailThread(
  account: AccountRecord,
  g: GmailThread,
): Promise<{ threadId: string; created: boolean } | null> {
  const messages = g.messages ?? [];
  if (!messages.length) return null;
  const existing = await db()
    .select()
    .from(mailThreads)
    .where(and(eq(mailThreads.accountId, account.id), eq(mailThreads.externalId, g.id)))
    .get();
  const now = nowIso();
  const threadId = existing?.id ?? newId();
  const created = !existing;
  const first_ = messages[0]!;
  const subject = decodeMimeWords(header(first_.payload, "Subject") ?? "") || "(no subject)";
  if (created)
    await db().insert(mailThreads).values({
      id: threadId,
      workspaceId: account.workspaceId,
      userId: account.userId,
      accountId: account.id,
      externalId: g.id,
      subject,
      peopleJson: [],
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    });

  const have = new Map(
    (
      await all<{ id: string; external_id: string }>(
        "SELECT id, external_id FROM mail_messages WHERE thread_id = ?",
        [threadId],
      )
    ).map((r) => [r.external_id, r.id]),
  );
  const contacts: Recipient[] = [];
  for (const m of messages) {
    const labels = new Set(m.labelIds ?? []);
    const unread = labels.has("UNREAD") ? 1 : 0;
    const known = have.get(m.id);
    if (known) {
      await run("UPDATE mail_messages SET unread = ? WHERE id = ?", [unread, known]);
      continue;
    }
    const body = parseBody(m.payload);
    const from = recipients(header(m.payload, "From"))[0] ?? {
      address: account.address,
      name: null,
    };
    const to = recipients(header(m.payload, "To"));
    const cc = recipients(header(m.payload, "Cc"));
    const outgoing = labels.has("SENT") || from.address === account.address;
    const refs = (header(m.payload, "References") ?? "")
      .match(/<([^>]+)>/g)
      ?.map((r) => r.slice(1, -1));
    const sentAt = m.internalDate
      ? new Date(Number(m.internalDate)).toISOString()
      : new Date(header(m.payload, "Date") ?? Date.now()).toISOString();
    const text = body.text ?? (body.html ? htmlToText(body.html) : "");
    await db()
      .insert(mailMessages)
      .values({
        id: newId(),
        threadId,
        accountId: account.id,
        externalId: m.id,
        headerId: header(m.payload, "Message-ID")?.replace(/^<|>$/g, "") ?? null,
        inReplyTo: header(m.payload, "In-Reply-To")?.replace(/^<|>$/g, "") ?? null,
        referencesJson: refs ?? [],
        fromAddress: from.address,
        fromName: from.name ?? null,
        toJson: to,
        ccJson: cc,
        bccJson: recipients(header(m.payload, "Bcc")),
        subject: decodeMimeWords(header(m.payload, "Subject") ?? "") || subject,
        snippet: snippetOf(text) || snippetOf(decodeEntities(m.snippet ?? "")),
        textBody: body.text?.slice(0, 400_000) ?? null,
        htmlBody: body.html?.slice(0, 900_000) ?? null,
        sentAt,
        outgoing: outgoing ? 1 : 0,
        unread,
        attachmentsJson: body.attachments,
        createdAt: now,
      })
      .onConflictDoNothing();
    contacts.push(...(outgoing ? [...to, ...cc] : [from]));
  }
  // Messages deleted at Gmail disappear here too.
  const live = new Set(messages.map((m) => m.id));
  for (const [external, id] of have)
    if (!live.has(external)) await run("DELETE FROM mail_messages WHERE id = ?", [id]);

  // Easel labels mirrored to Gmail ("Easel/…") and set there come back as labels here.
  await adoptGmailLabels(
    account.id,
    threadId,
    messages.flatMap((m) => m.labelIds ?? []),
  );

  const every = (label: string) => messages.every((m) => m.labelIds?.includes(label));
  const some = (label: string) => messages.some((m) => m.labelIds?.includes(label));
  await refreshThread(threadId, {
    starred: some("STARRED") ? 1 : 0,
    inInbox: some("INBOX") ? 1 : 0,
    trashed: every("TRASH") ? 1 : 0,
    spam: some("SPAM") ? 1 : 0,
  });
  await run("UPDATE mail_threads SET history_id = ?, external_id = ? WHERE id = ?", [
    g.historyId ?? null,
    g.id,
    threadId,
  ]);
  if (contacts.length) await noteContacts(ctxOf(account), contacts, now);
  return { threadId, created };
}

async function fetchAndStore(account: AccountRecord, id: string) {
  const g = await gmail<GmailThread>(account, `/threads/${id}?format=full`);
  return storeGmailThread(account, g);
}

async function inChunks<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  for (const group of chunked(items, size)) await Promise.all(group.map(fn));
}

const BACKFILL_PAGE = 50;

/**
 * One page of the whole mailbox (everything but Spam and Trash), oldest pages last: the
 * threads on it Easel doesn't hold yet are fetched and stored. Ordinary sync only ever looks
 * at the newest inbox and sent mail; this is how the rest arrives after connecting.
 */
export async function gmailBackfillPage(
  account: AccountRecord,
  pageToken: string | null,
): Promise<{ next: string | null; stored: number; listed: number }> {
  try {
    const res = await gmail<{ threads?: { id: string }[]; nextPageToken?: string }>(
      account,
      `/threads?maxResults=${BACKFILL_PAGE}&includeSpamTrash=false${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
    );
    const ids = (res.threads ?? []).map((t) => t.id);
    const held = new Set<string>();
    for (const slice of chunked(ids))
      for (const r of await all<{ external_id: string }>(
        `SELECT external_id FROM mail_threads WHERE account_id = ? AND external_id IN (${placeholders(slice)})`,
        [account.id, ...slice],
      ))
        held.add(r.external_id);
    let stored = 0;
    await inChunks(
      ids.filter((id) => !held.has(id)),
      5,
      async (id) => {
        try {
          if (await fetchAndStore(account, id)) stored++;
        } catch (e) {
          if (e instanceof GmailAuthError) throw e;
          // A thread that vanished between list and get is simply skipped.
        }
      },
    );
    return { next: res.nextPageToken ?? null, stored, listed: ids.length };
  } catch (e) {
    if (e instanceof GmailAuthError)
      throw new ProviderAuthError("Google needs you to reconnect this account");
    throw e;
  }
}

/** One pass: the newest inbox and sent threads, refetching those whose historyId moved. */
const SEND_AS_EVERY_MS = 6 * 3_600_000;

/**
 * Gmail's "Send mail as" addresses (a custom-domain address added in Gmail settings, say),
 * kept on the account so compose can offer them. Verified ones only; refreshed a few times a day.
 */
async function refreshSendAs(account: AccountRecord): Promise<void> {
  const config = (account.configJson ?? {}) as Record<string, unknown>;
  const at = typeof config.sendAsAt === "string" ? Date.parse(config.sendAsAt) : 0;
  if (Date.now() - at < SEND_AS_EVERY_MS) return;
  const res = await gmail<{
    sendAs?: {
      sendAsEmail: string;
      displayName?: string;
      isPrimary?: boolean;
      verificationStatus?: string;
    }[];
  }>(account, "/settings/sendAs");
  const sendAs = (res.sendAs ?? [])
    .filter((x) => !x.isPrimary && (!x.verificationStatus || x.verificationStatus === "accepted"))
    .map((x) => ({ address: x.sendAsEmail.toLowerCase(), name: x.displayName?.trim() || null }));
  const next = { ...config, sendAs, sendAsAt: new Date().toISOString() };
  await run("UPDATE mail_accounts SET config_json = ? WHERE id = ?", [
    JSON.stringify(next),
    account.id,
  ]);
  account.configJson = next;
}

async function gmailSync(account: AccountRecord): Promise<SyncResult> {
  await refreshSendAs(account).catch((e) =>
    console.error("gmail sendAs refresh failed", account.id, (e as Error)?.message),
  );
  try {
    const [inbox, sent] = await Promise.all([
      listIds(account, "INBOX", INBOX_PAGE),
      listIds(account, "SENT", SENT_PAGE),
    ]);
    const listed = new Map([...sent, ...inbox].map((t) => [t.id, t]));
    const stored = new Map<string, string | null>();
    for (const slice of chunked([...listed.keys()])) {
      for (const r of await all<{ external_id: string; history_id: string | null }>(
        `SELECT external_id, history_id FROM mail_threads WHERE account_id = ? AND external_id IN (${placeholders(slice)})`,
        [account.id, ...slice],
      ))
        stored.set(r.external_id, r.history_id);
    }
    const changed = [...listed.values()]
      .filter((t) => !stored.has(t.id) || stored.get(t.id) !== (t.historyId ?? null))
      .map((t) => t.id);

    // Inbox threads we hold that Gmail no longer lists were archived or deleted elsewhere.
    // A full page means older inbox threads fall outside it: only look inside the window.
    const windowIds = inbox.map((t) => t.id).slice(0, 80);
    const bounded = inbox.length >= INBOX_PAGE && windowIds.length > 0;
    const staleRows = await all<{ external_id: string }>(
      `SELECT external_id FROM mail_threads
       WHERE account_id = ? AND in_inbox = 1 AND trashed = 0 AND external_id IS NOT NULL
       ${
         bounded
           ? `AND last_message_at >= COALESCE((SELECT MIN(last_message_at) FROM mail_threads WHERE account_id = ? AND external_id IN (${placeholders(windowIds)})), '')`
           : ""
       }
       ORDER BY last_message_at DESC LIMIT 60`,
      bounded ? [account.id, account.id, ...windowIds] : [account.id],
    );
    const stale = staleRows.map((r) => r.external_id).filter((id) => !listed.has(id));

    const reconcile = await unreadMismatches(account).catch((e) => {
      if (e instanceof GmailAuthError) throw e;
      console.error("gmail unread check failed", account.id, (e as Error)?.message);
      return [] as string[];
    });
    const work = [...new Set([...reconcile, ...changed, ...stale])].slice(0, MAX_FETCH);
    const fresh: string[] = [];
    await inChunks(work, 6, async (id) => {
      try {
        const res = await fetchAndStore(account, id);
        if (res?.created) fresh.push(res.threadId);
      } catch (e) {
        if (e instanceof GmailAuthError) throw e;
        // A thread deleted between list and get: drop our copy.
        const gone = await first<{ id: string }>(
          "SELECT id FROM mail_threads WHERE account_id = ? AND external_id = ?",
          [account.id, id],
        );
        if (gone) {
          await run("DELETE FROM mail_messages WHERE thread_id = ?", [gone.id]);
          await refreshThread(gone.id);
        }
      }
    });
    return { fetched: work.length, created: fresh };
  } catch (e) {
    if (e instanceof GmailAuthError)
      throw new ProviderAuthError("Google needs you to reconnect this account");
    throw e;
  }
}

/** Mirrors a thread change onto Gmail. Best effort: our copy is already updated. */
async function gmailPushPatch(
  account: AccountRecord,
  externalId: string,
  patch: ThreadPatch,
): Promise<void> {
  const add: string[] = [];
  const remove: string[] = [];
  const flag = (label: string, on: boolean | undefined, inverse = false) => {
    if (on === undefined) return;
    (on !== inverse ? add : remove).push(label);
  };
  flag("UNREAD", patch.unread);
  flag("STARRED", patch.starred);
  flag("INBOX", patch.inInbox);
  flag("SPAM", patch.spam);
  if (patch.spam) remove.push("INBOX");
  const push = async () => {
    if (patch.trashed !== undefined)
      await gmail(account, `/threads/${externalId}/${patch.trashed ? "trash" : "untrash"}`, {
        method: "POST",
      });
    if (add.length || remove.length)
      await gmail(account, `/threads/${externalId}/modify`, {
        method: "POST",
        json: { addLabelIds: add, removeLabelIds: remove },
      });
  };
  try {
    await push();
  } catch (e) {
    // One more try: a lost write leaves Gmail unread, and the next sync would bring that back.
    if (e instanceof GmailAuthError) {
      console.error("mail write-through failed", account.id, (e as Error)?.message);
      return;
    }
    try {
      await push();
    } catch (e2) {
      console.error("mail write-through failed", account.id, (e2 as Error)?.message);
    }
  }
}

async function gmailSend(account: AccountRecord, mail: OutgoingMail) {
  const raw = buildMime({
    from: mail.from,
    to: mail.to,
    cc: mail.cc,
    bcc: mail.bcc,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    attachments: mail.attachments,
    messageId: `${newId().toLowerCase()}@${mail.from.address.split("@")[1] ?? account.address.split("@")[1]}`,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
  });
  const threadExternal = mail.threadId
    ? (
        await first<{ external_id: string | null }>(
          "SELECT external_id FROM mail_threads WHERE id = ?",
          [mail.threadId],
        )
      )?.external_id
    : null;
  const sent = await gmail<{ id: string; threadId: string }>(account, "/messages/send", {
    method: "POST",
    json: { raw: base64Url(raw), ...(threadExternal ? { threadId: threadExternal } : {}) },
  });
  const g = await gmail<GmailThread>(account, `/threads/${sent.threadId}?format=full`);
  const stored = await storeGmailThread(account, g);
  if (!stored) throw new Error("Gmail sent the message but it didn’t come back");
  const row = await first<{ id: string }>(
    "SELECT id FROM mail_messages WHERE account_id = ? AND external_id = ?",
    [account.id, sent.id],
  );
  return { threadId: stored.threadId, messageId: row?.id ?? sent.id };
}

async function gmailAttachment(
  account: AccountRecord,
  message: MessageRecord,
  attachmentId: string,
): Promise<BodyInit> {
  if (!message.externalId) throw new Error("Attachment not found");
  const res = await gmail<{ data: string }>(
    account,
    `/messages/${message.externalId}/attachments/${attachmentId}`,
  );
  const bin = atob(res.data.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ── Labels ──────────────────────────────────────────────────────────────────────────────────

/** Our labels live under one parent in Gmail, so they don't mix with the member's own. */
const remoteName = (label: LabelRef) => `Easel/${label.name.replace(/\//g, "-")}`;

async function adoptGmailLabels(accountId: string, threadId: string, remoteIds: string[]) {
  const ids = [...new Set(remoteIds)].filter((id) => id.startsWith("Label_"));
  if (!ids.length) return;
  const mapped = await all<{ label_id: string }>(
    `SELECT label_id FROM mail_label_remote WHERE account_id = ? AND remote_id IN (${placeholders(ids)})`,
    [accountId, ...ids],
  );
  const now = nowIso();
  for (const r of mapped)
    await run(
      "INSERT INTO mail_thread_labels (thread_id, label_id, auto, created_at) VALUES (?, ?, 0, ?) ON CONFLICT (thread_id, label_id) DO NOTHING",
      [threadId, r.label_id, now],
    );
}

/** The Gmail label for one of ours: remembered, found by name, or made. */
async function gmailLabelFor(account: AccountRecord, label: LabelRef): Promise<string | null> {
  const mapped = await first<{ remote_id: string }>(
    "SELECT remote_id FROM mail_label_remote WHERE account_id = ? AND label_id = ?",
    [account.id, label.id],
  );
  if (mapped) return mapped.remote_id;
  const name = remoteName(label);
  const existing = await gmail<{ labels?: { id: string; name: string }[] }>(account, "/labels");
  let id = existing.labels?.find((l) => l.name.toLowerCase() === name.toLowerCase())?.id ?? null;
  if (!id) {
    const created = await gmail<{ id: string }>(account, "/labels", {
      method: "POST",
      json: { name, labelListVisibility: "labelShow", messageListVisibility: "show" },
    });
    id = created.id;
  }
  await run(
    "INSERT INTO mail_label_remote (account_id, label_id, remote_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
    [account.id, label.id, id, nowIso()],
  );
  return id;
}

async function gmailPushLabels(
  account: AccountRecord,
  externalThreadId: string,
  add: LabelRef[],
  remove: LabelRef[],
): Promise<void> {
  const addLabelIds = (await Promise.all(add.map((l) => gmailLabelFor(account, l)))).filter(
    (id): id is string => !!id,
  );
  const removeLabelIds: string[] = [];
  for (const l of remove) {
    const mapped = await first<{ remote_id: string }>(
      "SELECT remote_id FROM mail_label_remote WHERE account_id = ? AND label_id = ?",
      [account.id, l.id],
    );
    if (mapped) removeLabelIds.push(mapped.remote_id);
  }
  if (!addLabelIds.length && !removeLabelIds.length) return;
  await gmail(account, `/threads/${externalThreadId}/modify`, {
    method: "POST",
    json: { addLabelIds, removeLabelIds },
  });
}

// ── Push (Pub/Sub) ──────────────────────────────────────────────────────────────────────────

/**
 * Keeps a Gmail push subscription (users.watch) alive. Gmail lets one lapse after seven days,
 * so the cron renews any within a day of it. Without GOOGLE_PUBSUB_TOPIC this does nothing and
 * the account is polled as before.
 */
async function gmailMaintain(account: AccountRecord): Promise<void> {
  const topic = env().GOOGLE_PUBSUB_TOPIC;
  if (!topic) return;
  if (account.pushExpiresAt && Date.parse(account.pushExpiresAt) - Date.now() > 86_400_000) return;
  const res = await gmail<{ historyId: string; expiration: string }>(account, "/watch", {
    method: "POST",
    json: { topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "include" },
  });
  await run("UPDATE mail_accounts SET push_expires_at = ? WHERE id = ?", [
    new Date(Number(res.expiration)).toISOString(),
    account.id,
  ]);
}

async function gmailDisconnect(account: AccountRecord): Promise<void> {
  if (account.pushExpiresAt)
    await gmail(account, "/stop", { method: "POST" }).catch(() => undefined);
  await revokeGrant(account);
}

export const gmailProvider: MailProvider = {
  kind: "gmail",
  sync: gmailSync,
  send: gmailSend,
  pushPatch: gmailPushPatch,
  pushLabels: gmailPushLabels,
  attachment: gmailAttachment,
  disconnect: gmailDisconnect,
  maintain: gmailMaintain,
};
