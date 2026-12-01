import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { deleteDraft, saveDraft } from "@/server/mail/labels";
import { draftSchema } from "@/server/mail/schemas";

export const PUT = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const body = await parseBody(request, draftSchema);
  return json({ draft: await saveDraft(ctx, id, body as never) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  await deleteDraft(await requireMail(), id);
  return json({ ok: true });
});
