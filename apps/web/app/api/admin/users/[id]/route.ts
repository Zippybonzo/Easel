import { requestIpHash } from "@/server/admin/ip";
import { changeUser, getAdminUser, userActions } from "@/server/admin/users";
import { reasonSchema } from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (_request, context) => {
  await requireAdmin("users.read");
  const { id } = await context.params;
  return json(await getAdminUser(id));
});

export const POST = route(async (request, context) => {
  const admin = await requireAdmin("users.write");
  const { id } = await context.params;
  const { action, reason } = await parseBody(
    request,
    z.object({ action: z.enum(userActions), reason: reasonSchema.optional() }),
  );
  await changeUser(admin, id, action, reason, await requestIpHash());
  return json({ ok: true });
});
