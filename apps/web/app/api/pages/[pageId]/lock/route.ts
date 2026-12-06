import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { updatePage } from "@/server/db/queries/pages";
import { setPageLock } from "@/server/durable-objects/client";
import { requirePermission } from "@/server/permissions/resolve";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  const { locked } = await parseBody(request, z.object({ locked: z.boolean() }));
  await updatePage(pageId, { locked }, user.id);
  await setPageLock(pageId, locked);
  return json({ locked });
});
