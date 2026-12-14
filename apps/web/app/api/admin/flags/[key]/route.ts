import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { updateFlag } from "@/server/flags/flags";
import { flagBody } from "@/server/flags/schemas";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const PATCH = route(async (request, context) => {
  const admin = await requireAdmin("flags.write");
  const { key } = await context.params;
  const { reason, archived, ...input } = await parseBody(
    request,
    flagBody.extend({
      reason: z.string().trim().max(500).optional(),
      archived: z.boolean().optional(),
    }),
  );
  return json({
    flag: await updateFlag(
      admin,
      key,
      { ...input, archived },
      reason || null,
      await requestIpHash(),
    ),
  });
});
