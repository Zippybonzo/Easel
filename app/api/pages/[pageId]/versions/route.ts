import { json, parseQuery, requireAuthContext, route } from "@/server/api/handler";
import { listVersions, saveVersion } from "@/server/db/queries/versions";
import { forceSnapshot } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().max(200).optional(),
});

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "view");
  const { limit, cursor } = parseQuery(request, listQuery);
  return json(await listVersions(pageId, { limit, cursor }));
});

export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  await forceSnapshot(pageId);
  const { id, created } = await saveVersion({
    pageId,
    actorId: user.id,
    reason: "manual",
    skipIfUnchanged: true,
  });
  return json({ id, created }, { status: created ? 201 : 200 });
});
