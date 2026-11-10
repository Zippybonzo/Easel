import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { publishSchemaChanged } from "@/server/collab/database";
import { removeSource, renameSource, requireSourceOf } from "@/server/db/queries/data-sources";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { databaseId, sourceId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  await requireSourceOf(databaseId, sourceId);
  if (sourceId !== databaseId) await requirePermission(user, sourceId, "edit");
  const input = await parseBody(request, z.object({ title: z.string().max(2000) }));
  await renameSource({ containerId: databaseId, sourceId, title: input.title, actorId: user.id });
  if (sourceId !== databaseId) await invalidateSidebar();
  publishSchemaChanged(user.id, databaseId);
  return json({ ok: true });
});

export const DELETE = route(async (request, { params }) => {
  const { databaseId, sourceId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const deleteSource = new URL(request.url).searchParams.get("delete") === "1";
  if (deleteSource) await requirePermission(user, sourceId, "full");
  const result = await removeSource({
    containerId: databaseId,
    sourceId,
    actorId: user.id,
    deleteSource,
  });
  if (result.archived) await invalidateSidebar();
  publishSchemaChanged(user.id, databaseId);
  return json(result);
});
