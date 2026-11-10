import { json, route } from "@/server/api/handler";
import { requireBase } from "@/server/bases/registry";
import { deleteField, updateField } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFieldType } from "@/server/bases/zod";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { baseId, fieldId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      type: zFieldType.optional(),
      config: z.record(z.any()).optional(),
      position: z.number().finite().optional(),
    }),
  );
  const field = await updateField(open, fieldId, input);
  return json({ field, schema: open.schema });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, fieldId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteField(open, fieldId);
  return json({ schema: open.schema });
});
