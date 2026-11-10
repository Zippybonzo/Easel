import { json, route } from "@/server/api/handler";
import { createAndEmit, updateAndEmit } from "@/server/bases/mutations";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { z } from "zod";

const zCells = z.record(z.string().max(40), z.any());

/** Create records: `{ records: [{ cells }] }`, at most 500 per request. */
export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      records: z
        .array(z.object({ cells: zCells.default({}) }))
        .min(1)
        .max(500),
    }),
  );
  const records = await createAndEmit(
    open,
    tableId,
    input.records.map((r) => r.cells),
  );
  return json({ records }, { status: 201 });
});

/** Update records: `{ records: [{ id, cells }] }`, at most 500 per request. */
export const PATCH = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      records: z
        .array(z.object({ id: z.number().int().positive(), cells: zCells }))
        .min(1)
        .max(500),
    }),
  );
  const records = await updateAndEmit(open, tableId, input.records);
  return json({ records });
});
