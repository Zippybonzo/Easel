import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { loadViews } from "@/server/db/queries/database";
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
  await requirePermission(user, databaseId, "edit");
  const body = await parseBody(
    request,
    z.object({
      name: z.string().optional(),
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
      ]),
      ownerBlockId: z.string().nullable().optional(),
      ownerPageId: z.string().nullable().optional(),
    }),
  );
  if (body.ownerPageId) await requirePermission(user, body.ownerPageId, "edit");
  const view = await createView({ databaseId, actorId: user.id, ...body });
  return json({ view }, { status: 201 });
});
