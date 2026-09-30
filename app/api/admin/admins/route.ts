import { grantAdmin, listPlatformAdmins } from "@/server/admin/admins";
import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async () => {
  await requirePlatformAdmin();
  return json(await listPlatformAdmins());
});

export const POST = route(async (request) => {
  const admin = await requirePlatformAdmin();
  const { userId, note } = await parseBody(
    request,
    z.object({ userId: z.string().min(1), note: z.string().trim().max(200).optional() }),
  );
  await grantAdmin(admin, userId, note || null, await requestIpHash());
  return json({ ok: true });
});
