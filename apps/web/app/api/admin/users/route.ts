import { searchUsers } from "@/server/admin/users";
import { json, parseQuery, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (request) => {
  await requirePlatformAdmin();
  const { q } = parseQuery(request, z.object({ q: z.string().max(100).optional() }));
  return json({ users: await searchUsers(q ?? "", "all", { limit: 100 }) });
});
