import { newId } from "@/lib/ids";
import { displayName, htmlToText, snippetOf, subjectKey } from "@/lib/mail/addresses";
import type {
  MailFolder,
  MessageDTO,
  Recipient,
  ThreadPatch,
  ThreadQuery,
  ThreadRow,
  ViewFilter,
} from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import { all, db, first, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { mailContacts, mailMessages, mailThreads } from "../db/schema";
import { enqueue } from "../queue/producer";

/** Threads and messages: reading, writing and the rules for which folder a thread is in. */

export type MailCtx = { workspaceId: string; userId: string };

export type MailAccountRow = {
  id: string;
  workspaceId: string;
  userId: string;
  kind: import("@/lib/mail/types").MailAccountKind;
  address: string;
  name: string;
};

type RawThread = {
  id: string;
  account_id: string;
  subject: string;
  snippet: string;
  people_json: string;
  last_message_at: string;
  message_count: number;
  unread: number;
  starred: number;
  in_inbox: number;
  trashed: number;
  spam: number;
  has_attachment: number;
  summary: string | null;
};

// ── Folder rules ────────────────────────────────────────────────────────────

/** The WHERE fragment (on alias `t`) for each built-in folder. */
export const FOLDER_SQL: Record<MailFolder, string> = {
  inbox: "t.in_inbox = 1 AND t.trashed = 0 AND t.spam = 0",
  starred: "t.starred = 1 AND t.trashed = 0 AND t.spam = 0",
  sent: "t.has_sent = 1 AND t.trashed = 0 AND t.spam = 0",
  archive: "t.in_inbox = 0 AND t.trashed = 0 AND t.spam = 0",
  spam: "t.spam = 1 AND t.trashed = 0",
  trash: "t.trashed = 1",
  all: "t.trashed = 0 AND t.spam = 0",
  // Drafts live in their own table; no thread is "in" them.
  drafts: "1 = 0",
};

/** The WHERE clause and bound values for a view's filter, for one member. */
export function filterSql(ctx: MailCtx, filter: ViewFilter): { where: string; args: unknown[] } {
  const where = [
    "t.workspace_id = ?",
    "t.user_id = ?",
    FOLDER_SQL[filter.folder] ?? FOLDER_SQL.all,
  ];
  const args: unknown[] = [ctx.workspaceId, ctx.userId];
  if (filter.accountId) {
    where.push("t.account_id = ?");
    args.push(filter.accountId);
  }
  for (const id of filter.labelIds ?? []) {
    where.push(
      "EXISTS (SELECT 1 FROM mail_thread_labels l WHERE l.thread_id = t.id AND l.label_id = ?)",
    );
    args.push(id);
  }
  for (const id of filter.notLabelIds ?? []) {
    where.push(
      "NOT EXISTS (SELECT 1 FROM mail_thread_labels l WHERE l.thread_id = t.id AND l.label_id = ?)",
    );
    args.push(id);
  }
  if (filter.unread) where.push("t.unread = 1");
  if (filter.starred) where.push("t.starred = 1");
  if (filter.hasAttachment) where.push("t.has_attachment = 1");
  if (filter.from?.trim()) {
    // instr, not LIKE: D1 caps LIKE pattern length, and typed text or an address can exceed it.
    where.push("instr(lower(t.people_json), ?) > 0");
    args.push(filter.from.trim().toLowerCase());
  }
  if (filter.q?.trim()) {
    for (const term of filter.q.trim().split(/\s+/).slice(0, 6)) {
      where.push(
        "(instr(lower(t.subject), ?) > 0 OR instr(lower(t.snippet), ?) > 0 OR instr(lower(t.people_json), ?) > 0)",
      );
      const t = term.toLowerCase();
      args.push(t, t, t);
    }
  }
  return { where: where.join(" AND "), args };
}

// ── Reading ─────────────────────────────────────────────────────────────────

async function labelsFor(threadIds: string[]) {
  const out = new Map<string, { ids: string[]; auto: string[] }>();
  for (const slice of chunked(threadIds)) {
    const rows = await all<{ thread_id: string; label_id: string; auto: number }>(
      `SELECT thread_id, label_id, auto FROM mail_thread_labels WHERE thread_id IN (${placeholders(slice)})`,
      slice,
    );
    for (const r of rows) {
      const entry = out.get(r.thread_id) ?? { ids: [], auto: [] };
      entry.ids.push(r.label_id);
      if (r.auto) entry.auto.push(r.label_id);
      out.set(r.thread_id, entry);
    }
  }
  return out;
}

async function toRows(raw: RawThread[]): Promise<ThreadRow[]> {
  const labels = await labelsFor(raw.map((r) => r.id));
  return raw.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    subject: r.subject,
    snippet: r.snippet,
    people: JSON.parse(r.people_json || "[]"),
    lastMessageAt: r.last_message_at,
    messageCount: r.message_count,
    unread: !!r.unread,
    starred: !!r.starred,
    inInbox: !!r.in_inbox,
    trashed: !!r.trashed,
    spam: !!r.spam,
    hasAttachment: !!r.has_attachment,
    summary: r.summary,
    labelIds: labels.get(r.id)?.ids ?? [],
    autoLabelIds: labels.get(r.id)?.auto ?? [],
  }));
}

