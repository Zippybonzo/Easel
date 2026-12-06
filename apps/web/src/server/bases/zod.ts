import { FIELD_TYPES, type FilterGroup } from "@/bases/types";
import { z } from "zod";

export const zUlid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "invalid id");

export const zFilter: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    op: z.enum(["and", "or"]).default("and"),
    conditions: z
      .array(
        z.union([
          z.object({
            fieldId: z.string().max(40),
            operator: z.string().max(40),
            value: z.any().optional(),
          }),
          zFilter,
        ]),
      )
      .max(50),
  }),
) as z.ZodType<FilterGroup>;

export const zSorts = z
  .array(z.object({ fieldId: zUlid, dir: z.enum(["asc", "desc"]).default("asc") }))
  .max(10);

export const zGroupBy = z
  .object({ fieldId: zUlid, dir: z.enum(["asc", "desc"]).default("asc") })
  .nullable();

export const zFieldType = z.enum(FIELD_TYPES);

export const zFieldConfig = z.record(z.any()).default({});

export const zViewConfig = z
  .object({
    filter: zFilter.nullable().optional(),
    sorts: zSorts.optional(),
    groupBy: zGroupBy.optional(),
    hidden: z.array(zUlid).max(200).optional(),
    order: z.array(zUlid).max(200).optional(),
    widths: z.record(z.number().min(60).max(1200)).optional(),
    rowHeight: z.enum(["short", "medium", "tall", "extra"]).optional(),
    colorRules: z
      .array(z.object({ id: z.string().max(40), color: z.string().max(20), filter: zFilter }))
      .max(20)
      .optional(),
    colorBySelect: zUlid.nullable().optional(),
    aggregates: z.record(z.string().max(20)).optional(),
    frozen: z.number().int().min(0).max(5).optional(),
    locked: z.boolean().optional(),
    personalFor: z.string().max(40).nullable().optional(),
    stackFieldId: zUlid.nullable().optional(),
    dateFieldId: zUlid.nullable().optional(),
    coverFieldId: zUlid.nullable().optional(),
  })
  .strict();

/** Records picked in a grid: explicit ids, or everything matching a view except some. */
export const zSelection = z.object({
  ids: z.array(z.number().int().positive()).max(10_000).optional(),
  all: z
    .object({
      filter: zFilter.nullable().optional(),
      search: z.string().max(200).optional(),
      exceptIds: z.array(z.number().int().positive()).max(10_000).optional(),
    })
    .optional(),
});

export const zRecordId = z.coerce.number().int().positive();

/** parseBody, typed with the schema's output so `.default()`s are applied in the type too. */
export async function readBody<S extends z.ZodTypeAny>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  const { parseBody } = await import("@/server/api/handler");
  return (await parseBody(request, schema)) as z.output<S>;
}
