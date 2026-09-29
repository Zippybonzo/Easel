import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { chunked } from "@/server/db/in-list";
import { markRead } from "@/server/db/queries/notifications";
import { z } from "zod";

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const { ids } = await parseBody(request, z.object({ ids: z.array(z.string()).optional() }));
  if (ids?.length) for (const slice of chunked(ids)) await markRead(user.id, slice);
  else await markRead(user.id);
  return json({ ok: true });
});
