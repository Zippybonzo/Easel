import { KEEP_OPTIONS, MATCH_MODES } from "@/bases/query";
import { z } from "zod";
import { zFilter, zSorts, zUlid } from "./zod";

const zMatch = z.object({
  tableId: zUlid,
  filter: zFilter.nullish(),
  on: z
    .array(
      z.object({ left: zUlid, right: zUlid, mode: z.enum(MATCH_MODES).default("ignore_case") }),
    )
    .min(1)
    .max(3),
});

export const zQuerySpec = z.object({
  tableId: zUlid,
  filter: zFilter.nullish(),
  match: zMatch.nullish(),
  keep: z.enum(KEEP_OPTIONS).default("all"),
  sorts: zSorts.optional(),
});

const zAssignmentValue = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("match"), fieldId: zUlid }),
  z.object({ kind: z.literal("field"), fieldId: zUlid }),
  z.object({ kind: z.literal("constant"), text: z.string().max(10_000) }),
  z.object({ kind: z.literal("link") }),
  z.object({ kind: z.literal("clear") }),
]);

export const zFillSpec = zQuerySpec.extend({
  assignments: z
    .array(
      z.object({
        fieldId: zUlid,
        write: z.enum(["overwrite", "fill_empty"]).default("overwrite"),
        value: zAssignmentValue,
      }),
    )
    .min(1)
    .max(20),
  multiple: z.enum(["first", "skip"]).default("first"),
});

export const zFillUndo = z.object({
  tableId: zUlid,
  rows: z
    .array(z.object({ id: z.number().int().positive(), cells: z.record(z.any()) }))
    .min(1)
    .max(500),
});
