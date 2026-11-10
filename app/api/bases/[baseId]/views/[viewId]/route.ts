import { conflict } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { requireBase } from "@/server/bases/registry";
import { deleteView, requireView, updateView } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zViewConfig } from "@/server/bases/zod";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { baseId, viewId } = await params;
  const open = await requireBase(baseId, "edit");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      config: zViewConfig.partial().optional(),
      position: z.number().finite().optional(),
    }),
  );
  const current = requireView(open, viewId);
  // A locked view only accepts the change that unlocks it (renaming it is not a layout change).
  if (current.config.locked && input.config && input.config.locked !== false)
    throw conflict("This view is locked. Unlock it to change it.");
  // A view can only be made personal to the person asking.
  if (input.config?.personalFor) {
    const shared = open.schema.views.filter(
      (v) => v.tableId === current.tableId && !v.config.personalFor && v.id !== viewId,
    );
    if (!shared.length) throw conflict("A table needs at least one view everyone can see.");
    input.config.personalFor = open.userId;
  }
  const view = await updateView(open, viewId, input as never);
  return json({ view });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, viewId } = await params;
  const open = await requireBase(baseId, "edit");
  await deleteView(open, viewId);
  return json({ schema: open.schema });
});
