import { json, route } from "@/server/api/handler";
import { requireBase } from "@/server/bases/registry";
import { deleteTable, updateTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zUlid } from "@/server/bases/zod";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      position: z.number().finite().optional(),
      primaryFieldId: zUlid.optional(),
      icon: z.string().max(64).nullable().optional(),
    }),
  );
  await updateTable(open, tableId, input);
  return json({ schema: open.schema });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteTable(open, tableId);
  return json({ schema: open.schema });
});
