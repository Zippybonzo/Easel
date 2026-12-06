import { json, route } from "@/server/api/handler";
import { requireBase } from "@/server/bases/registry";
import { createField } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFieldConfig, zFieldType } from "@/server/bases/zod";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().max(120).default("Field"),
      type: zFieldType,
      config: zFieldConfig,
      description: z.string().max(1000).optional(),
    }),
  );
  const field = await createField(open, tableId, input);
  return json({ field, schema: open.schema }, { status: 201 });
});
