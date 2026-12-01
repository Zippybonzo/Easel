import { badRequest, conflict } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { isEmail, normaliseAddress } from "@/lib/mail/addresses";
import type { ThreadPatch } from "@/lib/mail/types";
import { LABEL_COLORS } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import PostalMime from "postal-mime";
import { openSecret, sealSecret } from "../../ai/secrets";
import { all, db, first, run } from "../../db/client";
import { chunked } from "../../db/in-list";
import { mailAccounts } from "../../db/schema";
import {
  ImapClient,
  MailAuthFailed,
  type ServerConfig,
  sendSmtp,
  verifySmtp,
} from "../imap/client";
import {
  type SpecialFolders,
  astring,
  compressSet,
  decodeImapRef,
  encodeImapRef,
  hasFlag,
  imapDate,
  parseCopyUid,
  parseFetch,
  parseInternalDate,
  parseList,
  parseSearch,
  parseSelect,
  responseText,
  specialFolders,
} from "../imap/protocol";
import { stripBcc } from "../imap/smtp-protocol";
import { buildMime } from "../mime";
import { type IncomingMessage, type MailCtx, recordMessage, refreshThread } from "../store";
import { asRow } from "./gmail";
import {
  type AccountRecord,
  type MailProvider,
  type MessageRecord,
  type OutgoingMail,
  ProviderAuthError,
  type SyncResult,
} from "./types";

/**
 * Any mailbox that speaks IMAP and SMTP (Fastmail, iCloud, Gmail or Outlook with an app
 * password, a company server). Mail is pulled from INBOX and the Sent folder by UID: each pass
 * takes what arrived since the last UID it saw (at most `PER_PASS`), then re-reads the flags of
 * recent inbox mail so reads, stars and moves made elsewhere show here. Actions taken in Easel
 * go back as flag changes and moves between the special-use folders.
 */

export type ImapAccountConfig = {
  imap: ServerConfig;
  smtp: ServerConfig;
  username: string;
  /** Sealed with SESSION_SECRET. */
  password: string;
  folders?: SpecialFolders;
  /** Per folder: the UIDVALIDITY we saw and the highest UID taken. */
  state?: Record<string, { uidValidity: number; lastUid: number }>;
  /** Copy sent mail into the Sent folder ourselves (servers like Gmail do it on their own). */
  appendSent?: boolean;
};

const PER_PASS = 25;
const FIRST_SYNC_DAYS = 14;
const FLAG_WINDOW = 100;
/** Larger messages are filed by their headers; the mail app still has the full thing. */
const MAX_BODY_BYTES = 15 * 1024 * 1024;
const FETCH_BATCH = 5;
const ALLOWED_PORTS = new Set([143, 993, 465, 587, 2525, 25]);

function readConfig(account: AccountRecord): ImapAccountConfig {
  const config = account.configJson as ImapAccountConfig | null;
  if (!config?.imap || !config.smtp || !config.username || !config.password)
    throw new ProviderAuthError("This account’s server details are missing. Add it again.");
  return config;
}

async function password(config: ImapAccountConfig): Promise<string> {
  const plain = await openSecret(config.password);
  if (plain === null) throw new ProviderAuthError("Enter this account’s password again");
  return plain;
}

async function saveConfig(accountId: string, config: ImapAccountConfig): Promise<void> {
  await db()
    .update(mailAccounts)
    .set({ configJson: config as Record<string, unknown>, updatedAt: nowIso() })
    .where(eq(mailAccounts.id, accountId));
}

/** Opens a logged-in session, runs `fn`, logs out. A refused login means "reconnect". */
async function withImap<T>(
  config: ImapAccountConfig,
  fn: (client: ImapClient) => Promise<T>,
): Promise<T> {
  const client = await ImapClient.open(config.imap);
  try {
    try {
      await client.login(config.username, await password(config), astring);
    } catch (e) {
      if (e instanceof MailAuthFailed)
        throw new ProviderAuthError("The mail server didn’t accept the password. Enter it again.");
      throw e;
    }
    return await fn(client);
  } finally {
    await client.close();
  }
}

async function discoverFolders(client: ImapClient): Promise<SpecialFolders> {
  const listed = await client.command(
    client.capabilities.has("SPECIAL-USE") ? 'LIST "" "*" RETURN (SPECIAL-USE)' : 'LIST "" "*"',
  );
  return specialFolders(parseList(listed.untagged));
}

