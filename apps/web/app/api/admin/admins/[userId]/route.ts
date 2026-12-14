import { ADMIN_ROLES } from "@/lib/admin-rbac";
import { changeAdminRole, revokeAdmin } from "@/server/admin/admins";
import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const DELETE = route(async (_request, context) => {
  const admin = await requireAdmin("admins.write");
  const { userId } = await context.params;
  await revokeAdmin(admin, userId, await requestIpHash());
  return json({ ok: true });
});

export const PATCH = route(async (request, context) => {
  const admin = await requireAdmin("admins.write");
  const { userId } = await context.params;
  const { role } = await parseBody(request, z.object({ role: z.enum(ADMIN_ROLES) }));
  await changeAdminRole(admin, userId, role, await requestIpHash());
  return json({ ok: true });
});
