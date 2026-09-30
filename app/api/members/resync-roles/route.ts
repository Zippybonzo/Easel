import { json, route } from "@/server/api/handler";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { syncWorkspaceMembers } from "@/server/tenancy/sync";

export const POST = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const result = await syncWorkspaceMembers(ctx.workspace);
  return json(result ?? { synced: 0, left: 0, added: 0, skipped: true });
});
