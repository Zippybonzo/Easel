import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { loadViews } from "@/server/db/queries/database";
import { requireViewCreator, requireViewSource } from "@/server/db/queries/view-access";
import { createView } from "@/server/db/queries/views";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

export const GET = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, databaseId, "view");
  const ownerBlockId = new URL(request.url).searchParams.get("ownerBlockId");
  return json({ views: await loadViews(databaseId, ownerBlockId) });
});

export const POST = route(async (request, { params }) => {
  const { databaseId } = await params;
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      layout: z.enum([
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
      ]),
      ownerBlockId: z.string().max(64).nullable().optional(),
      ownerPageId: z.string().nullable().optional(),
      sourceId: z.string().nullable().optional(),
    }),
  );
  await requireViewCreator(user, databaseId, body);
  const { sourceId, ...rest } = body;
  const external = !!sourceId && sourceId !== databaseId;
  if (external) await requireViewSource(user, databaseId, sourceId, body);
  const view = await createView({
    ...rest,
    databaseId: external ? sourceId : databaseId,
    containerId: external ? databaseId : null,
    actorId: user.id,
  });
  return json({ view }, { status: 201 });
});