const select = async (client: ImapClient, folder: string) =>
  parseSelect((await client.command("SELECT", astring(folder))).untagged);

// ── Sync ────────────────────────────────────────────────────────────────────────────────────

type Parsed = Awaited<ReturnType<typeof PostalMime.parse>>;

const strip = (id: string | undefined | null) => id?.trim().replace(/^<|>$/g, "") || null;
const people = (list: { address?: string; name?: string }[] | undefined) =>
  (list ?? [])
    .filter((r) => r.address)
    .map((r) => ({ address: normaliseAddress(r.address!), name: r.name?.trim() || null }));

function toIncoming(
  account: AccountRecord,
  parsed: Parsed,
  ref: string,
  flags: string[] | null,
  internalDate: string | null,
  outgoing: boolean,
  truncated: boolean,
): IncomingMessage {
  const date =
    parseInternalDate(internalDate) ??
    (parsed.date && !Number.isNaN(Date.parse(parsed.date))
      ? new Date(parsed.date).toISOString()
      : nowIso());
  return {
    externalId: ref,
    headerId: strip(parsed.messageId) ?? `${ref.replace(/[^\w.-]/g, "_")}@imap.easel`,
    inReplyTo: strip(parsed.inReplyTo),
    references: (parsed.references ?? "").match(/<([^>]+)>/g)?.map((r) => r.slice(1, -1)) ?? [],
    from: parsed.from?.address
      ? { address: normaliseAddress(parsed.from.address), name: parsed.from.name?.trim() || null }
      : { address: account.address, name: null },
    to: people(parsed.to),
    cc: people(parsed.cc),
    bcc: people(parsed.bcc),
    subject: parsed.subject?.trim() || "(no subject)",
    text: truncated
      ? "This message is too large to show here. Open it in your mail app to read it."
      : (parsed.text ?? null),
    html: truncated ? null : (parsed.html ?? null),
    sentAt: date,
    outgoing,
    unread: !outgoing && !hasFlag(flags, "\\Seen"),
    attachments: truncated
      ? []
      : (parsed.attachments ?? []).map((a, i) => ({
          filename: a.filename || "attachment",
          type: a.mimeType || "application/octet-stream",
          size: a.content instanceof ArrayBuffer ? a.content.byteLength : 0,
          inline: a.disposition === "inline" && !!a.contentId,
          contentId: strip(a.contentId),
          ref: String(i),
        })),
  };
}

/** Our record of the mail we sent, filed before the Sent copy is fetched, gets its ref. */
async function adoptRef(accountId: string, headerId: string | null, ref: string): Promise<void> {
  if (!headerId) return;
  await run(
    "UPDATE mail_messages SET external_id = ? WHERE account_id = ? AND header_id = ? AND external_id IS NULL",
    [ref, accountId, headerId],
  );
}

/** A thread needs an external id for its changes to be pushed back (see threads.ts). */
const markThread = (threadId: string) =>
  run("UPDATE mail_threads SET external_id = ? WHERE id = ? AND external_id IS NULL", [
    `imap:${threadId}`,
    threadId,
  ]);

