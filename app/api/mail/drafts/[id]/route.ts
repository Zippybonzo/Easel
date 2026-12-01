import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { deleteDraft, saveDraft } from "@/server/mail/labels";
import { z } from "zod";

const person = z.object({ address: z.string().max(254), name: z.string().max(200).nullish() });

export const PUT = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      accountId: z.string().max(40).nullish(),
      threadId: z.string().max(40).nullish(),
      replyToMessageId: z.string().max(40).nullish(),
      to: z.array(person).max(50),
      cc: z.array(person).max(50),
      bcc: z.array(person).max(50),
      subject: z.string().max(300),
      blocks: z.array(z.any()).max(2000),
    }),
  );
  return json({ draft: await saveDraft(ctx, id, body as never) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  await deleteDraft(await requireMail(), id);
  return json({ ok: true });
});
