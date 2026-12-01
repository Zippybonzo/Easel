import { newId } from "@/lib/ids";
import { normaliseAddress, parseAddressList } from "@/lib/mail/addresses";
import { nowIso } from "@/lib/time";
import PostalMime from "postal-mime";
import { type EaselEnv, env } from "../cf";
import { first } from "../db/client";
import { enqueue } from "../queue/producer";
import { type MailAccountRow, recordMessage } from "./store";
import { announceNewThread } from "./stream";

/**
 * Mail the Worker receives. A Cloudflare Email Routing rule sends an address (or the whole
 * domain) to this Worker; `email()` in worker/index.ts hands each message here. The address
 * must belong to a member's worker account, otherwise the sender gets a permanent rejection
 * rather than a black hole.
 */

const MAX_BYTES = 25 * 1024 * 1024;
/** Attachments beyond this are dropped from storage but noted; the raw .eml still has them. */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export const rawKey = (a: { workspaceId: string; id: string }, messageId: string) =>
  `mail/${a.workspaceId}/${a.id}/${messageId}.eml`;
export const attachmentKey = (
  a: { workspaceId: string; id: string },
  messageId: string,
  i: number,
) => `mail/${a.workspaceId}/${a.id}/${messageId}/${i}`;

async function accountFor(address: string): Promise<MailAccountRow | null> {
  const row = await first<{
    id: string;
    workspace_id: string;
    user_id: string;
    kind: "worker";
    address: string;
    name: string;
  }>(
    "SELECT id, workspace_id, user_id, kind, address, name FROM mail_accounts WHERE kind = 'worker' AND status = 'active' AND address = ?",
    [normaliseAddress(address)],
  );
  return row
    ? {
        id: row.id,
        workspaceId: row.workspace_id,
        userId: row.user_id,
        kind: "worker",
        address: row.address,
        name: row.name,
      }
    : null;
}

const strip = (id: string | undefined | null) => id?.trim().replace(/^<|>$/g, "") || null;

export async function receiveEmail(message: ForwardableEmailMessage): Promise<void> {
  const account = await accountFor(message.to);
  if (!account) {
    message.setReject("550 5.1.1 No such mailbox");
    return;
  }
  if (message.rawSize > MAX_BYTES) {
    message.setReject("552 5.3.4 Message too large");
    return;
  }
  const raw = await new Response(message.raw).arrayBuffer();
  const parsed = await PostalMime.parse(raw);

  const id = newId();
  const files = env().FILES;
  await files.put(rawKey(account, id), raw, { httpMetadata: { contentType: "message/rfc822" } });

  const attachments: {
    filename: string;
    type: string;
    size: number;
    inline: boolean;
    contentId: string | null;
    ref: string;
  }[] = [];
  let index = 0;
  for (const a of parsed.attachments ?? []) {
    const content = a.content instanceof ArrayBuffer ? a.content : null;
    const size = content?.byteLength ?? 0;
    if (!content || size > MAX_ATTACHMENT_BYTES) continue;
    const ref = attachmentKey(account, id, index++);
    await files.put(ref, content, {
      httpMetadata: { contentType: a.mimeType || "application/octet-stream" },
    });
    attachments.push({
      filename: a.filename || "attachment",
      type: a.mimeType || "application/octet-stream",
      size,
      inline: a.disposition === "inline" && !!a.contentId,
      contentId: strip(a.contentId),
      ref,
    });
  }

  const from = parsed.from?.address
    ? { address: normaliseAddress(parsed.from.address), name: parsed.from.name?.trim() || null }
    : { address: normaliseAddress(message.from), name: null };
  const list = (v: { address?: string; name?: string }[] | undefined) =>
    (v ?? [])
      .filter((r) => r.address)
      .map((r) => ({ address: normaliseAddress(r.address!), name: r.name?.trim() || null }));
  const refs = (parsed.references ?? "").match(/<([^>]+)>/g)?.map((r) => r.slice(1, -1)) ?? [];
  const spamHeader = [
    message.headers.get("x-spam-flag"),
    message.headers.get("x-spam-status"),
  ].some((v) => /^\s*(yes|true)/i.test(v ?? ""));
  const sentAt =
    parsed.date && !Number.isNaN(Date.parse(parsed.date))
      ? new Date(parsed.date).toISOString()
      : nowIso();

  const recorded = await recordMessage(
    account,
    {
      headerId:
        strip(parsed.messageId) ??
        strip(message.headers.get("message-id")) ??
        `${id}@received.local`,
      inReplyTo: strip(parsed.inReplyTo),
      references: refs,
      from,
      to: list(parsed.to).length ? list(parsed.to) : parseAddressList(message.to),
      cc: list(parsed.cc),
      bcc: [],
      subject: parsed.subject?.trim() || "(no subject)",
      text: parsed.text ?? null,
      html: parsed.html ?? null,
      // A clock far from ours is a broken sender; our receipt time keeps the inbox in order.
      sentAt: Math.abs(Date.parse(sentAt) - Date.now()) > 7 * 86_400_000 ? nowIso() : sentAt,
      outgoing: false,
      unread: true,
      attachments,
      rawKey: rawKey(account, id),
    },
    { spam: spamHeader },
  );
  if (!recorded) {
    // A redelivery: nothing new, so the stored copy is surplus.
    await files.delete([rawKey(account, id), ...attachments.map((a) => a.ref)]);
    return;
  }
  // The member's open tabs hear about it now; labels from the AI follow as a "changed".
  await announceNewThread(recorded.threadId);
  if (!spamHeader) await enqueue({ type: "mail_autolabel", threadId: recorded.threadId });
}

export type { EaselEnv };
