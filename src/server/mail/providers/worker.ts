import { badRequest } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { env } from "../../cf";
import { recordMessage } from "../store";
import { asRow } from "./gmail";
import type { AccountRecord, MailProvider, MessageRecord, OutgoingMail } from "./types";

/**
 * Addresses on a domain Easel receives for (`@zippee.me`). Mail arrives through the Worker's
 * `email()` handler (../inbound.ts), so there is nothing to sync; sending goes out through the
 * Cloudflare Email Service binding.
 */

async function workerSend(account: AccountRecord, mail: OutgoingMail) {
  const binding = env().EMAIL;
  if (!binding) throw badRequest("Sending from this address isn’t set up on this server yet");
  const headers: Record<string, string> = {};
  if (mail.inReplyTo) headers["In-Reply-To"] = `<${mail.inReplyTo}>`;
  if (mail.references.length)
    headers.References = mail.references
      .slice(-20)
      .map((r) => `<${r}>`)
      .join(" ");
  let result: { messageId: string };
  try {
    result = await binding.send({
      from: account.name ? { email: account.address, name: account.name } : account.address,
      ...(mail.to.length
        ? {
            to: mail.to.map((r) =>
              r.name ? { email: r.address, name: r.name } : r.address,
            ) as never,
          }
        : {}),
      ...(mail.cc.length ? { cc: mail.cc.map((r) => r.address) } : {}),
      ...(mail.bcc.length ? { bcc: mail.bcc.map((r) => r.address) } : {}),
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      ...(mail.attachments.length
        ? {
            attachments: mail.attachments.map((a) => ({
              content: a.bytes,
              filename: a.filename,
              type: a.type,
              disposition: a.inline && a.contentId ? ("inline" as const) : ("attachment" as const),
              ...(a.inline && a.contentId ? { contentId: a.contentId } : {}),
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
  // What we sent is kept as the provider would: attachments are noted, their bytes are not.
  const recorded = await recordMessage(
    asRow(account),
    {
      headerId: result.messageId.replace(/^<|>$/g, ""),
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
  return { threadId: recorded.threadId, messageId: recorded.messageId };
}

async function workerAttachment(
  _account: AccountRecord,
  _message: MessageRecord,
  ref: string,
): Promise<BodyInit> {
  const object = await env().FILES.get(ref);
  if (!object) throw new Error("Attachment not found");
  return object.body;
}

export const workerProvider: MailProvider = {
  kind: "worker",
  sync: async () => ({ fetched: 0, created: [] }),
  send: workerSend,
  pushPatch: async () => {},
  attachment: workerAttachment,
};

/** A worker address that was handed to someone else: its old mail stays readable here. */
export const retiredProvider: MailProvider = {
  ...workerProvider,
  kind: "retired",
  send: async () => {
    throw badRequest("This address now belongs to someone else");
  },
};
