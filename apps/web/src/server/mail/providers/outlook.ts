import { badRequest, conflict } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { htmlToText, normaliseAddress, snippetOf } from "@/lib/mail/addresses";
import type { Recipient, ThreadPatch } from "@/lib/mail/types";
import { LABEL_COLORS } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { MicrosoftEntraId } from "arctic";
import { eq } from "drizzle-orm";
import { openSecret, sealSecret } from "../../ai/secrets";
import { env } from "../../cf";
import { all, db, first, run } from "../../db/client";
import { chunked, placeholders } from "../../db/in-list";
import { mailAccounts, mailMessages, mailThreads } from "../../db/schema";
import { type MailCtx, noteContacts, refreshThread } from "../store";
import {
  type AccountRecord,
  type LabelRef,
  type MailProvider,
  type MessageRecord,
  type OutgoingAttachment,
  type OutgoingMail,
  ProviderAuthError,
  type SyncResult,
} from "./types";

/**
 * Outlook and Microsoft 365 through Microsoft Graph. Messages use immutable ids (they survive
 * moves), conversations are threads (`conversationId` is the thread's external id), and each
 * message keeps its folder and flag here, because Outlook files and flags messages, not
 * conversations. Labels become Outlook categories.
 */

export const OUTLOOK_SCOPES = [
  "openid",
  "email",
  "profile",
  "offline_access",
  "User.Read",
  "Mail.ReadWrite",
  "Mail.Send",
];

const GRAPH = "https://graph.microsoft.com/v1.0/me";
const INBOX_PAGE = 40;
const SENT_PAGE = 20;
/** Full message fetches per pass. */
const MAX_FETCH = 30;
const STALE_CHECKS = 15;
const MAX_SIMPLE_ATTACHMENT = 3 * 1024 * 1024;
/** Upload-session chunks must be multiples of 320 KiB. */
const CHUNK = 320 * 1024 * 12;

export const outlookConfigured = (): boolean =>
  !!env().MICROSOFT_CLIENT_ID && !!env().MICROSOFT_CLIENT_SECRET;

export function outlookClient(origin: string): MicrosoftEntraId {
  const e = env();
  return new MicrosoftEntraId(
    "common",
    e.MICROSOFT_CLIENT_ID ?? "",
    e.MICROSOFT_CLIENT_SECRET ?? "",
    `${origin.replace(/\/+$/, "")}/api/mail/outlook/callback`,
  );
}

export function outlookAuthorizationUrl(origin: string, state: string, verifier: string): URL {
  const url = outlookClient(origin).createAuthorizationURL(state, verifier, OUTLOOK_SCOPES);
  url.searchParams.set("prompt", "select_account");
  return url;
}

// ── Tokens and requests ─────────────────────────────────────────────────────────────────────

type Tokens = Pick<AccountRecord, "id" | "refreshToken" | "accessToken" | "accessExpiresAt">;

class GraphError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function accessToken(account: Tokens, force = false): Promise<string> {
  if (!force && account.accessToken && account.accessExpiresAt) {
    if (Date.parse(account.accessExpiresAt) - Date.now() > 60_000) {
      const open = await openSecret(account.accessToken);
      if (open) return open;
    }
  }
  const refresh = await openSecret(account.refreshToken);
  if (!refresh) throw new ProviderAuthError("Reconnect this Outlook account");
  let tokens: Awaited<ReturnType<MicrosoftEntraId["refreshAccessToken"]>>;
  try {
    tokens = await outlookClient(env().APP_URL).refreshAccessToken(refresh, OUTLOOK_SCOPES);
  } catch {
    throw new ProviderAuthError("Microsoft needs you to reconnect this account");
  }
  const access = tokens.accessToken();
  account.accessToken = await sealSecret(access);
  account.accessExpiresAt = tokens.accessTokenExpiresAt().toISOString();
  // Microsoft rotates refresh tokens: keep the newest.
  if (tokens.hasRefreshToken()) account.refreshToken = await sealSecret(tokens.refreshToken());
  await db()
    .update(mailAccounts)
    .set({
      accessToken: account.accessToken,
      accessExpiresAt: account.accessExpiresAt,
      refreshToken: account.refreshToken,
      updatedAt: nowIso(),
    })
    .where(eq(mailAccounts.id, account.id));
  return access;
}

