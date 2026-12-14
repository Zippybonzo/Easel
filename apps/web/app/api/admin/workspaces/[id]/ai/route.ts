import { notFound } from "@/lib/errors";
import { requestIpHash } from "@/server/admin/ip";
import { adminWorkspaceAi } from "@/server/ai/admin";
import { grantInputSchema, setWorkspaceGrant } from "@/server/ai/config";
import { json, parseBody, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import { requireAdmin } from "@/server/tenancy/platform";

async function requireWorkspace(id: string) {
  if (!(await first("SELECT id FROM workspace WHERE id = ?", [id])))
    throw notFound("Workspace not found");
}

export const GET = route(async (_request, context) => {
  await requireAdmin("workspaces.read");
  const { id } = await context.params;
  await requireWorkspace(id);
  return json(await adminWorkspaceAi(id));
});

/** Turns AI on or off, picks the models, budget and caps. Audited by `setWorkspaceGrant`. */
export const PUT = route(async (request, context) => {
  const admin = await requireAdmin("workspaces.write");
  const { id } = await context.params;
  await requireWorkspace(id);
  const input = await parseBody(request, grantInputSchema.strict());
  await setWorkspaceGrant(admin, id, input, await requestIpHash());
  return json(await adminWorkspaceAi(id));
});
