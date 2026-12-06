import { json, route } from "@/server/api/handler";
import { deleteApp, draftContext, getApp, toPublicApp, updateApp } from "@/server/bases/apps";
import { requireBase } from "@/server/bases/registry";
import { readBody, zUlid } from "@/server/bases/zod";
import { z } from "zod";

/** One app, with its draft described the way the runtime shows it (`?describe=1`). */
export const GET = route(async (request, { params }) => {
  const { baseId, appId } = await params;
  const open = await requireBase(baseId, "read");
  const app = await getApp(open, appId);
  if (new URL(request.url).searchParams.get("describe") !== "1") return json({ app });
  const ctx = await draftContext(open, appId);
  return json({ app, preview: toPublicApp(ctx, { workspaceName: "", viewerName: null }) });
});

export const PATCH = route(async (request, { params }) => {
  const { baseId, appId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      icon: z.string().max(16).nullable().optional(),
      position: z.number().finite().optional(),
      settings: z
        .object({
          access: z.enum(["link", "signed_in", "members"]).optional(),
          permission: z.enum(["view", "submit", "edit"]).optional(),
          rowScope: z.enum(["all", "own"]).optional(),
        })
        .optional(),
      pageOrder: z.array(zUlid).max(60).optional(),
    }),
  );
  return json({ app: await updateApp(open, appId, input) });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, appId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteApp(open, appId);
  return new Response(null, { status: 204 });
});
