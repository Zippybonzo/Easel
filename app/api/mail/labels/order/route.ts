import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { listLabels, reorderLabels } from "@/server/mail/labels";
import { z } from "zod";

/** PUT: the member's labels in a new order (drag to reorder in the sidebar). */
export const PUT = route(async (request) => {
  const ctx = await requireMail();
  const { ids } = await parseBody(request, z.object({ ids: z.array(z.string().max(40)).max(200) }));
  await reorderLabels(ctx, ids);
  return json({ labels: await listLabels(ctx) });
});
