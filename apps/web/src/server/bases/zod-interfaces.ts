import { ELEMENT_TYPES, type InterfaceLayout } from "@/bases/interfaces";
import { z } from "zod";

const zNullableId = z.string().max(40).nullable().optional();

export const zLayout: z.ZodType<InterfaceLayout> = z.object({
  recordTableId: zNullableId,
  hidden: z.boolean().optional(),
  elements: z
    .array(
      z.object({
        id: z.string().max(40),
        type: z.enum(ELEMENT_TYPES as [string, ...string[]]),
        x: z.number(),
        y: z.number(),
        w: z.number(),
        h: z.number(),
        config: z
          .object({
            title: z.string().max(200).optional(),
            text: z.string().max(5000).optional(),
            tableId: zNullableId,
            viewId: zNullableId,
            fn: z.enum(["count", "sum", "avg", "min", "max"]).optional(),
            valueFieldId: zNullableId,
            groupFieldId: zNullableId,
            chart: z.enum(["bar", "line", "area", "pie", "donut"]).optional(),
            bucket: z.enum(["day", "week", "month", "quarter", "year"]).nullable().optional(),
            cumulative: z.boolean().optional(),
            format: z.enum(["plain", "currency", "percent"]).optional(),
            fieldIds: z.array(z.string().max(40)).max(30).optional(),
            stackFieldId: zNullableId,
            searchable: z.boolean().optional(),
            sortable: z.boolean().optional(),
            pageSize: z.number().int().min(5).max(100).optional(),
            sorts: z
              .array(z.object({ fieldId: z.string().max(40), dir: z.enum(["asc", "desc"]) }))
              .max(3)
              .optional(),
            open: z.enum(["none", "select", "panel", "page"]).optional(),
            targetPageId: zNullableId,
            sourceElementId: zNullableId,
            editableFieldIds: z.array(z.string().max(40)).max(60).optional(),
            filterFieldId: zNullableId,
            action: z.enum(["automation", "form", "update", "delete", "page", "url"]).optional(),
            automationId: zNullableId,
            formId: zNullableId,
            hideTitle: z.boolean().optional(),
            values: z.record(z.string().max(40), z.any()).optional(),
            confirm: z.string().max(300).optional(),
            done: z.string().max(300).optional(),
            url: z.string().max(2048).optional(),
            label: z.string().max(60).optional(),
            color: z.string().max(20).optional(),
          })
          .default({}),
      }),
    )
    .max(60),
}) as z.ZodType<InterfaceLayout>;
