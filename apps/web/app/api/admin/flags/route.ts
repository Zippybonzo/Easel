import { requestIpHash } from "@/server/admin/ip";
import { json, parseBody, route } from "@/server/api/handler";
import { createFlag, listFlags } from "@/server/flags/flags";
import { flagBody } from "@/server/flags/schemas";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async () => {
  await requireAdmin("flags.read");
  return json({ flags: await listFlags() });
});

export const POST = route(async (request) => {
  const admin = await requireAdmin("flags.write");
  const { key, ...input } = await parseBody(request, flagBody.extend({ key: z.string().min(1) }));
  return json({ flag: await createFlag(admin, key, input, await requestIpHash()) });
});