async function takeNew(
  client: ImapClient,
  account: AccountRecord,
  config: ImapAccountConfig,
  folder: string,
  outgoing: boolean,
  created: string[],
  touched: Set<string>,
): Promise<number> {
  const info = await select(client, folder);
  if (!info.uidValidity) return 0;
  config.state ??= {};
  const known = config.state[folder];
  const lastUid = known && known.uidValidity === info.uidValidity ? known.lastUid : 0;
  if (lastUid && info.uidNext && info.uidNext - 1 <= lastUid) return 0;

  let uids: number[];
  if (!lastUid) {
    const since = imapDate(new Date(Date.now() - FIRST_SYNC_DAYS * 86_400_000));
    uids = parseSearch((await client.command(`UID SEARCH SINCE ${since}`)).untagged)
      .sort((a, b) => a - b)
      .slice(-PER_PASS);
  } else {
    uids = parseSearch((await client.command(`UID SEARCH UID ${lastUid + 1}:*`)).untagged)
      .filter((u) => u > lastUid)
      .sort((a, b) => a - b)
      .slice(0, PER_PASS);
  }
  if (!uids.length) {
    config.state[folder] = {
      uidValidity: info.uidValidity,
      lastUid: Math.max(lastUid, (info.uidNext ?? 1) - 1),
    };
    return 0;
  }

  const sizes = new Map<number, number>();
  for (const r of (await client.command(`UID FETCH ${compressSet(uids)} (UID RFC822.SIZE)`))
    .untagged) {
    const m = /UID (\d+)/i.exec(responseText(r));
    const size = /RFC822\.SIZE (\d+)/i.exec(responseText(r));
    if (m && size) sizes.set(Number(m[1]), Number(size[1]));
  }

  let filed = 0;
  for (const batch of chunked(uids, FETCH_BATCH)) {
    const small = batch.filter((u) => (sizes.get(u) ?? 0) <= MAX_BODY_BYTES);
    const large = batch.filter((u) => (sizes.get(u) ?? 0) > MAX_BODY_BYTES);
    const fetched = [
      ...(small.length
        ? parseFetch(
            (
              await client.command(
                `UID FETCH ${compressSet(small)} (UID FLAGS INTERNALDATE BODY.PEEK[])`,
              )
            ).untagged,
          ).map((m) => ({ m, truncated: false }))
        : []),
      ...(large.length
        ? parseFetch(
            (
              await client.command(
                `UID FETCH ${compressSet(large)} (UID FLAGS INTERNALDATE BODY.PEEK[HEADER])`,
              )
            ).untagged,
          ).map((m) => ({ m, truncated: true }))
        : []),
    ];
    for (const { m, truncated } of fetched) {
      if (!m.uid || !m.body) continue;
      const ref = encodeImapRef(folder, info.uidValidity, m.uid);
      const parsed = await PostalMime.parse(m.body);
      const incoming = toIncoming(
        account,
        parsed,
        ref,
        m.flags,
        m.internalDate,
        outgoing,
        truncated,
      );
      const recorded = await recordMessage(asRow(account), incoming);
      if (!recorded) {
        await adoptRef(account.id, incoming.headerId ?? null, ref);
        continue;
      }
      filed++;
      await markThread(recorded.threadId);
      if (recorded.newThread) created.push(recorded.threadId);
      if (hasFlag(m.flags, "\\Flagged")) touched.add(recorded.threadId);
    }
  }
  config.state[folder] = { uidValidity: info.uidValidity, lastUid: Math.max(lastUid, ...uids) };
  return filed;
}

/**
 * Re-reads the flags of recent inbox mail. Seen and Flagged follow the server; a message no
 * longer in INBOX was moved or deleted elsewhere, so its thread leaves the inbox here too.
 */
async function refreshFlags(
  client: ImapClient,
  account: AccountRecord,
  folder: string,
  touched: Set<string>,
): Promise<number> {
  const info = await select(client, folder);
  if (!info.uidValidity) return 0;
  const prefix = `${folder}:${info.uidValidity}:`;
  const known = await all<{ id: string; thread_id: string; external_id: string; unread: number }>(
    `SELECT id, thread_id, external_id, unread FROM mail_messages
     WHERE account_id = ? AND substr(external_id, 1, ?) = ? ORDER BY sent_at DESC LIMIT ?`,
    [account.id, prefix.length, prefix, FLAG_WINDOW],
  );
  if (!known.length) return 0;
  const byUid = new Map(known.map((k) => [decodeImapRef(k.external_id)!.uid, k]));
  const seen = new Map<number, string[]>();
  for (const m of parseFetch(
    (await client.command(`UID FETCH ${compressSet([...byUid.keys()])} (UID FLAGS)`)).untagged,
  ))
    if (m.uid) seen.set(m.uid, m.flags ?? []);

  const threads = new Map<string, { flagged: boolean; present: boolean; dirty: boolean }>();
  let changed = 0;
  for (const [uid, k] of byUid) {
    const entry = threads.get(k.thread_id) ?? { flagged: false, present: false, dirty: false };
    const flags = seen.get(uid);
    if (!flags) {
      // Gone from this folder: keep the message, forget where it was.
      await run("UPDATE mail_messages SET external_id = ? WHERE id = ?", [
        `?${k.external_id}`,
        k.id,
      ]);
      entry.dirty = true;
      changed++;
    } else {
      entry.present = true;
      if (hasFlag(flags, "\\Flagged")) entry.flagged = true;
      const unread = hasFlag(flags, "\\Seen") ? 0 : 1;
      if (unread !== k.unread) {
        await run("UPDATE mail_messages SET unread = ? WHERE id = ?", [unread, k.id]);
        entry.dirty = true;
        changed++;
      }
    }
    threads.set(k.thread_id, entry);
  }
  // Only threads whose state actually moved are refreshed (each refresh re-mirrors its pages).
  const ids = [...threads.keys()];
  const current = new Map<string, { starred: number; in_inbox: number }>();
  for (const slice of chunked(ids))
    for (const r of await all<{ id: string; starred: number; in_inbox: number }>(
      `SELECT id, starred, in_inbox FROM mail_threads WHERE id IN (${slice.map(() => "?").join(",")})`,
      slice,
    ))
      current.set(r.id, r);
  for (const [threadId, t] of threads) {
    const now = current.get(threadId);
    if (!now) continue;
    const starred = t.flagged || touched.has(threadId) ? 1 : 0;
    const leftInbox = folder === "INBOX" && !t.present && now.in_inbox === 1;
    if (!t.dirty && starred === now.starred && !leftInbox) continue;
    await refreshThread(threadId, { starred, ...(leftInbox ? { inInbox: 0 } : {}) });
    touched.delete(threadId);
  }
  return changed;
}

