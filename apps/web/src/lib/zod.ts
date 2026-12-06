import { z } from "zod";

export const zId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "invalid id");
export const zCursor = z.string().optional();
export const zLimit = z.coerce.number().int().min(1).max(200).default(50);

export const zPageIcon = z.discriminatedUnion("type", [
  z.object({ type: z.literal("emoji"), emoji: z.string().min(1).max(16) }),
  z.object({
    type: z.literal("lucide"),
    name: z.string().min(1).max(64),
    color: z.string().optional(),
  }),
  z.object({ type: z.literal("file"), fileId: zId }),
]);

export const zPageCover = z.discriminatedUnion("type", [
  z.object({ type: z.literal("gradient"), id: z.string(), position: z.number().optional() }),
  z.object({ type: z.literal("file"), fileId: zId, position: z.number().optional() }),
  z.object({
    type: z.literal("external"),
    url: z.string().url(),
    position: z.number().optional(),
    credit: z
      .object({
        source: z.literal("unsplash"),
        name: z.string().trim().min(1).max(120),
        url: z
          .string()
          .max(500)
          .refine(
            (value) => value.startsWith("https://unsplash.com/"),
            "Expected an Unsplash link",
          ),
      })
      .optional(),
  }),
]);

export const zFilterCondition = z.object({
  property: z.string(),
  operator: z.string(),
  value: z.any().optional(),
});

export const zFilterGroup: z.ZodType<any> = z.lazy(() =>
  z.object({
    op: z.enum(["and", "or"]).default("and"),
    conditions: z.array(z.union([zFilterCondition, zFilterGroup])).max(50),
  }),
);

export const zSort = z.object({
  property: z.string(),
  direction: z.enum(["asc", "desc"]).default("asc"),
});

export const zGroup = z.object({
  propertyId: z.string(),
  bucket: z.string().optional(),
  rangeSize: z.number().positive().optional(),
  collapsed: z.array(z.string()).optional(),
  hideEmpty: z.boolean().optional(),
  order: z.array(z.string()).optional(),
  hidden: z.array(z.string()).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
});

export const zQueryBody = z.object({
  viewId: zId.optional(),
  filter: zFilterGroup.optional(),
  sorts: z.array(zSort).optional(),
  groupBy: zGroup.optional(),
  subGroupBy: zGroup.optional(),
  search: z.string().max(200).optional(),
  cursor: z.string().optional(),
  groupKey: z.string().optional(),
  timezone: z.string().max(64).optional(),
  dateWindow: z
    .object({
      propertyId: z.string(),
      endPropertyId: z.string().nullable().optional(),
      from: z.string(),
      to: z.string(),
    })
    .optional(),
  limit: z.number().int().min(1).max(10000).default(50),
  includeAggregations: z.boolean().default(true),
  includeTemplates: z.boolean().default(false),
});

export type QueryBody = z.infer<typeof zQueryBody>;
