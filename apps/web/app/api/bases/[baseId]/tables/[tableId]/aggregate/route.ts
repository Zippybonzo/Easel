import type { AggregateFn } from "@/bases/types";
import { json, route } from "@/server/api/handler";
import { aggregateRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFilter } from "@/server/bases/zod";
import { z } from "zod";

const FNS = [
  "none",
  "count",
  "empty",
  "filled",
  "percent_empty",
  "percent_filled",
  "unique",
  "sum",
  "avg",
  "min",
  "max",
  "checked",
  "unchecked",
] as const;

export const POST = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "read");
  requireTable(open, tableId);
  const input = await readBody(
    request,
    z.object({
      filter: zFilter.nullable().optional(),
      extraFilter: zFilter.nullable().optional(),
      search: z.string().max(200).optional(),
      aggregates: z.record(z.enum(FNS)).default({}),
    }),
  );
  const result = await aggregateRecords(open, {
    tableId,
    filter: input.filter ?? null,
    extraFilter: input.extraFilter ?? null,
    search: input.search,
    aggregates: input.aggregates as Record<string, AggregateFn>,
  });
  return json(result);
});