async function imapSync(account: AccountRecord): Promise<SyncResult> {
  const config = readConfig(account);
  const created: string[] = [];
  const touched = new Set<string>();
  let fetched = 0;
  await withImap(config, async (client) => {
    if (!config.folders) config.folders = await discoverFolders(client);
    fetched += await takeNew(client, account, config, "INBOX", false, created, touched);
    if (config.folders.sent)
      fetched += await takeNew(
        client,
        account,
        config,
        config.folders.sent,
        true,
        created,
        touched,
      );
    fetched += await refreshFlags(client, account, "INBOX", touched);
  });
  for (const threadId of touched) await refreshThread(threadId, { starred: 1 });
  await saveConfig(account.id, config);
  return { fetched, created };
}

// ── Actions ─────────────────────────────────────────────────────────────────────────────────

/** Where a message in `folder` should go for this patch, if anywhere. */
export function moveTarget(
  folder: string,
  outgoing: boolean,
  patch: ThreadPatch,
  folders: SpecialFolders,
): string | null {
  const is = (f?: string) => !!f && f === folder;
  if (patch.trashed === true) return folders.trash && !is(folders.trash) ? folders.trash : null;
  if (patch.trashed === false && is(folders.trash))
    return outgoing ? (folders.sent ?? null) : "INBOX";
  if (patch.spam === true) return folders.junk && !is(folders.junk) ? folders.junk : null;
  if (patch.spam === false && is(folders.junk)) return "INBOX";
  if (patch.inInbox === false && folder === "INBOX") return folders.archive ?? null;
  if (patch.inInbox === true && is(folders.archive) && !outgoing) return "INBOX";
  return null;
}

async function imapPushPatch(
  account: AccountRecord,
  externalThreadId: string,
  patch: ThreadPatch,
): Promise<void> {
  if (!externalThreadId.startsWith("imap:")) return;
  const config = readConfig(account);
  const threadId = externalThreadId.slice(5);
  const msgs = await all<{ id: string; external_id: string | null; outgoing: number }>(
    "SELECT id, external_id, outgoing FROM mail_messages WHERE thread_id = ? AND account_id = ?",
    [threadId, account.id],
  );
  const byFolder = new Map<
    string,
    { id: string; uid: number; uidValidity: number; outgoing: boolean }[]
  >();
  for (const m of msgs) {
    const ref = decodeImapRef(m.external_id);
    if (!ref || ref.folder.startsWith("?")) continue;
    const list = byFolder.get(ref.folder) ?? [];
    list.push({ id: m.id, uid: ref.uid, uidValidity: ref.uidValidity, outgoing: !!m.outgoing });
    byFolder.set(ref.folder, list);
  }
  if (!byFolder.size) return;
  await withImap(config, async (client) => {
    config.folders ??= await discoverFolders(client);
    for (const [folder, items] of byFolder) {
      const info = await select(client, folder);
      const live = items.filter((i) => i.uidValidity === info.uidValidity);
      if (!live.length) continue;
      const set = compressSet(live.map((i) => i.uid));
      const flag = async (name: string, on: boolean | undefined, inverse = false) => {
        if (on === undefined) return;
        await client.command(
          `UID STORE ${set} ${on !== inverse ? "+" : "-"}FLAGS.SILENT (${name})`,
        );
      };
      await flag("\\Seen", patch.unread, true);
      await flag("\\Flagged", patch.starred);
      // Moves: grouped by destination, since a thread can hold sent and received mail.
      const targets = new Map<string, typeof live>();
      for (const item of live) {
        const target = moveTarget(folder, item.outgoing, patch, config.folders!);
        if (!target) continue;
        targets.set(target, [...(targets.get(target) ?? []), item]);
      }
      for (const [target, group] of targets) {
        const uids = compressSet(group.map((g) => g.uid));
        let copy: ReturnType<typeof parseCopyUid> = null;
        if (client.capabilities.has("MOVE")) {
          const res = await client.command(`UID MOVE ${uids}`, astring(target));
          copy =
            parseCopyUid(res.tagged.text) ??
            res.untagged.map((r) => parseCopyUid(responseText(r))).find(Boolean) ??
            null;
        } else {
          const res = await client.command(`UID COPY ${uids}`, astring(target));
          copy = parseCopyUid(res.tagged.text);
          await client.command(`UID STORE ${uids} +FLAGS.SILENT (\\Deleted)`);
          await client.command(
            client.capabilities.has("UIDPLUS") ? `UID EXPUNGE ${uids}` : "EXPUNGE",
          );
        }
        for (const g of group) {
          const moved = copy?.map.get(g.uid);
          await run("UPDATE mail_messages SET external_id = ? WHERE id = ?", [
            moved ? encodeImapRef(target, copy!.uidValidity, moved) : `?${target}:0:${g.uid}`,
            g.id,
          ]);
        }
      }
    }
  });
  await saveConfig(account.id, config);
}

