import { listAudit } from "@/server/admin/audit";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireFeature } from "@/server/plans";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  await requireFeature(ctx.workspace, "audit_log");
  const { cursor } = parseQuery(request, z.object({ cursor: z.string().optional() }));
  const { rows, nextCursor } = await listAudit({
    workspaceId: ctx.workspace.id,
    visibleOnly: true,
    cursor,
  });
  return json({
    entries: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      action: r.action,
      actorName: r.actor_name,
      targetType: r.target_type,
      targetId: r.target_id,
      reason: r.reason,
    })),
    nextCursor,
  });
});
