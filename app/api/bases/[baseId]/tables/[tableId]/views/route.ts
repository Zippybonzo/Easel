import { json, route } from "@/server/api/handler";
import { requireBase } from "@/server/bases/registry";
import { createView } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zViewConfig } from "@/server/bases/zod";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  // Views shape how people read data, so anyone who can edit records can make one.
  const open = await requireBase(baseId, "edit");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().max(120).default("Grid view"),
      type: z.enum(["grid", "kanban", "gallery", "calendar"]).default("grid"),
      config: zViewConfig.optional(),
    }),
  );
  const view = await createView(open, tableId, input as never);
  return json({ view, schema: open.schema }, { status: 201 });
});
