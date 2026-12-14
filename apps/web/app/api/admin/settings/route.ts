import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import {
  autoApproveSchema,
  getAutoApprove,
  setAutoApprove,
} from "@/server/tenancy/platform-settings";
import { z } from "zod";

export const GET = route(async () => {
  await requireAdmin("settings.read");
  return json({ autoApprove: await getAutoApprove() });
});

export const PUT = route(async (request) => {
  const admin = await requireAdmin("settings.write");
  const { autoApprove } = await parseBody(request, z.object({ autoApprove: autoApproveSchema }));
  return json({ autoApprove: await setAutoApprove(admin, autoApprove, await requestIpHash()) });
});
