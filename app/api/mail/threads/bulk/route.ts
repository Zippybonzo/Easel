import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { patchSchema, patchThreads } from "@/server/mail/threads";
import { z } from "zod";

export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(200), patch: patchSchema }),
  );
  return json({ updated: await patchThreads(ctx, body.ids, body.patch) });
});