async function imapSend(account: AccountRecord, mail: OutgoingMail) {
  const config = readConfig(account);
  const messageId = `${newId().toLowerCase()}@${account.address.split("@")[1]}`;
  const raw = buildMime({
    from: mail.from,
    to: mail.to,
    cc: mail.cc,
    bcc: mail.bcc,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    attachments: mail.attachments,
    messageId,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
  });
  try {
    await sendSmtp(
      { ...config.smtp, username: config.username, password: await password(config) },
      {
        from: account.address,
        to: [...mail.to, ...mail.cc, ...mail.bcc].map((r) => r.address),
      },
      stripBcc(raw),
    );
  } catch (e) {
    if (e instanceof MailAuthFailed)
      throw badRequest(
        "The mail server didn’t accept the password. Enter it again in Mail settings.",
      );
    throw badRequest((e as Error)?.message || "The message couldn’t be sent");
  }
  if (config.appendSent !== false && config.folders?.sent) {
    // Best effort: the mail is out either way.
    await withImap(config, (client) =>
      client.command("APPEND", astring(config.folders!.sent!), "(\\Seen)", {
        literal: new TextEncoder().encode(raw),
      }),
    ).catch((e) => console.error("imap append failed", (e as Error)?.message));
  }
  const recorded = await recordMessage(
    asRow(account),
    {
      headerId: messageId,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      from: mail.from,
      to: mail.to,
      cc: mail.cc,
      bcc: mail.bcc,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      sentAt: nowIso(),
      outgoing: true,
      unread: false,
      attachments: [],
    },
    { threadId: mail.threadId },
  );
  if (!recorded) throw new Error("The message was sent but could not be filed");
  await markThread(recorded.threadId);
  return { threadId: recorded.threadId, messageId: recorded.messageId };
}

async function imapAttachment(
  account: AccountRecord,
  message: MessageRecord,
  ref: string,
): Promise<BodyInit> {
  const where = decodeImapRef(message.externalId);
  if (!where || where.folder.startsWith("?")) throw new Error("Attachment not found");
  const config = readConfig(account);
  const body = await withImap(config, async (client) => {
    const info = await select(client, where.folder);
    if (info.uidValidity !== where.uidValidity) return null;
    const [m] = parseFetch(
      (await client.command(`UID FETCH ${where.uid} (UID BODY.PEEK[])`)).untagged,
    );
    return m?.body ?? null;
  });
  if (!body) throw new Error("Attachment not found");
  const parsed = await PostalMime.parse(body);
  const content = parsed.attachments?.[Number(ref)]?.content;
  if (!content) throw new Error("Attachment not found");
  return content instanceof ArrayBuffer
    ? new Uint8Array(content)
    : new TextEncoder().encode(String(content));
}

