import { zFilterGroup, zGroup, zSort } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { loadView } from "@/server/db/queries/database";
import { requireRowsOf } from "@/server/db/queries/rows";
import { deleteView, updateView } from "@/server/db/queries/views";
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
});

export const GET = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const view = await loadView(viewId);
  await requirePermission(user, view.databaseId, "view");
  return json({ view });
});

export const PATCH = route(async (request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadView(viewId);
  await requirePermission(user, existing.databaseId, "edit");
  const patch = await parseBody(request, body);
  const templateId = (patch.options as any)?.repeat?.templateId;
  if (templateId) await requireRowsOf(existing.databaseId, [String(templateId)]);
  return json({ view: await updateView(viewId, patch as any, user.id) });
});

export const DELETE = route(async (_request, { params }) => {
  const { viewId } = await params;
  const { user } = await requireAuthContext();
  const existing = await loadView(viewId);
  await requirePermission(user, existing.databaseId, "edit");
  await deleteView(viewId, user.id);
  return json({ ok: true });
});
