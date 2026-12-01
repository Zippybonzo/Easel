import { notFound } from "@/lib/errors";
import { route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { db } from "@/server/db/client";
import { requireMail } from "@/server/mail/context";
import { gmailAttachment } from "@/server/mail/sync";

/** Renders inline only what can't run script. Everything else downloads. */
const INLINE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain)$/i;

export const GET = route(async (_request, { params }) => {
  const { messageId, index } = await params;
  const ctx = await requireMail();
  const message = await db().query.mailMessages.findFirst({
    where: (m, { eq }) => eq(m.id, messageId),
  });
  const thread = message
    ? await db().query.mailThreads.findFirst({ where: (t, { eq }) => eq(t.id, message.threadId) })
    : null;
  if (!message || !thread || thread.userId !== ctx.userId || thread.workspaceId !== ctx.workspaceId)
    throw notFound("Attachment not found");
  const attachment = message.attachmentsJson[Number(index)];
  if (!attachment) throw notFound("Attachment not found");
  const account = await db().query.mailAccounts.findFirst({
    where: (a, { eq }) => eq(a.id, message.accountId),
  });
  if (!account) throw notFound("Attachment not found");

  let body: BodyInit;
  if (account.kind === "worker") {
    const object = await env().FILES.get(attachment.ref);
    if (!object) throw notFound("Attachment not found");
    body = object.body;
  } else {
    if (!message.externalId) throw notFound("Attachment not found");
    body = (await gmailAttachment(
      account,
      message.externalId,
      attachment.ref,
    )) as unknown as BodyInit;
  }
  const inline = INLINE.test(attachment.type);
  return new Response(body, {
    headers: {
      "content-type": inline ? attachment.type : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
      "cache-control": "private, max-age=3600",
    },
  });
});
