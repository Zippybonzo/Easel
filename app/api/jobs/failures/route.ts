import { forbidden } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { listFailures, retryFailure } from "@/server/queue/failures";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden();
  return json({ failures: await listFailures() });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden();
  const { id } = await parseBody(request, z.object({ id: z.string() }));
  await retryFailure(id);
  return json({ ok: true });
});
