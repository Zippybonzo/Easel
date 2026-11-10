import { json, route } from "@/server/api/handler";
import { requireBase } from "@/server/bases/registry";
import { deleteView, updateView } from "@/server/bases/structure";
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
  const view = await updateView(open, viewId, input as never);
  return json({ view });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, viewId } = await params;
  const open = await requireBase(baseId, "edit");
  await deleteView(open, viewId);
  return json({ schema: open.schema });
});
