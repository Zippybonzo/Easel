import { ADMIN_ROLES } from "@/lib/admin-rbac";
import { grantAdmin, listPlatformAdmins } from "@/server/admin/admins";
import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async () => {
  await requireAdmin("admins.read");
  return json(await listPlatformAdmins());
});

export const POST = route(async (request) => {
  const admin = await requireAdmin("admins.write");
  const { userId, note, role } = await parseBody(
    request,
    z.object({
      userId: z.string().min(1),
      note: z.string().trim().max(200).optional(),
      role: z.enum(ADMIN_ROLES).optional(),
    }),
  );
  await grantAdmin(admin, userId, note || null, role ?? "admin", await requestIpHash());
  return json({ ok: true });
});