const PREFER = 'IdType="ImmutableId", outlook.body-content-type="html"';

async function graphRaw(
  account: Tokens,
  path: string,
  init: { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {},
): Promise<Response> {
  const call = async (token: string) =>
    fetch(path.startsWith("https://") ? path : `${GRAPH}${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        prefer: PREFER,
        ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
  let res = await call(await accessToken(account));
  if (res.status === 401) res = await call(await accessToken(account, true));
  if (res.status === 401)
    throw new ProviderAuthError("Microsoft needs you to reconnect this account");
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text.slice(0, 200);
    try {
      message = JSON.parse(text)?.error?.message ?? message;
    } catch {}
    throw new GraphError(res.status, message || `Microsoft returned ${res.status}`);
  }
  return res;
}

async function graph<T = any>(
  account: Tokens,
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<T> {
  const res = await graphRaw(account, path, init);
  if (res.status === 202 || res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ── Messages ────────────────────────────────────────────────────────────────────────────────

type GraphAddress = { emailAddress?: { address?: string; name?: string } };
export type GraphMessage = {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  subject?: string;
  from?: GraphAddress;
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  bccRecipients?: GraphAddress[];
  receivedDateTime?: string;
  sentDateTime?: string;
  isRead?: boolean;
  isDraft?: boolean;
  flag?: { flagStatus?: string };
  parentFolderId?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  hasAttachments?: boolean;
  categories?: string[];
  internetMessageHeaders?: { name: string; value: string }[];
};

const LIGHT = "id,conversationId,isRead,flag,parentFolderId,categories,lastModifiedDateTime";
const FULL =
  "id,conversationId,internetMessageId,subject,from,toRecipients,ccRecipients,bccRecipients,receivedDateTime,sentDateTime,isRead,isDraft,flag,parentFolderId,bodyPreview,body,hasAttachments,categories,internetMessageHeaders";

const WELL_KNOWN = [
  "inbox",
  "archive",
  "deleteditems",
  "junkemail",
  "sentitems",
  "drafts",
] as const;
type FolderName = (typeof WELL_KNOWN)[number];

type OutlookConfig = { folders?: Record<string, FolderName> };

/** Folder id → well-known name, looked up once and kept on the account. */
async function folderNames(account: AccountRecord): Promise<Record<string, FolderName>> {
  const config = (account.configJson ?? {}) as OutlookConfig;
  if (config.folders && Object.keys(config.folders).length) return config.folders;
  const out: Record<string, FolderName> = {};
  for (const name of WELL_KNOWN) {
    const folder = await graph<{ id: string }>(account, `/mailFolders/${name}?$select=id`).catch(
      () => null,
    );
    if (folder?.id) out[folder.id] = name;
  }
  await db()
    .update(mailAccounts)
    .set({ configJson: { ...config, folders: out }, updatedAt: nowIso() })
    .where(eq(mailAccounts.id, account.id));
  account.configJson = { ...config, folders: out };
  return out;
}

const person = (a: GraphAddress | undefined): Recipient | null =>
  a?.emailAddress?.address
    ? {
        address: normaliseAddress(a.emailAddress.address),
        name: a.emailAddress.name?.trim() || null,
      }
    : null;
const peopleOf = (list: GraphAddress[] | undefined): Recipient[] =>
  (list ?? []).map(person).filter((p): p is Recipient => !!p);
const headerOf = (m: GraphMessage, name: string) =>
  m.internetMessageHeaders?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;
const strip = (id: string | null | undefined) => id?.trim().replace(/^<|>$/g, "") || null;

/** Our labels for the categories on these messages (only those we mirrored). */
async function labelsForCategories(accountId: string, categories: string[]): Promise<string[]> {
  if (!categories.length) return [];
  const rows = await all<{ label_id: string }>(
    `SELECT label_id FROM mail_label_remote WHERE account_id = ? AND remote_id IN (${placeholders(categories)})`,
    [accountId, ...categories],
  );
  return rows.map((r) => r.label_id);
}

/**
 * Files Graph messages: each conversation becomes (or updates) a thread, each message is
 * inserted or has its read state, folder and flag refreshed, then the thread's flags are worked
 * out from all of its messages. Returns the threads touched and the ones created.
 */
export async function storeOutlookMessages(
  account: AccountRecord,
  messages: GraphMessage[],
  options: { folderOverride?: FolderName } = {},
): Promise<{ touched: string[]; created: string[] }> {
  const names = await folderNames(account);
  const byConversation = new Map<string, GraphMessage[]>();
  for (const m of messages) {
    const key = m.conversationId ?? m.id;
    byConversation.set(key, [...(byConversation.get(key) ?? []), m]);
  }
  const touched: string[] = [];
  const created: string[] = [];
  const now = nowIso();
  const contacts: Recipient[] = [];

  for (const [conversationId, list] of byConversation) {
    const existing = await first<{ id: string }>(
      "SELECT id FROM mail_threads WHERE account_id = ? AND external_id = ?",
      [account.id, conversationId],
    );
    const threadId = existing?.id ?? newId();
    if (!existing) {
      await db()
        .insert(mailThreads)
        .values({
          id: threadId,
          workspaceId: account.workspaceId,
          userId: account.userId,
          accountId: account.id,
          externalId: conversationId,
          subject: list[0]?.subject || "(no subject)",
          peopleJson: [],
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        });
      created.push(threadId);
    }
    let changed = !existing;
    const categories = new Set<string>();
    for (const m of list) {
      for (const c of m.categories ?? []) categories.add(c);
      const folder = options.folderOverride ?? names[m.parentFolderId ?? ""] ?? null;
      const flagged = m.flag?.flagStatus === "flagged" ? 1 : 0;
      const unread = m.isRead === false ? 1 : 0;
      const known = await first<{
        id: string;
        unread: number;
        folder: string | null;
        flagged: number;
      }>(
        "SELECT id, unread, folder, flagged FROM mail_messages WHERE account_id = ? AND external_id = ?",
        [account.id, m.id],
      );
      if (known) {
        if (known.unread !== unread || known.folder !== folder || known.flagged !== flagged) {
          await run("UPDATE mail_messages SET unread = ?, folder = ?, flagged = ? WHERE id = ?", [
            unread,
            folder,
            flagged,
            known.id,
          ]);
          changed = true;
        }
        continue;
      }
      if (m.body === undefined) continue; // a light listing: fetched in full separately
      const from = person(m.from) ?? { address: account.address, name: null };
      const to = peopleOf(m.toRecipients);
      const cc = peopleOf(m.ccRecipients);
      const outgoing = folder === "sentitems" || from.address === account.address;
      const html = m.body?.contentType?.toLowerCase() === "html" ? (m.body.content ?? null) : null;
      const text =
        m.body?.contentType?.toLowerCase() === "text"
          ? (m.body.content ?? null)
          : html
            ? htmlToText(html)
            : null;
      const attachments = m.hasAttachments ? await listAttachments(account, m.id) : [];
      await db()
        .insert(mailMessages)
        .values({
          id: newId(),
          threadId,
          accountId: account.id,
          externalId: m.id,
          headerId: strip(m.internetMessageId),
          inReplyTo: strip(headerOf(m, "In-Reply-To")),
          referencesJson:
            (headerOf(m, "References") ?? "").match(/<([^>]+)>/g)?.map((r) => r.slice(1, -1)) ?? [],
          fromAddress: from.address,
          fromName: from.name ?? null,
          toJson: to,
          ccJson: cc,
          bccJson: peopleOf(m.bccRecipients),
          subject: m.subject || "(no subject)",
          snippet: snippetOf(text ?? m.bodyPreview ?? ""),
          textBody: text?.slice(0, 400_000) ?? null,
          htmlBody: html?.slice(0, 900_000) ?? null,
          sentAt: new Date(m.receivedDateTime ?? m.sentDateTime ?? Date.now()).toISOString(),
          outgoing: outgoing ? 1 : 0,
          unread: outgoing ? 0 : unread,
          folder,
          flagged,
          attachmentsJson: attachments,
          createdAt: now,
        })
        .onConflictDoNothing();
      changed = true;
      contacts.push(...(outgoing ? [...to, ...cc] : [from]));
    }
    // Categories set in Outlook come back as labels (only ones we created).
    for (const labelId of await labelsForCategories(account.id, [...categories]))
      await run(
        "INSERT INTO mail_thread_labels (thread_id, label_id, auto, created_at) VALUES (?, ?, 0, ?) ON CONFLICT (thread_id, label_id) DO NOTHING",
        [threadId, labelId, now],
      );
    if (!changed) continue;
    const flags = await first<{
      inbox: number;
      trash: number;
      total: number;
      junk: number;
      flagged: number;
    }>(
      `SELECT SUM(folder = 'inbox') AS inbox, SUM(folder = 'deleteditems') AS trash, COUNT(*) AS total,
              SUM(folder = 'junkemail') AS junk, SUM(flagged) AS flagged
       FROM mail_messages WHERE thread_id = ?`,
      [threadId],
    );
    await refreshThread(threadId, {
      inInbox: flags?.inbox ? 1 : 0,
      trashed: flags?.total && flags.trash === flags.total ? 1 : 0,
      spam: flags?.junk ? 1 : 0,
      starred: flags?.flagged ? 1 : 0,
    });
    touched.push(threadId);
  }
  if (contacts.length)
    await noteContacts({ workspaceId: account.workspaceId, userId: account.userId }, contacts, now);
  return { touched, created };
}

async function listAttachments(account: AccountRecord, messageId: string) {
  const res = await graph<{
    value?: {
      id: string;
      name?: string;
      contentType?: string;
      size?: number;
      isInline?: boolean;
      contentId?: string;
      "@odata.type"?: string;
    }[];
  }>(account, `/messages/${messageId}/attachments?$select=id,name,contentType,size,isInline`).catch(
    () => ({ value: [] }),
  );
  return (res.value ?? [])
    .filter((a) => a["@odata.type"] !== "#microsoft.graph.itemAttachment")
    .map((a) => ({
      filename: a.name || "attachment",
      type: a.contentType || "application/octet-stream",
      size: a.size ?? 0,
      inline: !!a.isInline,
      contentId: strip(a.contentId),
      ref: a.id,
    }));
}

// ── Sync ────────────────────────────────────────────────────────────────────────────────────

async function outlookSync(account: AccountRecord): Promise<SyncResult> {
  try {
    const [inbox, sent] = await Promise.all([
      graph<{ value: GraphMessage[] }>(
        account,
        `/mailFolders/inbox/messages?$top=${INBOX_PAGE}&$orderby=receivedDateTime desc&$select=${LIGHT}`,
      ),
      graph<{ value: GraphMessage[] }>(
        account,
        `/mailFolders/sentitems/messages?$top=${SENT_PAGE}&$orderby=sentDateTime desc&$select=${LIGHT}`,
      ),
    ]);
    const listed = [...inbox.value, ...sent.value];
    const ids = listed.map((m) => m.id);
    const known = new Set<string>();
    for (const slice of chunked(ids))
      for (const r of await all<{ external_id: string }>(
        `SELECT external_id FROM mail_messages WHERE account_id = ? AND external_id IN (${placeholders(slice)})`,
        [account.id, ...slice],
      ))
        known.add(r.external_id);

    // New messages in full (bounded); known ones only refresh read state, folder and flag.
    const fresh: GraphMessage[] = [];
    for (const group of chunked(ids.filter((id) => !known.has(id)).slice(0, MAX_FETCH), 6))
      fresh.push(
        ...(
          await Promise.all(
            group.map((id) =>
              graph<GraphMessage>(account, `/messages/${id}?$select=${FULL}`).catch(() => null),
            ),
          )
        ).filter((m): m is GraphMessage => !!m),
      );
    const result = await storeOutlookMessages(account, [
      ...fresh,
      ...listed.filter((m) => known.has(m.id)),
    ]);

    // Inbox mail no longer listed was moved or deleted in Outlook: look at where it went.
    const listedIds = new Set(ids);
    const stale = (
      await all<{ external_id: string; thread_id: string }>(
        `SELECT external_id, thread_id FROM mail_messages
         WHERE account_id = ? AND folder = 'inbox' AND external_id IS NOT NULL
         ORDER BY sent_at DESC LIMIT ?`,
        [account.id, INBOX_PAGE + STALE_CHECKS],
      )
    ).filter((r) => !listedIds.has(r.external_id));
    const moved: GraphMessage[] = [];
    for (const r of stale.slice(0, STALE_CHECKS)) {
      try {
        moved.push(
          await graph<GraphMessage>(account, `/messages/${r.external_id}?$select=${LIGHT}`),
        );
      } catch (e) {
        if (e instanceof GraphError && e.status === 404) {
          await run("DELETE FROM mail_messages WHERE account_id = ? AND external_id = ?", [
            account.id,
            r.external_id,
          ]);
          await refreshThread(r.thread_id);
        }
      }
    }
    const later = moved.length
      ? await storeOutlookMessages(account, moved)
      : { touched: [], created: [] };
    return {
      fetched: new Set([...result.touched, ...later.touched]).size,
      created: result.created,
    };
  } catch (e) {
    if (e instanceof ProviderAuthError) throw e;
    if (e instanceof GraphError && (e.status === 401 || e.status === 403))
      throw new ProviderAuthError("Microsoft needs you to reconnect this account");
    throw e;
  }
}

// ── Sending ─────────────────────────────────────────────────────────────────────────────────

const toGraph = (list: Recipient[]) =>
  list.map((r) => ({ emailAddress: { address: r.address, ...(r.name ? { name: r.name } : {}) } }));

const b64 = (bytes: Uint8Array): string => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

async function attach(
  account: AccountRecord,
  draftId: string,
  a: OutgoingAttachment,
): Promise<void> {
  if (a.bytes.length <= MAX_SIMPLE_ATTACHMENT) {
    await graph(account, `/messages/${draftId}/attachments`, {
      method: "POST",
      json: {
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: a.filename,
        contentType: a.type,
        contentBytes: b64(a.bytes),
        isInline: a.inline,
        ...(a.contentId ? { contentId: a.contentId } : {}),
      },
    });
    return;
  }
  // Larger files go up in pieces through an upload session.
  const session = await graph<{ uploadUrl: string }>(
    account,
    `/messages/${draftId}/attachments/createUploadSession`,
    {
      method: "POST",
      json: {
        AttachmentItem: {
          attachmentType: "file",
          name: a.filename,
          size: a.bytes.length,
          isInline: a.inline,
          ...(a.contentId ? { contentId: a.contentId } : {}),
        },
      },
    },
  );
  for (let start = 0; start < a.bytes.length; start += CHUNK) {
    const piece = a.bytes.subarray(start, Math.min(start + CHUNK, a.bytes.length));
    const res = await fetch(session.uploadUrl, {
      method: "PUT",
      headers: {
        "content-type": "application/octet-stream",
        "content-range": `bytes ${start}-${start + piece.length - 1}/${a.bytes.length}`,
      },
      body: new Uint8Array(piece),
    });
    if (!res.ok && res.status !== 201 && res.status !== 200)
      throw badRequest(`Outlook didn’t take “${a.filename}”`);
  }
}

async function outlookSend(account: AccountRecord, mail: OutgoingMail) {
  // A reply to mail we know is created as Outlook's own reply, so it stays in the conversation.
  const original = mail.inReplyTo
    ? await first<{ external_id: string | null }>(
        "SELECT external_id FROM mail_messages WHERE account_id = ? AND header_id = ? AND external_id IS NOT NULL LIMIT 1",
        [account.id, mail.inReplyTo],
      )
    : null;
  const content = {
    subject: mail.subject,
    body: { contentType: "HTML", content: mail.html },
    toRecipients: toGraph(mail.to),
    ccRecipients: toGraph(mail.cc),
    bccRecipients: toGraph(mail.bcc),
  };
  let draft: GraphMessage;
  try {
    if (original?.external_id) {
      const reply = await graph<GraphMessage>(
        account,
        `/messages/${original.external_id}/createReply`,
        {
          method: "POST",
          json: {},
        },
      );
      draft = await graph<GraphMessage>(account, `/messages/${reply.id}`, {
        method: "PATCH",
        json: content,
      });
    } else
      draft = await graph<GraphMessage>(account, "/messages", { method: "POST", json: content });
    for (const a of mail.attachments) await attach(account, draft.id, a);
    await graph(account, `/messages/${draft.id}/send`, { method: "POST" });
  } catch (e) {
    if (e instanceof ProviderAuthError) throw badRequest(e.message);
    throw badRequest((e as Error)?.message || "Outlook didn’t send the message");
  }
  // The immutable id survives the move to Sent Items; read it back to file what was sent.
  let sent: GraphMessage | null = null;
  for (let attempt = 0; attempt < 3 && !sent; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 600));
    sent = await graph<GraphMessage>(account, `/messages/${draft.id}?$select=${FULL}`).catch(
      () => null,
    );
    if (sent?.isDraft) sent = null;
  }
  const stored = await storeOutlookMessages(
    account,
    [
      sent ?? {
        ...draft,
        isRead: true,
        sentDateTime: nowIso(),
        receivedDateTime: nowIso(),
        from: { emailAddress: { address: account.address, name: account.name } },
        body: { contentType: "html", content: mail.html },
        hasAttachments: false,
      },
    ],
    sent ? {} : { folderOverride: "sentitems" },
  );
  const threadId =
    stored.touched[0] ??
    (
      await first<{ thread_id: string }>(
        "SELECT thread_id FROM mail_messages WHERE account_id = ? AND external_id = ?",
        [account.id, draft.id],
      )
    )?.thread_id;
  if (!threadId) throw new Error("The message was sent but could not be filed");
  const row = await first<{ id: string }>(
    "SELECT id FROM mail_messages WHERE account_id = ? AND external_id = ?",
    [account.id, draft.id],
  );
  return { threadId, messageId: row?.id ?? draft.id };
}

// ── Actions ─────────────────────────────────────────────────────────────────────────────────

/** Where a message in `folder` goes for this patch, as a well-known folder name. */
export function outlookMoveTarget(
  folder: string | null,
  outgoing: boolean,
  patch: ThreadPatch,
): FolderName | null {
  if (patch.trashed === true) return folder === "deleteditems" ? null : "deleteditems";
  if (patch.trashed === false && folder === "deleteditems") return outgoing ? "sentitems" : "inbox";
  if (patch.spam === true) return folder === "junkemail" ? null : "junkemail";
  if (patch.spam === false && folder === "junkemail") return "inbox";
  if (patch.inInbox === false && folder === "inbox") return "archive";
  if (patch.inInbox === true && folder === "archive" && !outgoing) return "inbox";
  return null;
}

const conversationMessages = (account: AccountRecord, conversationId: string) =>
  all<{ id: string; external_id: string; folder: string | null; outgoing: number }>(
    `SELECT m.id, m.external_id, m.folder, m.outgoing FROM mail_messages m
     JOIN mail_threads t ON t.id = m.thread_id
     WHERE t.account_id = ? AND t.external_id = ? AND m.external_id IS NOT NULL`,
    [account.id, conversationId],
  );

async function outlookPushPatch(
  account: AccountRecord,
  conversationId: string,
  patch: ThreadPatch,
): Promise<void> {
  const msgs = (await conversationMessages(account, conversationId)).slice(-25);
  for (const m of msgs) {
    const update: Record<string, unknown> = {};
    if (patch.unread !== undefined && !m.outgoing) update.isRead = !patch.unread;
    if (patch.starred !== undefined)
      update.flag = { flagStatus: patch.starred ? "flagged" : "notFlagged" };
    if (Object.keys(update).length)
      await graph(account, `/messages/${m.external_id}`, { method: "PATCH", json: update });
    const target = outlookMoveTarget(m.folder, !!m.outgoing, patch);
    if (target) {
      await graph(account, `/messages/${m.external_id}/move`, {
        method: "POST",
        json: { destinationId: target },
      });
      await run("UPDATE mail_messages SET folder = ? WHERE id = ?", [target, m.id]);
    }
    if (patch.starred !== undefined)
      await run("UPDATE mail_messages SET flagged = ? WHERE id = ?", [patch.starred ? 1 : 0, m.id]);
  }
}

/** Label colours to Outlook's category presets. */
const CATEGORY_PRESET: Record<string, string> = {
  red: "preset0",
  orange: "preset1",
  brown: "preset2",
  yellow: "preset3",
  green: "preset4",
  blue: "preset7",
  purple: "preset8",
  pink: "preset9",
  gray: "preset12",
};

async function categoryFor(account: AccountRecord, label: LabelRef, existing: Set<string>) {
  const mapped = await first<{ remote_id: string }>(
    "SELECT remote_id FROM mail_label_remote WHERE account_id = ? AND label_id = ?",
    [account.id, label.id],
  );
  if (mapped) return mapped.remote_id;
  if (!existing.has(label.name))
    await graph(account, "/outlook/masterCategories", {
      method: "POST",
      json: { displayName: label.name, color: CATEGORY_PRESET[label.color] ?? "preset12" },
    }).catch(() => undefined); // already there under a different case, or a race: fine
  await run(
    "INSERT INTO mail_label_remote (account_id, label_id, remote_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
    [account.id, label.id, label.name, nowIso()],
  );
  return label.name;
}

async function outlookPushLabels(
  account: AccountRecord,
  conversationId: string,
  add: LabelRef[],
  remove: LabelRef[],
): Promise<void> {
  const master = await graph<{ value?: { displayName: string }[] }>(
    account,
    "/outlook/masterCategories",
  ).catch(() => ({ value: [] }));
  const existing = new Set((master.value ?? []).map((c) => c.displayName));
  const adding = await Promise.all(add.map((l) => categoryFor(account, l, existing)));
  const removing: string[] = [];
  for (const l of remove) {
    const mapped = await first<{ remote_id: string }>(
      "SELECT remote_id FROM mail_label_remote WHERE account_id = ? AND label_id = ?",
      [account.id, l.id],
    );
    if (mapped) removing.push(mapped.remote_id);
  }
  for (const m of (await conversationMessages(account, conversationId)).slice(-25)) {
    const current = await graph<{ categories?: string[] }>(
      account,
      `/messages/${m.external_id}?$select=categories`,
    );
    const next = new Set(current.categories ?? []);
    for (const c of adding) next.add(c);
    for (const c of removing) next.delete(c);
    await graph(account, `/messages/${m.external_id}`, {
      method: "PATCH",
      json: { categories: [...next] },
    });
  }
}

async function outlookAttachment(
  account: AccountRecord,
  message: MessageRecord,
  ref: string,
): Promise<BodyInit> {
  if (!message.externalId) throw new Error("Attachment not found");
  const res = await graphRaw(account, `/messages/${message.externalId}/attachments/${ref}/$value`);
  if (!res.body) throw new Error("Attachment not found");
  return res.body;
}

export const outlookProvider: MailProvider = {
  kind: "outlook",
  sync: outlookSync,
  send: outlookSend,
  pushPatch: outlookPushPatch,
  pushLabels: outlookPushLabels,
  attachment: outlookAttachment,
};

// ── Connecting ──────────────────────────────────────────────────────────────────────────────

const nextColor = (taken: string[]) =>
  LABEL_COLORS.filter((c) => c !== "gray").find((c) => !taken.includes(c)) ?? "blue";

/** Exchanges the code and reads who signed in (from Graph, which personal accounts answer too). */
export async function exchangeOutlookCode(origin: string, code: string, verifier: string) {
  const tokens = await outlookClient(origin).validateAuthorizationCode(code, verifier);
  const access = tokens.accessToken();
  const res = await fetch(`${GRAPH}?$select=id,mail,userPrincipalName,displayName`, {
    headers: { authorization: `Bearer ${access}` },
  });
  if (!res.ok) throw new Error("Microsoft didn’t say who signed in");
  const me = (await res.json()) as {
    id: string;
    mail?: string | null;
    userPrincipalName?: string;
    displayName?: string;
  };
  const email = (me.mail || me.userPrincipalName || "").toLowerCase();
  if (!email.includes("@")) throw new Error("This Microsoft account has no mailbox");
  return {
    id: me.id,
    email,
    name: me.displayName ?? null,
    accessToken: access,
    accessExpiresAt: tokens.accessTokenExpiresAt().toISOString(),
    refreshToken: tokens.hasRefreshToken() ? tokens.refreshToken() : null,
  };
}

/** Connects (or reconnects) an Outlook mailbox, keeping any mail already synced. */
export async function connectOutlook(
  ctx: MailCtx,
  input: Awaited<ReturnType<typeof exchangeOutlookCode>>,
): Promise<AccountRecord> {
  const mine = await db().select().from(mailAccounts).where(eq(mailAccounts.userId, ctx.userId));
  const here = mine.filter((a) => a.workspaceId === ctx.workspaceId);
  const existing = here.find((a) => a.address === input.email);
  const now = nowIso();
  const access = await sealSecret(input.accessToken);
  if (existing) {
    if (existing.kind !== "outlook")
      throw conflict("That address is already connected another way");
    await db()
      .update(mailAccounts)
      .set({
        providerRef: input.id,
        accessToken: access,
        accessExpiresAt: input.accessExpiresAt,
        ...(input.refreshToken ? { refreshToken: await sealSecret(input.refreshToken) } : {}),
        syncState: "idle",
        syncError: null,
        updatedAt: now,
      })
      .where(eq(mailAccounts.id, existing.id));
    return (await db().select().from(mailAccounts).where(eq(mailAccounts.id, existing.id)).get())!;
  }
  if (!input.refreshToken)
    throw badRequest("Microsoft didn’t grant offline access. Try connecting again.");
  const id = newId();
  await db()
    .insert(mailAccounts)
    .values({
      id,
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      kind: "outlook",
      address: input.email,
      name: input.name ?? input.email.split("@")[0]!,
      color: nextColor(here.map((a) => a.color)),
      providerRef: input.id,
      accessToken: access,
      accessExpiresAt: input.accessExpiresAt,
      refreshToken: await sealSecret(input.refreshToken),
      position: here.length,
      createdAt: now,
      updatedAt: now,
    });
  return (await db().select().from(mailAccounts).where(eq(mailAccounts.id, id)).get())!;
}
