import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { resolveUpgradeRequest } from "@/server/plans/requests";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const POST = route(async (request, context) => {
  const admin = await requirePlatformAdmin();
  const { id } = await context.params;
  const body = await parseBody(
    request,
    z.object({
      decision: z.enum(["approve", "decline"]),
      note: z.string().trim().max(500).optional(),
    }),
  );
  await resolveUpgradeRequest(admin, id, body.decision, body.note, await requestIpHash());
  return json({ ok: true });
});
