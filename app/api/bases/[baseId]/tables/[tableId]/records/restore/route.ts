import { json, route } from "@/server/api/handler";
import { emitWrite } from "@/server/bases/events";
import { getRecords, restoreRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { z } from "zod";

/** Puts deleted records back with their ids, for undo. */
export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      records: z
        .array(
          z.object({
            id: z.number().int().positive(),
            createdAt: z.string().max(40).default(""),
            updatedAt: z.string().max(40).default(""),
            createdBy: z.string().max(64).nullable().default(null),
            updatedBy: z.string().max(64).nullable().default(null),
            cells: z.record(z.any()),
          }),
        )
        .max(1000),
    }),
  );
  await restoreRecords(open, tableId, input.records, { actorId: open.userId });
  await emitWrite(open, {
    tableId,
    kind: "created",
    ids: input.records.map((r) => r.id),
    quiet: true,
  });
  return json({
    records: await getRecords(
      open,
      tableId,
      input.records.map((r) => r.id),
    ),
  });
});
