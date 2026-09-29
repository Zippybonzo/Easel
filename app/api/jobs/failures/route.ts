import { notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { listFailures, retryFailure } from "@/server/queue/failures";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  return json({ failures: await listFailures(ctx.workspace.id) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const { id } = await parseBody(request, z.object({ id: z.string() }));
  const mine = (await listFailures(ctx.workspace.id, 500)).some((f: any) => f.id === id);
  if (!mine) throw notFound();
  await retryFailure(id);
  return json({ ok: true });
});