const COLUMNS =
  "t.id, t.account_id, t.subject, t.snippet, t.people_json, t.last_message_at, t.message_count, t.unread, t.starred, t.in_inbox, t.trashed, t.spam, t.has_attachment, t.summary";

export async function listThreads(
  ctx: MailCtx,
  filter: ViewFilter,
  query: Pick<ThreadQuery, "sort" | "cursor" | "limit">,
): Promise<{ threads: ThreadRow[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
  const { where, args } = filterSql(ctx, filter);
  const oldest = query.sort === "oldest";
  const cursor = query.cursor?.split("|");
  const paged =
    cursor?.length === 2 ? ` AND (t.last_message_at, t.id) ${oldest ? ">" : "<"} (?, ?)` : "";
  const rows = await all<RawThread>(
    `SELECT ${COLUMNS} FROM mail_threads t WHERE ${where}${paged}
     ORDER BY t.last_message_at ${oldest ? "ASC" : "DESC"}, t.id ${oldest ? "ASC" : "DESC"} LIMIT ?`,
    [...args, ...(paged ? [cursor![0], cursor![1]] : []), limit + 1],
  );
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    threads: await toRows(page),
    nextCursor: more && last ? `${last.last_message_at}|${last.id}` : null,
  };
}

export async function countThreads(ctx: MailCtx, filter: ViewFilter) {
  const { where, args } = filterSql(ctx, filter);
  const row = await first<{ n: number; u: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(t.unread), 0) AS u FROM mail_threads t WHERE ${where}`,
    args,
  );
  return { count: row?.n ?? 0, unread: row?.u ?? 0 };
}

export async function getThreadRow(ctx: MailCtx, id: string): Promise<ThreadRow | null> {
  const raw = await first<RawThread>(
    `SELECT ${COLUMNS} FROM mail_threads t WHERE t.id = ? AND t.workspace_id = ? AND t.user_id = ?`,
    [id, ctx.workspaceId, ctx.userId],
  );
  return raw ? (await toRows([raw]))[0]! : null;
}

export async function threadMessages(threadId: string): Promise<MessageDTO[]> {
  const rows = await db()
    .select()
    .from(mailMessages)
    .where(eq(mailMessages.threadId, threadId))
    .orderBy(mailMessages.sentAt);
  return rows.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    from: { address: m.fromAddress, name: m.fromName },
    to: m.toJson,
    cc: m.ccJson,
    bcc: m.bccJson,
    subject: m.subject,
    sentAt: m.sentAt,
    outgoing: !!m.outgoing,
    unread: !!m.unread,
    html: m.htmlBody,
    text: m.textBody,
    snippet: m.snippet,
    attachments: m.attachmentsJson.map((a, index) => ({
      index,
      filename: a.filename,
      type: a.type,
      size: a.size,
      inline: a.inline,
      contentId: a.contentId,
    })),
    headerId: m.headerId,
  }));
}

/** Folder totals for the rail, in one pass. */
export async function folderCounts(ctx: MailCtx) {
  const keys = ["inbox", "starred", "sent", "archive", "spam", "trash", "all"] as const;
  const select = keys
    .map(
      (k) =>
        `SUM(CASE WHEN ${FOLDER_SQL[k]} THEN 1 ELSE 0 END) AS ${k}_n, SUM(CASE WHEN ${FOLDER_SQL[k]} AND t.unread = 1 THEN 1 ELSE 0 END) AS ${k}_u`,
    )
    .join(", ");
  const row =
    (await first<Record<string, number | null>>(
      `SELECT ${select} FROM mail_threads t WHERE t.workspace_id = ? AND t.user_id = ?`,
      [ctx.workspaceId, ctx.userId],
    )) ?? {};
  const out = {} as Record<MailFolder, { count: number; unread: number }>;
  for (const k of keys) out[k] = { count: row[`${k}_n`] ?? 0, unread: row[`${k}_u`] ?? 0 };
  out.drafts = { count: 0, unread: 0 };
  return out;
}

export async function accountUnread(ctx: MailCtx): Promise<Map<string, number>> {
  const rows = await all<{ account_id: string; n: number }>(
    `SELECT account_id, COUNT(*) AS n FROM mail_threads t
     WHERE ${FOLDER_SQL.inbox} AND t.unread = 1 AND t.workspace_id = ? AND t.user_id = ? GROUP BY account_id`,
    [ctx.workspaceId, ctx.userId],
  );
  return new Map(rows.map((r) => [r.account_id, r.n]));
}

// ── Writing ─────────────────────────────────────────────────────────────────

export type IncomingMessage = {
  externalId?: string | null;
  headerId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  from: Recipient;
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  text: string | null;
  html: string | null;
  sentAt: string;
  outgoing: boolean;
  unread: boolean;
  attachments: {
    filename: string;
    type: string;
    size: number;
    inline: boolean;
    contentId: string | null;
    ref: string;
  }[];
  rawKey?: string | null;
};

const MAX_HTML = 900_000;
const MAX_TEXT = 400_000;

const snippetFor = (m: IncomingMessage): string =>
  snippetOf(m.text?.trim() || (m.html ? htmlToText(m.html) : ""));

/** "Re: x", "Fwd: x", "AW: x"… */
export const looksLikeReply = (subject: string | null | undefined): boolean =>
  /^\s*(re|fwd?|aw|sv|vs|antw)\s*(\[\d+\])?\s*:/i.test(subject ?? "");

/** Where a worker message belongs: the thread it replies to, else a recent one on the subject. */
async function findThread(
  account: MailAccountRow,
  m: IncomingMessage,
): Promise<{ id: string } | null> {
  const refs = [...(m.references ?? []), ...(m.inReplyTo ? [m.inReplyTo] : [])].filter(Boolean);
  for (const slice of chunked(refs, 40)) {
    const hit = await first<{ thread_id: string }>(
      `SELECT thread_id FROM mail_messages WHERE account_id = ? AND header_id IN (${placeholders(slice)}) LIMIT 1`,
      [account.id, ...slice],
    );
    if (hit) return { id: hit.thread_id };
  }
  // No reply headers we know (some clients drop them): a message that *says* it is a reply
  // ("Re: …", "Fwd: …") joins a recent conversation on the same subject with the same other
  // party. A fresh message never does: receipts, alerts and newsletters reuse subjects, and
  // joining on the sender alone merged unrelated mail into one conversation.
  if (!looksLikeReply(m.subject)) return null;
  const key = subjectKey(m.subject);
  if (!key) return null;
  const other = (m.outgoing ? m.to[0]?.address : m.from.address)?.toLowerCase();
  if (!other) return null;
  const since = new Date(Date.parse(m.sentAt) - 14 * 86_400_000).toISOString();
  return first<{ id: string }>(
    `SELECT id FROM mail_threads WHERE account_id = ? AND subject_key = ? AND last_message_at >= ?
       AND instr(lower(people_json), ?) > 0 ORDER BY last_message_at DESC LIMIT 1`,
    [account.id, key, since, other],
  );
}

/** Recomputes a thread's row from its messages. `flags` are what only the provider knows. */
export async function refreshThread(
  threadId: string,
  flags: Partial<
    Pick<typeof mailThreads.$inferInsert, "starred" | "inInbox" | "trashed" | "spam">
  > = {},
): Promise<void> {
  const msgs = await db()
    .select()
    .from(mailMessages)
    .where(eq(mailMessages.threadId, threadId))
    .orderBy(mailMessages.sentAt);
  if (!msgs.length) {
    await run("DELETE FROM mail_threads WHERE id = ?", [threadId]);
    await run("DELETE FROM mail_thread_labels WHERE thread_id = ?", [threadId]);
    return;
  }
  const lastMsg = msgs[msgs.length - 1]!;
  const people: { name: string; address: string; outgoing: boolean }[] = [];
  const seen = new Set<string>();
  const allOutgoing = msgs.every((m) => m.outgoing);
  for (const m of msgs) {
    const list = allOutgoing
      ? m.toJson.map((r) => ({ name: displayName(r), address: r.address, outgoing: false }))
      : [
          {
            name: displayName({ name: m.fromName, address: m.fromAddress }),
            address: m.fromAddress,
            outgoing: !!m.outgoing,
          },
        ];
    for (const p of list) {
      if (seen.has(p.address)) continue;
      seen.add(p.address);
      people.push(p);
    }
  }
  await db()
    .update(mailThreads)
    .set({
      subject: msgs[0]!.subject || "(no subject)",
      subjectKey: subjectKey(msgs[0]!.subject),
      snippet: lastMsg.snippet,
      peopleJson: people.slice(0, 5),
      lastMessageAt: lastMsg.sentAt,
      messageCount: msgs.length,
      unread: msgs.some((m) => m.unread) ? 1 : 0,
      hasSent: msgs.some((m) => m.outgoing) ? 1 : 0,
      hasAttachment: msgs.some((m) => m.attachmentsJson.some((a) => !a.inline)) ? 1 : 0,
      updatedAt: nowIso(),
      ...flags,
    })
    .where(eq(mailThreads.id, threadId));
  // Its emails' pages catch up in the background (queue): sync and inbound stay quick.
  await enqueue({ type: "mail_mirror", threadId, force: true });
}

export async function noteContacts(
  ctx: MailCtx,
  people: Recipient[],
  at: string,
  outgoing = false,
): Promise<void> {
  const seen = new Map<string, Recipient>();
  for (const p of people) if (p.address && !seen.has(p.address)) seen.set(p.address, p);
  for (const p of seen.values()) {
    await db()
      .insert(mailContacts)
      .values({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        address: p.address,
        name: p.name ?? null,
        uses: 1,
        sent: outgoing ? 1 : 0,
        lastAt: at,
      })
      .onConflictDoUpdate({
        target: [mailContacts.workspaceId, mailContacts.userId, mailContacts.address],
        set: {
          uses: sqlInc(),
          ...(outgoing ? { sent: sql`${mailContacts.sent} + 1` } : {}),
          lastAt: at,
          ...(p.name ? { name: p.name } : {}),
        },
      });
  }
}

import { sql } from "drizzle-orm";
const sqlInc = () => sql`${mailContacts.uses} + 1`;

/**
 * Files a message from a worker address (received, or sent from one) into its thread, creating
 * the thread when there is none. Returns null for a message already stored (a redelivery).
 */
export async function recordMessage(
  account: MailAccountRow,
  m: IncomingMessage,
  options: { spam?: boolean; threadId?: string | null } = {},
): Promise<{ threadId: string; messageId: string; newThread: boolean } | null> {
  const ctx = { workspaceId: account.workspaceId, userId: account.userId };
  if (m.headerId) {
    const dupe = await first<{ id: string }>(
      "SELECT id FROM mail_messages WHERE account_id = ? AND header_id = ? LIMIT 1",
      [account.id, m.headerId],
    );
    if (dupe) return null;
  }
  const now = nowIso();
  const found = options.threadId ? { id: options.threadId } : await findThread(account, m);
  const threadId = found?.id ?? newId();
  if (!found) {
    await db()
      .insert(mailThreads)
      .values({
        id: threadId,
        workspaceId: account.workspaceId,
        userId: account.userId,
        accountId: account.id,
        subject: m.subject || "(no subject)",
        subjectKey: subjectKey(m.subject),
        snippet: snippetFor(m),
        peopleJson: [],
        lastMessageAt: m.sentAt,
        unread: m.unread ? 1 : 0,
        inInbox: m.outgoing || options.spam ? 0 : 1,
        spam: options.spam ? 1 : 0,
        createdAt: now,
        updatedAt: now,
      });
  }
  const messageId = newId();
  await db()
    .insert(mailMessages)
    .values({
      id: messageId,
      threadId,
      accountId: account.id,
      externalId: m.externalId ?? null,
      headerId: m.headerId ?? null,
      inReplyTo: m.inReplyTo ?? null,
      referencesJson: m.references ?? [],
      fromAddress: m.from.address,
      fromName: m.from.name ?? null,
      toJson: m.to,
      ccJson: m.cc,
      bccJson: m.bcc,
      subject: m.subject || "(no subject)",
      snippet: snippetFor(m),
      textBody: m.text?.slice(0, MAX_TEXT) ?? null,
      htmlBody: m.html?.slice(0, MAX_HTML) ?? null,
      sentAt: m.sentAt,
      outgoing: m.outgoing ? 1 : 0,
      unread: m.unread ? 1 : 0,
      attachmentsJson: m.attachments,
      rawKey: m.rawKey ?? null,
      createdAt: now,
    });
  // A reply on an archived conversation brings it back to the inbox.
  await refreshThread(threadId, found && !m.outgoing && !options.spam ? { inInbox: 1 } : {});
  await noteContacts(ctx, m.outgoing ? [...m.to, ...m.cc] : [m.from], m.sentAt, m.outgoing);
  return { threadId, messageId, newThread: !found };
}

// ── Patching ────────────────────────────────────────────────────────────────

/** Updates threads the member owns; returns the ones that changed, for write-through. */
export async function applyPatch(
  ctx: MailCtx,
  ids: string[],
  patch: ThreadPatch,
): Promise<{ id: string; accountId: string; externalId: string | null }[]> {
  if (!ids.length) return [];
  const owned: { id: string; account_id: string; external_id: string | null }[] = [];
  for (const slice of chunked(ids)) {
    owned.push(
      ...(await all<{ id: string; account_id: string; external_id: string | null }>(
        `SELECT id, account_id, external_id FROM mail_threads WHERE workspace_id = ? AND user_id = ? AND id IN (${placeholders(slice)})`,
        [ctx.workspaceId, ctx.userId, ...slice],
      )),
    );
  }
  if (!owned.length) return [];
  const set: Partial<typeof mailThreads.$inferInsert> = { updatedAt: nowIso() };
  if (patch.unread !== undefined) set.unread = patch.unread ? 1 : 0;
  if (patch.starred !== undefined) set.starred = patch.starred ? 1 : 0;
  if (patch.inInbox !== undefined) set.inInbox = patch.inInbox ? 1 : 0;
  if (patch.trashed !== undefined) set.trashed = patch.trashed ? 1 : 0;
  if (patch.spam !== undefined) {
    set.spam = patch.spam ? 1 : 0;
    if (patch.spam) set.inInbox = 0;
  }
  const real = owned.map((o) => o.id);
  await db().update(mailThreads).set(set).where(inArray(mailThreads.id, real));
  if (patch.unread === false)
    await db().update(mailMessages).set({ unread: 0 }).where(inArray(mailMessages.threadId, real));
  else if (patch.unread === true)
    // The thread flag is derived from its emails (and Mail's pages show them one by one), so
    // "unread" has to land on an email: the newest one received, like Gmail does.
    for (const id of real)
      await run(
        `UPDATE mail_messages SET unread = 1 WHERE id = (
           SELECT id FROM mail_messages WHERE thread_id = ? AND outgoing = 0
           ORDER BY sent_at DESC LIMIT 1)`,
        [id],
      );
  const now = nowIso();
  for (const labelId of patch.removeLabelIds ?? [])
    for (const slice of chunked(real))
      await run(
        `DELETE FROM mail_thread_labels WHERE label_id = ? AND thread_id IN (${placeholders(slice)})`,
        [labelId, ...slice],
      );
  for (const labelId of patch.addLabelIds ?? [])
    for (const id of real)
      await run(
        "INSERT INTO mail_thread_labels (thread_id, label_id, auto, created_at) VALUES (?, ?, 0, ?) ON CONFLICT (thread_id, label_id) DO UPDATE SET auto = 0",
        [id, labelId, now],
      );
  return owned.map((o) => ({ id: o.id, accountId: o.account_id, externalId: o.external_id }));
}

export async function ownedThread(ctx: MailCtx, id: string) {
  return db()
    .select()
    .from(mailThreads)
    .where(
      and(
        eq(mailThreads.id, id),
        eq(mailThreads.workspaceId, ctx.workspaceId),
        eq(mailThreads.userId, ctx.userId),
      ),
    )
    .get();
}

// ── Repair: conversations joined by subject alone ──────────────────────────────────────────────

type SplitMsg = {
  id: string;
  thread_id: string;
  header_id: string | null;
  in_reply_to: string | null;
  references_json: string | null;
  subject: string;
  from_address: string;
  to_json: string;
  outgoing: number;
  sent_at: string;
};

const FORTNIGHT_MS = 14 * 86_400_000;

/**
 * Splits worker and IMAP conversations that the old subject-and-sender rule joined although
 * nothing linked them: each message stays with the messages it replies to (by Message-ID), or,
 * when it says it is a reply and has no headers we know, with a recent one on its subject and
 * correspondent. Everything else starts its own conversation, keeping the thread's folder,
 * star and labels. Idempotent: threads that are already right are left alone.
 * Returns the ids of every thread touched (old and new), for mirroring.
 */
export async function splitMisjoinedThreads(userId: string, limit = 400): Promise<string[]> {
  const threads = await all<{
    id: string;
    workspace_id: string;
    account_id: string;
    in_inbox: number;
    trashed: number;
    spam: number;
    starred: number;
  }>(
    `SELECT t.id, t.workspace_id, t.account_id, t.in_inbox, t.trashed, t.spam, t.starred
       FROM mail_threads t JOIN mail_accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.message_count > 1 AND t.external_id IS NULL
        AND a.kind IN ('worker', 'imap', 'retired')
      ORDER BY t.last_message_at DESC LIMIT ?`,
    [userId, limit],
  );
  const touched: string[] = [];
  for (const t of threads) {
    const msgs = await all<SplitMsg>(
      `SELECT id, thread_id, header_id, in_reply_to, references_json, subject, from_address, to_json,
              outgoing, sent_at FROM mail_messages WHERE thread_id = ? ORDER BY sent_at ASC`,
      [t.id],
    );
    const groups: {
      headers: Set<string>;
      key: string;
      others: Set<string>;
      lastAt: number;
      ids: string[];
    }[] = [];
    for (const msg of msgs) {
      const refs = [
        ...((): string[] => {
          try {
            return JSON.parse(msg.references_json || "[]");
          } catch {
            return [];
          }
        })(),
        ...(msg.in_reply_to ? [msg.in_reply_to] : []),
      ];
      let other = msg.from_address.toLowerCase();
      if (msg.outgoing) {
        try {
          other = String(JSON.parse(msg.to_json || "[]")[0]?.address ?? "").toLowerCase();
        } catch {
          other = "";
        }
      }
      const at = Date.parse(msg.sent_at);
      const key = subjectKey(msg.subject);
      let group = groups.find((g) => refs.some((r) => g.headers.has(r)));
      if (!group && looksLikeReply(msg.subject))
        group = groups.find(
          (g) => g.key === key && !!other && g.others.has(other) && at - g.lastAt <= FORTNIGHT_MS,
        );
      if (!group) {
        group = { headers: new Set(), key, others: new Set(), lastAt: at, ids: [] };
        groups.push(group);
      }
      if (msg.header_id) group.headers.add(msg.header_id);
      if (other) group.others.add(other);
      group.lastAt = Math.max(group.lastAt, at);
      group.ids.push(msg.id);
    }
    if (groups.length < 2) continue;
    const labels = await all<{ label_id: string; auto: number; created_at: string }>(
      "SELECT label_id, auto, created_at FROM mail_thread_labels WHERE thread_id = ?",
      [t.id],
    );
    touched.push(t.id);
    const now = nowIso();
    for (const group of groups.slice(1)) {
      const first_ = msgs.find((m) => m.id === group.ids[0])!;
      const id = newId();
      await db()
        .insert(mailThreads)
        .values({
          id,
          workspaceId: t.workspace_id,
          userId,
          accountId: t.account_id,
          subject: first_.subject || "(no subject)",
          subjectKey: group.key,
          lastMessageAt: first_.sent_at,
          inInbox: t.in_inbox,
          trashed: t.trashed,
          spam: t.spam,
          starred: t.starred,
          createdAt: now,
          updatedAt: now,
        });
      for (const slice of chunked(group.ids, 80))
        await run(`UPDATE mail_messages SET thread_id = ? WHERE id IN (${placeholders(slice)})`, [
          id,
          ...slice,
        ]);
      for (const l of labels)
        await run(
          "INSERT OR IGNORE INTO mail_thread_labels (thread_id, label_id, auto, created_at) VALUES (?, ?, ?, ?)",
          [id, l.label_id, l.auto, l.created_at],
        );
      await refreshThread(id);
      touched.push(id);
    }
    await refreshThread(t.id);
  }
  return touched;
}
