import { json, route } from "@/server/api/handler";
import { IMPORT_CHUNK_ROWS, ingestRows } from "@/server/bases/connectors/ingest";
import { payloadTooLarge } from "@/server/bases/limits";
import { requireBase, touchBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zUlid } from "@/server/bases/zod";
import { z } from "zod";

const MAX_BODY = 4 * 1024 * 1024;

/**
 * One chunk of an import. The browser parses the file and posts it here a few thousand rows
 * at a time, so no single request ever holds a whole 100k-row file.
 */
export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw payloadTooLarge();
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      columns: z.array(zUlid.nullable()).min(1).max(100),
      rows: z.array(z.array(z.string().max(100_000))).max(IMPORT_CHUNK_ROWS),
      keyFieldId: zUlid.nullable().optional(),
      final: z.boolean().optional(),
    }),
  );
  const result = await ingestRows(open, tableId, input.columns, input.rows, {
    keyFieldId: input.keyFieldId,
    final: input.final,
  });
  await touchBase(open.base);
  return json(result);
});
