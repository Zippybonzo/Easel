import { json, route } from "@/server/api/handler";
import { deleteSync, getSync, runSync, saveSync } from "@/server/bases/connectors/sync";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { zUlid } from "@/server/bases/zod";
import { z } from "zod";

/** "Sync now": pulls the source and upserts by the key field. */
export const POST = route(async (_request, { params }) => {
  const { baseId, syncId } = await params;
  const open = await requireBase(baseId, "edit");
  const result = await runSync(open, syncId);
  return json({ result, sync: await getSync(open, syncId) });
});

export const PATCH = route(async (request, { params }) => {
  const { baseId, syncId } = await params;
  const open = await requireBase(baseId, "manage");
  const current = await getSync(open, syncId);
  const input = await readBody(
    request,
    z.object({
      mapping: z.record(z.string().max(200), zUlid).optional(),
      keyFieldId: zUlid.nullable().optional(),
      everyHours: z
        .number()
        .int()
        .min(1)
        .max(24 * 7)
        .nullable()
        .optional(),
      url: z.string().min(8).max(2000).optional(),
    }),
  );
  const sync = await saveSync(open, {
    id: syncId,
    tableId: current.tableId,
    kind: current.kind,
    config: {
      url: input.url ?? current.config.url,
      mapping: input.mapping ?? current.config.mapping,
    },
    keyFieldId: input.keyFieldId !== undefined ? input.keyFieldId : current.keyFieldId,
    everyHours: input.everyHours !== undefined ? input.everyHours : current.everyHours,
  });
  return json({ sync });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, syncId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteSync(open, syncId);
  return new Response(null, { status: 204 });
});
