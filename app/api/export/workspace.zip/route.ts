import { newId } from "@/lib/ids";
import { json, route } from "@/server/api/handler";
import { enqueue } from "@/server/queue/producer";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";

export const POST = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const exportId = newId();
  await enqueue({
    type: "export_build",
    exportId,
    userId: ctx.user.id,
    workspaceId: ctx.workspace.id,
    scope: "workspace",
  });
  return json({ exportId, status: "queued" }, { status: 202 });
});
