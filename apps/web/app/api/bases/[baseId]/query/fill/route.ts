import { json, route } from "@/server/api/handler";
import { stepBaseFill, undoBaseFill } from "@/server/bases/query";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFillSpec, zFillUndo } from "@/server/bases/zod-query";
import { z } from "zod";

/**
 * One step of a fill: the next chunk of records after `cursor`, previewed (`dryRun`) or
 * written. The caller repeats until `done`, so a large table never holds a request open.
 * `undo` puts back what earlier steps returned.
 */
export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "edit");
  const input = await readBody(
    request,
    z.union([
      z.object({
        spec: zFillSpec,
        cursor: z.number().int().min(0).nullish(),
        dryRun: z.boolean().default(false),
      }),
      z.object({ undo: zFillUndo }),
    ]),
  );
  if ("undo" in input) {
    requireTable(open, input.undo.tableId);
    return json({ restored: await undoBaseFill(open, input.undo.tableId, input.undo.rows) });
  }
  return json(await stepBaseFill(open, input.spec, { cursor: input.cursor, dryRun: input.dryRun }));
});
