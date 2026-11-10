import type { InterfaceLayout } from "@/bases/interfaces";
import { z } from "zod";

const zNullableId = z.string().max(40).nullable().optional();

export const zLayout: z.ZodType<InterfaceLayout> = z.object({
  elements: z
    .array(
      z.object({
        id: z.string().max(40),
        type: z.enum([
          "heading",
          "text",
          "divider",
          "number",
          "chart",
          "list",
          "kanban",
          "detail",
          "filter",
          "button",
        ]),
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
            sourceElementId: zNullableId,
            filterFieldId: zNullableId,
            action: z.enum(["automation", "form"]).optional(),
            automationId: zNullableId,
            formId: zNullableId,
            label: z.string().max(60).optional(),
            color: z.string().max(20).optional(),
          })
          .default({}),
      }),
    )
    .max(60),
}) as z.ZodType<InterfaceLayout>;
