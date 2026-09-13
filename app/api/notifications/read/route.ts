import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { markRead } from "@/server/db/queries/notifications";
import { z } from "zod";

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const { ids } = await parseBody(request, z.object({ ids: z.array(z.string()).optional() }));
  await markRead(user.id, ids);
  return json({ ok: true });
});
