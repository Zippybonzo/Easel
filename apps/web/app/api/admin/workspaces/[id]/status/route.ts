import { requestIpHash } from "@/server/admin/ip";
import { changeWorkspaceStatus, reasonSchema, statusActions } from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const POST = route(async (request, context) => {
  const admin = await requireAdmin("workspaces.write");
  const { id } = await context.params;
  const { action, reason } = await parseBody(
    request,
    z.object({ action: z.enum(statusActions), reason: reasonSchema.optional() }),
  );
  await changeWorkspaceStatus(admin, id, action, reason, await requestIpHash());
  return json({ ok: true });
});
