import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { sendMail } from "@/server/mail/send";
import { z } from "zod";

const person = z.object({
  address: z.string().min(3).max(254),
  name: z.string().max(200).nullish(),
});

export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      draftId: z.string().max(40).nullish(),
      accountId: z.string().min(1).max(40),
      to: z.array(person).max(50),
      cc: z.array(person).max(50).optional(),
      bcc: z.array(person).max(50).optional(),
      subject: z.string().max(300),
      blocks: z.array(z.any()).max(2000),
      threadId: z.string().max(40).nullish(),
      replyToMessageId: z.string().max(40).nullish(),
    }),
  );
  return json(await sendMail(ctx, body), { status: 201 });
});
