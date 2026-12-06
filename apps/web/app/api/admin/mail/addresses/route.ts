import { json, parseQuery, route } from "@/server/api/handler";
import { listAddresses } from "@/server/mail/admin";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (request) => {
  await requirePlatformAdmin();
  const { status, q } = parseQuery(
    request,
    z.object({
      status: z.enum(["pending", "active", "all"]).optional(),
      q: z.string().max(100).optional(),
    }),
  );
  return json(await listAddresses(status ?? "pending", q));
});
