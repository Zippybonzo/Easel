import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { createView, listViews } from "@/server/mail/labels";
import { z } from "zod";

const viewSchema = z.object({
  name: z.string().min(1).max(60),
  icon: z.string().max(16).nullish(),
  layout: z.enum(["list", "table"]).optional(),
  filter: z.record(z.any()),
  sort: z.enum(["newest", "oldest"]).optional(),
  group: z.enum(["none", "label", "account", "sender", "day"]).optional(),
  columns: z.array(z.string().max(20)).max(10).optional(),
});

export const GET = route(async () => json({ views: await listViews(await requireMail()) }));

export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(request, viewSchema);
  return json({ view: await createView(ctx, body as never) }, { status: 201 });
});
