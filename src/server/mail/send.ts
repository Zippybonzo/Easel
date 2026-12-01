import { badRequest, forbidden } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { displayName, isEmail, withPrefix } from "@/lib/mail/addresses";
import { blocksToEmail } from "@/lib/mail/html";
import type { Recipient, SendInput } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { env } from "../cf";
import { db, run } from "../db/client";
import { mailDrafts, mailMessages } from "../db/schema";
import { getAccount } from "./accounts";
import { gmail } from "./google";
import { inlineUploadedImages } from "./images";
import { base64Url, buildMime } from "./mime";
import { type MailCtx, noteContacts, recordMessage } from "./store";
import { asRow, storeGmailThread } from "./sync";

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
function quotedFrom(original: typeof mailMessages.$inferSelect) {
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
  const to = cleanList(input.to);
  const cc = cleanList(input.cc);
  const bcc = cleanList(input.bcc);
  if (!to.length && !cc.length && !bcc.length) throw badRequest("Add someone to send this to");
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS)
    throw badRequest(`That’s more than ${MAX_RECIPIENTS} recipients`);

  let original: typeof mailMessages.$inferSelect | undefined;
  if (input.replyToMessageId) {
    original = await db()
      .select()
      .from(mailMessages)
      .where(eq(mailMessages.id, input.replyToMessageId))
      .get();
    if (!original) throw badRequest("The message you’re replying to is gone");
    const owner = await db().query.mailThreads.findFirst({
      where: (t, { eq: is }) => is(t.id, original!.threadId),
    });
    if (!owner || owner.userId !== ctx.userId || owner.workspaceId !== ctx.workspaceId)
      throw forbidden();
  }
  const from: Recipient = { address: account.address, name: account.name };
  const subject =
    (input.subject ?? "").trim() ||
    (original ? withPrefix("Re", original.subject) : "(no subject)");
  const quoted = original ? quotedFrom(original) : null;
  // The editor puts the signature in the body itself, so it is not added again here.
  const { blocks, images } = await inlineUploadedImages(ctx, input.blocks ?? []);
  const { html, text } = blocksToEmail(blocks, { quoted });
  if (!text.trim() && !html.trim()) throw badRequest("Write something first");

  const references = original
    ? [...(original.referencesJson ?? []), ...(original.headerId ? [original.headerId] : [])]
    : [];
  const inReplyTo = original?.headerId ?? null;
  const sentAt = nowIso();
  let threadId: string;
  let messageId: string;

  if (account.kind === "gmail") {
    const raw = buildMime({
      from,
      to,
      cc,
      bcc,
      subject,
      html,
      text,
      inline: images,
      messageId: `${newId().toLowerCase()}@${account.address.split("@")[1]}`,
      inReplyTo,
      references,
    });
    const threadExternal = input.threadId
      ? (
          await db().query.mailThreads.findFirst({
            where: (t, { eq: is }) => is(t.id, input.threadId!),
          })
        )?.externalId
      : null;
    const sent = await gmail<{ id: string; threadId: string }>(account, "/messages/send", {
      method: "POST",
      json: { raw: base64Url(raw), ...(threadExternal ? { threadId: threadExternal } : {}) },
    });
    const g = await gmail(account, `/threads/${sent.threadId}?format=full`);
    const stored = await storeGmailThread(account, g);
    if (!stored) throw new Error("Gmail sent the message but it didn’t come back");
    threadId = stored.threadId;
    const row = await db().query.mailMessages.findFirst({
      where: (m, { eq: is, and: both }) =>
        both(is(m.accountId, account.id), is(m.externalId, sent.id)),
    });
    messageId = row?.id ?? sent.id;
    await noteContacts(ctx, [...to, ...cc], sentAt);
  } else {
    const binding = env().EMAIL;
    if (!binding) throw badRequest("Sending from this address isn’t set up on this server yet");
    const headers: Record<string, string> = {};
    if (inReplyTo) headers["In-Reply-To"] = `<${inReplyTo}>`;
    if (references.length)
      headers.References = references
        .slice(-20)
        .map((r) => `<${r}>`)
        .join(" ");
    let result: { messageId: string };
    try {
      result = await binding.send({
        from: account.name ? { email: account.address, name: account.name } : account.address,
        ...(to.length
          ? {
              to: to.map((r) => (r.name ? { email: r.address, name: r.name } : r.address)) as never,
            }
          : {}),
        ...(cc.length ? { cc: cc.map((r) => r.address) } : {}),
        ...(bcc.length ? { bcc: bcc.map((r) => r.address) } : {}),
        subject,
        html,
        text,
        ...(images.length
          ? {
              attachments: images.map((i) => ({
                content: i.bytes,
                filename: i.filename,
                type: i.type,
                disposition: "inline" as const,
                contentId: i.contentId,
              })),
            }
          : {}),
        ...(Object.keys(headers).length ? { headers } : {}),
      });
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "E_SENDER_DOMAIN_NOT_AVAILABLE" || code === "E_SENDER_NOT_VERIFIED")
        throw badRequest("This domain isn’t set up for sending yet");
      if (code === "E_RATE_LIMIT_EXCEEDED" || code === "E_DAILY_LIMIT_EXCEEDED")
        throw badRequest("You’ve hit the sending limit for now. Try again later.");
      throw badRequest((e as Error)?.message || "The message couldn’t be sent");
    }
    const recorded = await recordMessage(
      asRow(account),
      {
        headerId: result.messageId.replace(/^<|>$/g, ""),
        inReplyTo,
        references,
        from,
        to,
        cc,
        bcc,
        subject,
        text,
        html,
        sentAt,
        outgoing: true,
        unread: false,
        attachments: [],
      },
      { threadId: input.threadId ?? original?.threadId ?? null },
    );
    if (!recorded) throw new Error("The message was sent but could not be filed");
    threadId = recorded.threadId;
    messageId = recorded.messageId;
  }
  if (input.draftId)
    await run("DELETE FROM mail_drafts WHERE id = ? AND user_id = ?", [input.draftId, ctx.userId]);
  return { threadId, messageId };
}

export { mailDrafts };
