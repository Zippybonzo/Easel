import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { deleteView, updateView } from "@/server/mail/labels";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(1).max(60),
  icon: z.string().max(16).nullish(),
  layout: z.enum(["list", "table"]).optional(),
  filter: z.record(z.any()),
  sort: z.enum(["newest", "oldest"]).optional(),
  group: z.enum(["none", "label", "account", "sender", "day"]).optional(),
  columns: z.array(z.string().max(20)).max(10).optional(),
});

export const PATCH = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  return json({ view: await updateView(ctx, id, (await parseBody(request, schema)) as never) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  await deleteView(await requireMail(), id);
  return json({ ok: true });
});
