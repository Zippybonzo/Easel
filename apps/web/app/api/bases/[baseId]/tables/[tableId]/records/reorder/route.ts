import { json, route } from "@/server/api/handler";
import { publishBaseDelta } from "@/server/bases/publish";
import { reorderRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { z } from "zod";

/** Drags records to a new place in the table's own order. */
export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      ids: z.array(z.number().int().positive()).min(1).max(500),
      beforeId: z.number().int().positive().nullable(),
    }),
  );
  await reorderRecords(open, tableId, input.ids, input.beforeId);
  publishBaseDelta(open.base.id, open.userId, { scope: tableId, kind: "reorder" });
  return json({ ok: true });
});
