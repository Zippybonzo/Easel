import { newId } from "@/lib/ids";
import { decodeMimeWords, htmlToText, parseAddressList, snippetOf } from "@/lib/mail/addresses";
import type { Recipient, ThreadPatch } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { all, db, first, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { type mailAccounts, mailMessages, mailThreads } from "../db/schema";
import { enqueue } from "../queue/producer";
import {
  GmailAuthError,
  type GmailMessage,
  type GmailThread,
  decodeBase64Url,
  gmail,
  header,
  parseBody,
} from "./google";
import { type MailAccountRow, type MailCtx, noteContacts, refreshThread } from "./store";
import { announceNewThread, publishMail } from "./stream";

/**
 * Gmail → Easel. Each pass lists the newest threads, refetches the ones whose historyId moved
 * and refreshes inbox threads that dropped out of the list (archived elsewhere). Cheap when
 * nothing changed: one list call per label. Changes made here go back with `pushThreadPatch`.
 */

type AccountRecord = typeof mailAccounts.$inferSelect;

const INBOX_PAGE = 60;
const SENT_PAGE = 20;
/** Full thread fetches per pass: stays well inside a Worker's subrequest budget. */
const MAX_FETCH = 36;
const STALE_MS = 3 * 60_000;

const asRow = (a: AccountRecord): MailAccountRow => ({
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

/** One sync pass. Returns how many threads were fetched. Never throws: state is on the account. */
export async function syncAccount(account: AccountRecord): Promise<number> {
  if (account.kind !== "gmail") {
    await run("UPDATE mail_accounts SET last_synced_at = ? WHERE id = ?", [nowIso(), account.id]);
    return 0;
  }
  if (
    account.syncState === "syncing" &&
    account.syncStartedAt &&
    Date.now() - Date.parse(account.syncStartedAt) < STALE_MS
  )
    return 0;
  const started = nowIso();
  await run("UPDATE mail_accounts SET sync_state = 'syncing', sync_started_at = ? WHERE id = ?", [
    started,
    account.id,
  ]);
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

    const work = [...changed, ...stale].slice(0, MAX_FETCH);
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
    for (const threadId of fresh) {
      await announceNewThread(threadId);
      await enqueue({ type: "mail_autolabel", threadId });
    }
    // Anything else that moved (read elsewhere, archived on the phone) just refreshes the tab.
    if (work.length > fresh.length)
      publishMail(account.workspaceId, account.userId, { kind: "changed" });
    await run(
      "UPDATE mail_accounts SET sync_state = 'idle', sync_error = NULL, last_synced_at = ? WHERE id = ?",
      [nowIso(), account.id],
    );
    return work.length;
  } catch (e) {
    const auth = e instanceof GmailAuthError;
    await run("UPDATE mail_accounts SET sync_state = ?, sync_error = ? WHERE id = ?", [
      auth ? "needs_reauth" : "error",
      auth
        ? "Google needs you to reconnect this account"
        : ((e as Error)?.message?.slice(0, 200) ?? "Sync failed"),
      account.id,
    ]);
    console.error("mail sync failed", account.id, (e as Error)?.message);
    return 0;
  }
}

/** Mirrors a thread change onto Gmail. Best effort: our copy is already updated. */
export async function pushThreadPatch(
  account: AccountRecord,
  externalId: string,
  patch: ThreadPatch,
): Promise<void> {
  if (account.kind !== "gmail") return;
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
  try {
    if (patch.trashed !== undefined)
      await gmail(account, `/threads/${externalId}/${patch.trashed ? "trash" : "untrash"}`, {
        method: "POST",
      });
    if (add.length || remove.length)
      await gmail(account, `/threads/${externalId}/modify`, {
        method: "POST",
        json: { addLabelIds: add, removeLabelIds: remove },
      });
  } catch (e) {
    console.error("mail write-through failed", account.id, (e as Error)?.message);
  }
}

export async function gmailAttachment(
  account: AccountRecord,
  messageExternalId: string,
  attachmentId: string,
): Promise<Uint8Array> {
  const res = await gmail<{ data: string }>(
    account,
    `/messages/${messageExternalId}/attachments/${attachmentId}`,
  );
  const bin = atob(res.data.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export { decodeBase64Url, asRow };
export type { GmailMessage };

/** Cron: queue a sync for every connected Gmail inbox that can still sync. */
export async function queueDueSyncs(): Promise<number> {
  const rows = await all<{ id: string }>(
    "SELECT id FROM mail_accounts WHERE kind = 'gmail' AND sync_state != 'needs_reauth'",
  );
  for (const r of rows) await enqueue({ type: "mail_sync", accountId: r.id });
  return rows.length;
}
