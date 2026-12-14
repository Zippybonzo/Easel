import { requestIpHash } from "@/server/admin/ip";
import {
  getAdminWorkspace,
  nameSchema,
  renameWorkspace,
  slugSchema,
} from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (_request, context) => {
  await requireAdmin("workspaces.read");
  const { id } = await context.params;
  return json(await getAdminWorkspace(id));
});

export const PATCH = route(async (request, context) => {
  const admin = await requireAdmin("workspaces.write");
  const { id } = await context.params;
  const change = await parseBody(
    request,
    z.object({ name: nameSchema.optional(), slug: slugSchema.optional() }),
  );
  await renameWorkspace(admin, id, change, await requestIpHash());
  return json({ ok: true });
});
