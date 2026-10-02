import { dashboardOf, parseDashboard, sourceIdsOf } from "@/database/views/dashboard/config";
import { zFilterGroup, zGroup, zSort } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { requireSourceOf } from "@/server/db/queries/data-sources";
import { loadView, viewHostOf } from "@/server/db/queries/database";
import { requireRowsOf } from "@/server/db/queries/rows";
import { deleteView, retargetView, updateView } from "@/server/db/queries/views";
import { requirePermission } from "@/server/permissions";
import { z } from "zod";

const body = z.object({
  name: z.string().max(120).optional(),
  layout: z
    .enum([
      "table",
      "board",
      "gallery",
      "list",
      "calendar",
      "timeline",
      "chart",
      "map",
      "feed",
      "form",
      "dashboard",
    ])
    .optional(),
  icon: z.string().nullable().optional(),
  filter: zFilterGroup.nullable().optional(),
  sorts: z.array(zSort).optional(),
  group: zGroup.nullable().optional(),
  subGroup: zGroup.nullable().optional(),
  visibleProperties: z.array(z.string()).nullable().optional(),
  options: z.record(z.any()).optional(),
  isDefault: z.boolean().optional(),
  locked: z.boolean().optional(),
  sortIndex: z.number().optional(),
  sourceId: z.string().min(1).optional(),
});

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const view = await loadView(viewId);
  await requirePermission(user, viewHostOf(view), "view");
  return json({ view });
});

export const PATCH = route(async (request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadView(viewId);
  const host = viewHostOf(existing);
  await requirePermission(user, host, "edit");
  const { sourceId, ...patch } = await parseBody(request, body);
  if (sourceId && sourceId !== existing.databaseId) {
    await requireSourceOf(host, sourceId);
    await requirePermission(user, sourceId, "view");
    await retargetView(viewId, sourceId, user.id);
  }
  const target = sourceId ?? existing.databaseId;
  const templateId = (patch.options as any)?.repeat?.templateId;
  if (templateId) await requireRowsOf(target, [String(templateId)]);
  if (patch.options && "dashboard" in patch.options) {
    const dashboard = parseDashboard(patch.options.dashboard);
    const known = new Set(sourceIdsOf(dashboardOf(existing.options)));
    for (const id of sourceIdsOf(dashboard)) if (!known.has(id)) await requireSourceOf(host, id);
    patch.options = { ...patch.options, dashboard };
  }
  return json({ view: await updateView(viewId, patch as any, user.id) });
});

export const DELETE = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadView(viewId);
  await requirePermission(user, viewHostOf(existing), "edit");
  await deleteView(viewId, user.id);
  return json({ ok: true });
});
