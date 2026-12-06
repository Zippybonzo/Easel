import { requestIpHash } from "@/server/admin/ip";
import { rejectRequest } from "@/server/admin/requests";
import { reasonSchema } from "@/server/admin/workspaces";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const POST = route(async (request, context) => {
  const admin = await requirePlatformAdmin();
  const { id } = await context.params;
  const { note } = await parseBody(request, z.object({ note: reasonSchema }));
  await rejectRequest(admin, id, note, await requestIpHash());
  return json({ ok: true });
});
