import { json, route } from "@/server/api/handler";
import { groupAggregate } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireTable, requireView } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFilter, zUlid } from "@/server/bases/zod";
import { z } from "zod";

/** Grouped aggregates for interface charts and number elements, computed in SQL. */
export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  const input = await readBody(
    request,
    z.object({
      tableId: zUlid,
      viewId: zUlid.nullable().optional(),
      extraFilter: zFilter.nullable().optional(),
      groupFieldId: zUlid.nullable().optional(),
      fn: z.enum(["count", "sum", "avg", "min", "max"]).default("count"),
      valueFieldId: zUlid.nullable().optional(),
      limit: z.number().int().min(1).max(200).default(50),
      bucket: z.enum(["day", "week", "month", "quarter", "year"]).nullable().optional(),
      cumulative: z.boolean().optional(),
    }),
  );
  requireTable(open, input.tableId);
  const view = input.viewId ? requireView(open, input.viewId) : null;
  const points = await groupAggregate(open, {
    tableId: input.tableId,
    filter: view?.tableId === input.tableId ? (view.config.filter ?? null) : null,
    extraFilter: input.extraFilter ?? null,
    groupFieldId: input.groupFieldId ?? null,
    fn: input.fn,
    valueFieldId: input.valueFieldId ?? null,
    limit: input.limit,
    bucket: input.bucket ?? null,
    cumulative: input.cumulative,
  });
  return json({ points });
});
