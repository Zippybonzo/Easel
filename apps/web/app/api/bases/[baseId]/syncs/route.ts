import { json, route } from "@/server/api/handler";
import { listSyncs, saveSync } from "@/server/bases/connectors/sync";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { zUlid } from "@/server/bases/zod";
import { z } from "zod";

export const GET = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  const tableId = new URL(request.url).searchParams.get("tableId") ?? undefined;
  return json({ syncs: await listSyncs(open, tableId) });
});

export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      tableId: zUlid,
      kind: z.enum(["gsheet", "csv_url", "json_url"]),
      url: z.string().min(8).max(2000),
      mapping: z.record(z.string().max(200), zUlid),
      keyFieldId: zUlid.nullable().default(null),
      everyHours: z
        .number()
        .int()
        .min(1)
        .max(24 * 7)
        .nullable()
        .default(null),
    }),
  );
  const sync = await saveSync(open, {
    tableId: input.tableId,
    kind: input.kind,
    config: { url: input.url, mapping: input.mapping },
    keyFieldId: input.keyFieldId,
    everyHours: input.everyHours,
  });
  return json({ sync }, { status: 201 });
});
