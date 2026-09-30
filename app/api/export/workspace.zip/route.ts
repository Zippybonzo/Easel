import { rateLimited } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { json, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import { enqueue } from "@/server/queue/producer";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { getQuotas } from "@/server/tenancy/workspaces";

export const POST = route(async () => {
  const ctx = await requireWorkspaceAdmin();
  const quotas = await getQuotas(ctx.workspace.id);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const used = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM files WHERE workspace_id = ? AND kind = 'export' AND created_at >= ?",
    [ctx.workspace.id, today.toISOString()],
  );
  if ((used?.n ?? 0) >= quotas.exportsPerDay)
    throw rateLimited("This workspace has reached its daily export limit");
  const burst = await rateLimit(`export:${ctx.workspace.id}`, 3, 3600);
  if (!burst.ok) throw rateLimited("An export was requested a moment ago — please wait");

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
