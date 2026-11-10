import { json, route } from "@/server/api/handler";
import { queryRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireTable, requireView } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFilter, zGroupBy, zSorts, zUlid } from "@/server/bases/zod";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "read");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      viewId: zUlid.optional(),
      filter: zFilter.nullable().optional(),
      extraFilter: zFilter.nullable().optional(),
      sorts: zSorts.optional(),
      groupBy: zGroupBy.optional(),
      search: z.string().max(200).optional(),
      offset: z.number().int().min(0).max(10_000_000).default(0),
      limit: z.number().int().min(0).max(500).default(100),
      after: z.number().int().min(0).nullable().optional(),
      ids: z.array(z.number().int().positive()).max(500).optional(),
      fieldIds: z.array(zUlid).max(200).optional(),
      idsOnly: z.boolean().optional(),
      withTotal: z.boolean().optional(),
      withGroups: z.boolean().optional(),
      groupAggregates: z.record(z.string().max(20)).optional(),
    }),
  );
  const view = input.viewId ? requireView(open, input.viewId) : null;
  const config = view?.config ?? {};
  const result = await queryRecords(open, {
    tableId,
    filter: input.filter !== undefined ? input.filter : (config.filter ?? null),
    extraFilter: input.extraFilter ?? null,
    sorts: input.sorts ?? config.sorts ?? [],
    groupBy: input.groupBy !== undefined ? input.groupBy : (config.groupBy ?? null),
    search: input.search,
    offset: input.offset,
    limit: input.idsOnly ? Math.min(input.limit * 20, 10_000) : input.limit,
    after: input.after,
    ids: input.ids,
    fieldIds: input.fieldIds,
    idsOnly: input.idsOnly,
    withTotal: input.withTotal,
    withGroups: input.withGroups,
    groupAggregates: (input.groupAggregates ?? config.aggregates) as never,
  });
  return json(result);
});
