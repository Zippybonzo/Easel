import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { markPlatformRead } from "@/server/notifications/platform";
import { z } from "zod";

/** Marks platform notifications read where there is no workspace Inbox (/welcome). */
export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const { ids } = await parseBody(
    request,
    z.object({ ids: z.array(z.string()).max(500).optional() }),
  );
  await markPlatformRead(user.id, ids);
  return json({ ok: true });
});
