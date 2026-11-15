import { json, route } from "@/server/api/handler";
import { publishApp, unpublishApp } from "@/server/bases/apps";
import { requireBase } from "@/server/bases/registry";

/** Publishes the app as it stands; visitors keep seeing this copy until the next publish. */
export const POST = route(async (_request, { params }) => {
  const { baseId, appId } = await params;
  const open = await requireBase(baseId, "manage");
  return json({ app: await publishApp(open, appId) });
});

/** Takes the app offline. Its address is kept for when it is published again. */
export const DELETE = route(async (_request, { params }) => {
  const { baseId, appId } = await params;
  const open = await requireBase(baseId, "manage");
  return json({ app: await unpublishApp(open, appId) });
});
