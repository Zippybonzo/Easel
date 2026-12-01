import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { attachmentRefSchema, personSchema } from "@/server/mail/schemas";
import { sendMail } from "@/server/mail/send";
import { z } from "zod";

export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      draftId: z.string().max(40).nullish(),
      accountId: z.string().min(1).max(40),
      fromAddress: z.string().max(254).nullish(),
      to: z.array(personSchema).max(50),
      cc: z.array(personSchema).max(50).optional(),
      bcc: z.array(personSchema).max(50).optional(),
      subject: z.string().max(300),
      blocks: z.array(z.any()).max(2000),
      attachments: z.array(attachmentRefSchema).max(20).optional(),
      threadId: z.string().max(40).nullish(),
      replyToMessageId: z.string().max(40).nullish(),
    }),
  );
  return json(await sendMail(ctx, body), { status: 201 });
});
