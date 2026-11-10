import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { publishSchemaChanged } from "@/server/collab/database";
import { addNewSource, linkSource, reorderSources } from "@/server/db/queries/data-sources";
import { loadDatabase } from "@/server/db/queries/database";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

const layout = z.enum([
  "table",
  "board",
  "gallery",
  "list",
  "calendar",
  "timeline",
  "chart",
  "map",
  "feed",
  "form",
  "dashboard",
]);

const body = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("new"),
    title: z.string().max(2000).optional(),
    layout: layout.optional(),
  }),
  z.object({ mode: z.literal("link"), sourceId: z.string().min(1), layout: layout.optional() }),
]);

export const GET = route(async (_request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const level = await requirePermission(user, databaseId, "view");
  const database = await loadDatabase(databaseId, null, { viewer: user, level });
  return json({ sources: database.sources ?? [] });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const input = await parseBody(request, body);
  if (input.mode === "link") {
    await requirePermission(user, input.sourceId, "view");
    const added = await linkSource({
      containerId: databaseId,
      sourceId: input.sourceId,
      layout: input.layout,
      actorId: user.id,
    });
    publishSchemaChanged(user.id, databaseId);
    return json(added, { status: 201 });
  }
  const added = await addNewSource({
    containerId: databaseId,
    title: input.title,
    layout: input.layout,
    actorId: user.id,
  });
  await invalidateSidebar();
  publishSchemaChanged(user.id, databaseId);
  return json(added, { status: 201 });
});

export const PATCH = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "edit");
  const input = await parseBody(request, z.object({ order: z.array(z.string()).max(100) }));
  await reorderSources(databaseId, input.order);
  publishSchemaChanged(user.id, databaseId);
  return json({ ok: true });
});