export const imapProvider: MailProvider = {
  kind: "imap",
  sync: imapSync,
  send: imapSend,
  pushPatch: imapPushPatch,
  attachment: imapAttachment,
};

// ── Adding an account ───────────────────────────────────────────────────────────────────────

export type ImapAccountInput = {
  address: string;
  name?: string | null;
  username?: string | null;
  password: string;
  imap: ServerConfig;
  smtp: ServerConfig;
};

/** A public host name: not an IP address, not a local name. Workers can't reach internal hosts anyway. */
export function checkHost(host: string, port: number): string {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(h))
    throw badRequest(`“${host}” isn’t a server name`);
  if (/^\d+(\.\d+){3}$/.test(h) || /(^|\.)(localhost|local|internal|lan|home\.arpa)$/.test(h))
    throw badRequest("Use the mail server’s public name");
  if (!ALLOWED_PORTS.has(port)) throw badRequest(`Port ${port} isn’t a mail port`);
  return h;
}

/** Hosts that file sent mail themselves: appending our own copy would duplicate it. */
const SAVES_SENT = /(^|\.)(gmail\.com|googlemail\.com|office365\.com|outlook\.com)$/;

const nextColor = (taken: string[]) =>
  LABEL_COLORS.filter((c) => c !== "gray").find((c) => !taken.includes(c)) ?? "blue";

/**
 * Checks the details by logging in to both servers, then adds (or updates) the account. Nothing
 * is saved unless both work.
 */
export async function connectImap(ctx: MailCtx, input: ImapAccountInput): Promise<AccountRecord> {
  const address = normaliseAddress(input.address);
  if (!isEmail(address)) throw badRequest("That isn’t an email address");
  const imap: ServerConfig = {
    host: checkHost(input.imap.host, input.imap.port),
    port: input.imap.port,
    secure: input.imap.secure,
  };
  const smtp: ServerConfig = {
    host: checkHost(input.smtp.host, input.smtp.port),
    port: input.smtp.port,
    secure: input.smtp.secure,
  };
  const username = input.username?.trim() || address;
  const config: ImapAccountConfig = {
    imap,
    smtp,
    username,
    password: await sealSecret(input.password),
    appendSent: !SAVES_SENT.test(smtp.host),
  };
  try {
    config.folders = await withImap(config, discoverFolders);
  } catch (e) {
    if (e instanceof ProviderAuthError)
      throw badRequest("The IMAP server didn’t accept that username and password");
    throw badRequest(`Couldn’t reach the IMAP server: ${(e as Error)?.message ?? "no answer"}`);
  }
  try {
    await verifySmtp({ ...smtp, username, password: input.password });
  } catch (e) {
    if (e instanceof MailAuthFailed)
      throw badRequest("The SMTP server didn’t accept that username and password");
    throw badRequest(`Couldn’t reach the SMTP server: ${(e as Error)?.message ?? "no answer"}`);
  }

  const mine = await db().select().from(mailAccounts).where(eq(mailAccounts.userId, ctx.userId));
  const existing = mine.find((a) => a.workspaceId === ctx.workspaceId && a.address === address);
  const now = nowIso();
  if (existing) {
    if (existing.kind !== "imap") throw conflict("That address is already connected another way");
    const previous = (existing.configJson ?? {}) as ImapAccountConfig;
    await db()
      .update(mailAccounts)
      .set({
        name: input.name?.trim() || existing.name,
        // Keep how far we got, unless the server changed.
        configJson: {
          ...config,
          state: previous.imap?.host === imap.host ? previous.state : undefined,
        } as Record<string, unknown>,
        syncState: "idle",
        syncError: null,
        updatedAt: now,
      })
      .where(eq(mailAccounts.id, existing.id));
    return (await db().select().from(mailAccounts).where(eq(mailAccounts.id, existing.id)).get())!;
  }
  const id = newId();
  const sameWorkspace = mine.filter((a) => a.workspaceId === ctx.workspaceId);
  await db()
    .insert(mailAccounts)
    .values({
      id,
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      kind: "imap",
      address,
      name: input.name?.trim() || address.split("@")[0]!,
      color: nextColor(sameWorkspace.map((a) => a.color)),
      configJson: config as Record<string, unknown>,
      position: sameWorkspace.length,
      createdAt: now,
      updatedAt: now,
    });
  return (await db().select().from(mailAccounts).where(eq(mailAccounts.id, id)).get())!;
}
