import { badRequest } from "@/lib/errors";
import { displayName, isEmail, withPrefix } from "@/lib/mail/addresses";
import { blocksToEmail } from "@/lib/mail/html";
import type { Recipient, SendInput } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db, run } from "../db/client";
import { mailDrafts, mailMessages } from "../db/schema";
import { aliasesOf, getAccount } from "./accounts";
import {
  MAX_ATTACHMENT_TOTAL,
  attachmentLimitMessage,
  inlineUploadedImages,
  loadAttachedFiles,
} from "./attachments";
import { providerFor } from "./providers";
import { type MailCtx, noteContacts } from "./store";

const MAX_RECIPIENTS = 50;
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const cleanList = (list: Recipient[] | undefined): Recipient[] => {
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const r of list ?? []) {
    const address = r.address.trim().toLowerCase();
    if (!isEmail(address)) throw badRequest(`“${r.address}” isn’t a valid email address`);
    if (seen.has(address)) continue;
    seen.add(address);
    out.push({ address, name: r.name?.trim() || null });
  }
  return out;
};

/** What a reply quotes: the original as plain text, escaped. Never re-sends a sender's HTML. */
export function quotedFrom(original: typeof mailMessages.$inferSelect) {
  const who = displayName({ name: original.fromName, address: original.fromAddress });
  const when = new Date(original.sentAt).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  const attribution = `On ${when} UTC, ${who} <${original.fromAddress}> wrote:`;
  const body = (original.textBody ?? original.snippet ?? "").trim().slice(0, 20_000);
  return {
    attribution,
    text: body,
    html: escapeHtml(body).replace(/\r?\n/g, "<br>"),
  };
}

export async function sendMail(
  ctx: MailCtx,
  input: SendInput,
): Promise<{ threadId: string; messageId: string }> {
  const account = await getAccount(ctx, input.accountId);
  if (account.status !== "active")
    throw badRequest("This address is waiting for a platform admin to approve it");
  const to = cleanList(input.to);
  const cc = cleanList(input.cc);
  const bcc = cleanList(input.bcc);
  if (!to.length && !cc.length && !bcc.length) throw badRequest("Add someone to send this to");
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS)
    throw badRequest(`That’s more than ${MAX_RECIPIENTS} recipients`);

  let original: typeof mailMessages.$inferSelect | undefined;
  if (input.replyToMessageId) {
    original = (await ownedMessage(ctx, input.replyToMessageId)) ?? undefined;
    if (!original) throw badRequest("The message you’re replying to is gone");
  }
  // An alias must be one the provider has verified for this account; anything else is refused
  // rather than sent with a From the provider would rewrite or reject.
  const alias = input.fromAddress?.trim().toLowerCase()
    ? aliasesOf(account).find(
        (a) => a.address.toLowerCase() === input.fromAddress!.trim().toLowerCase(),
      )
    : null;
  if (
    input.fromAddress?.trim() &&
    !alias &&
    input.fromAddress.trim().toLowerCase() !== account.address.toLowerCase()
  )
    throw badRequest("That address isn’t set up to send from this account");
  const from: Recipient = alias
    ? { address: alias.address, name: alias.name || account.name }
    : { address: account.address, name: account.name };
  const subject =
    (input.subject ?? "").trim() ||
    (original ? withPrefix("Re", original.subject) : "(no subject)");
  const quoted = original ? quotedFrom(original) : null;
  // The editor puts the signature in the body itself, so it is not added again here.
  const { blocks, images } = await inlineUploadedImages(ctx, input.blocks ?? []);
  const { html, text } = blocksToEmail(blocks, { quoted });
  const inlineBytes = images.reduce((n, i) => n + i.bytes.byteLength, 0);
  if (inlineBytes > MAX_ATTACHMENT_TOTAL) throw badRequest(attachmentLimitMessage());
  const files = await loadAttachedFiles(
    ctx,
    input.attachments ?? [],
    MAX_ATTACHMENT_TOTAL - inlineBytes,
  );
  if (!text.trim() && !html.trim() && !files.length) throw badRequest("Write something first");

  const references = original
    ? [...(original.referencesJson ?? []), ...(original.headerId ? [original.headerId] : [])]
    : [];
  const result = await providerFor(account).send(account, {
    from,
    to,
    cc,
    bcc,
    subject,
    html,
    text,
    attachments: [
      ...images.map((i) => ({
        filename: i.filename,
        type: i.type,
        bytes: i.bytes,
        inline: true,
        contentId: i.contentId,
      })),
      ...files.map((f) => ({ ...f, inline: false, contentId: null })),
    ],
    inReplyTo: original?.headerId ?? null,
    references,
    threadId: input.threadId ?? original?.threadId ?? null,
  });
  await noteContacts(ctx, [...to, ...cc], nowIso());
  const { threadId, messageId } = result;
  if (input.draftId) {
    const { deleteDraft } = await import("./labels");
    await deleteDraft(ctx, input.draftId);
  }
  return { threadId, messageId };
}

/** A message the member owns (through its thread), or null. */
export async function ownedMessage(
  ctx: MailCtx,
  messageId: string,
): Promise<typeof mailMessages.$inferSelect | null> {
  const message = await db()
    .select()
    .from(mailMessages)
    .where(eq(mailMessages.id, messageId))
    .get();
  if (!message) return null;
  const thread = await db().query.mailThreads.findFirst({
    where: (t, { eq: is }) => is(t.id, message.threadId),
  });
  if (!thread || thread.userId !== ctx.userId || thread.workspaceId !== ctx.workspaceId)
    return null;
  return message;
}

export { mailDrafts };
