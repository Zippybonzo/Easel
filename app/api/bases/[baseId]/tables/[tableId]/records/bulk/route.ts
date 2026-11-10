import { json, route } from "@/server/api/handler";
import { bulkDelete, bulkUpdate } from "@/server/bases/mutations";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zSelection } from "@/server/bases/zod";
import { z } from "zod";

/**
 * Edits or deletes a selection server-side in one statement: an id list, or "everything the
 * view shows except these", so selecting 100k rows never sends 100k requests.
 */
export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.discriminatedUnion("action", [
      z.object({ action: z.literal("update"), selection: zSelection, cells: z.record(z.any()) }),
      z.object({ action: z.literal("delete"), selection: zSelection }),
    ]),
  );
  if (input.action === "delete")
    return json({ count: await bulkDelete(open, tableId, input.selection) });
  return json({ count: await bulkUpdate(open, tableId, input.selection, input.cells) });
});
