import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { MAIL_WRITE_ACTIONS, mailWrite } from "@/server/mail/writing";
import { z } from "zod";

/** POST: the AI writing tools on an email being written (the selection or the whole draft). */
export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      action: z.enum(MAIL_WRITE_ACTIONS),
      text: z.string().max(40_000).default(""),
      tone: z.string().max(40).nullish(),
      language: z.string().max(40).nullish(),
      instruction: z.string().max(500).nullish(),
      replyToMessageId: z.string().max(40).nullish(),
      subject: z.string().max(300).nullish(),
    }),
  );
  return json(await mailWrite(ctx, { ...body, text: body.text ?? "" }));
});
