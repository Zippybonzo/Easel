import { listAdminWorkspaces } from "@/server/admin/workspaces";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async (request) => {
  await requireAdmin("workspaces.read");
  const { q, status } = parseQuery(
    request,
    z.object({
      q: z.string().max(100).optional(),
      status: z.enum(["active", "suspended", "deleted"]).optional(),
    }),
  );
  return json({ workspaces: await listAdminWorkspaces({ q, status, limit: 200 }) });
});
