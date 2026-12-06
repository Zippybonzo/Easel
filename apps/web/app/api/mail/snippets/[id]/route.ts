import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { deleteSnippet, saveSnippet } from "@/server/mail/labels";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(1).max(80),
  subject: z.string().max(200).nullish(),
  blocks: z.array(z.any()).max(500),
});

export const PATCH = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  return json({ snippet: await saveSnippet(ctx, await parseBody(request, schema), id) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  await deleteSnippet(await requireMail(), id);
  return json({ ok: true });
});
