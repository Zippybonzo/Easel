import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { scheduleDraft, unscheduleDraft } from "@/server/mail/schedule";
import { draftSchema } from "@/server/mail/schemas";
import { z } from "zod";

/** Send later: save the draft as it stands and send it at `sendAt`. */
export const POST = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({ sendAt: z.string().min(10).max(40), draft: draftSchema }),
  );
  return json({ draft: await scheduleDraft(ctx, id, body as never) });
});

/** Cancel: back to an ordinary draft. */
export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  return json({ draft: await unscheduleDraft(await requireMail(), id) });
});
