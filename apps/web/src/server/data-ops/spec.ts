import type { FilterGroup } from "@/database/types";
import { zFilterGroup } from "@/lib/zod";
import { z } from "zod";

export const MAX_OPERATION_ROWS = 10000;
export const MAX_ASSIGNMENTS = 10;
export const MAX_CONDITIONS = 3;
export const MAX_FORMULA = 2000;

export const MATCH_MODES = [
  "equals",
  "ignore_case",
  "trimmed",
  "contains",
  "number",
  "date",
] as const;
export type MatchMode = (typeof MATCH_MODES)[number];

export const MULTIPLE_MODES = ["first", "skip", "combine"] as const;
export type MultipleMode = (typeof MULTIPLE_MODES)[number];

export const COMBINE_MODES = ["first", "all", "concat", "sum", "count", "min", "max"] as const;
export type CombineMode = (typeof COMBINE_MODES)[number];

export const WRITE_MODES = ["overwrite", "fill_empty", "append"] as const;
export type WriteMode = (typeof WRITE_MODES)[number];

export type KeyRef =
  | { kind: "property"; propertyId: string }
  | { kind: "formula"; expression: string };

export type JoinCondition = { target: KeyRef; source: KeyRef; mode: MatchMode };

export type Join =
  | { kind: "match"; conditions: JoinCondition[] }
  | { kind: "relation"; propertyId: string };

export type ValueRef =
  | { kind: "source"; propertyId: string }
  | { kind: "target"; propertyId: string }
  | { kind: "constant"; value: unknown }
  | { kind: "formula"; expression: string }
  | { kind: "link" }
  | { kind: "replace"; find: string; replace: string; matchCase?: boolean }
  | { kind: "clear" };

export type Assignment = {
  propertyId: string;
  value: ValueRef;
  write: WriteMode;
  combine?: CombineMode;
};

export type SourceSpec = {
  databaseId: string;
  filter: FilterGroup | null;
  join: Join;
  multiple: MultipleMode;
  createMissing?: boolean;
};

export type OperationSpec = {
  databaseId: string;
  filter: FilterGroup | null;
  source: SourceSpec | null;
  assignments: Assignment[];
};

const zId = z.string().min(1).max(64);
const zExpression = z.string().max(MAX_FORMULA);

const zKeyRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("property"), propertyId: zId }),
  z.object({ kind: z.literal("formula"), expression: zExpression.min(1) }),
]);

const zJoin = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("match"),
    conditions: z
      .array(z.object({ target: zKeyRef, source: zKeyRef, mode: z.enum(MATCH_MODES) }))
      .min(1)
      .max(MAX_CONDITIONS),
  }),
  z.object({ kind: z.literal("relation"), propertyId: zId }),
]);

const zValueRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("source"), propertyId: zId }),
  z.object({ kind: z.literal("target"), propertyId: zId }),
  z.object({ kind: z.literal("constant"), value: z.unknown() }),
  z.object({ kind: z.literal("formula"), expression: zExpression.min(1) }),
  z.object({ kind: z.literal("link") }),
  z.object({
    kind: z.literal("replace"),
    find: z.string().min(1).max(500),
    replace: z.string().max(500),
    matchCase: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("clear") }),
]);

export const zOperationSpec = z
  .object({
    databaseId: zId,
    filter: zFilterGroup.nullable().default(null),
    source: z
      .object({
        databaseId: zId,
        filter: zFilterGroup.nullable().default(null),
        join: zJoin,
        multiple: z.enum(MULTIPLE_MODES).default("first"),
        createMissing: z.boolean().optional(),
      })
      .nullable()
      .default(null),
    assignments: z
      .array(
        z.object({
          propertyId: zId,
          value: zValueRef,
          write: z.enum(WRITE_MODES).default("overwrite"),
          combine: z.enum(COMBINE_MODES).optional(),
        }),
      )
      .min(1, "Choose at least one property to set")
      .max(MAX_ASSIGNMENTS),
  })
  .superRefine((spec, ctx) => {
    const seen = new Set<string>();
    spec.assignments.forEach((a, i) => {
      if (seen.has(a.propertyId))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["assignments", i],
          message: "Each property can only be set once",
        });
      seen.add(a.propertyId);
      if ((a.value.kind === "source" || a.value.kind === "link") && !spec.source)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["assignments", i],
          message: "Choose a database to match against first",
        });
    });
    if (spec.source?.createMissing && spec.source.join.kind !== "match")
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["source", "createMissing"],
        message: "Missing rows can only be created when matching on a property",
      });
  }) as unknown as z.ZodType<OperationSpec>;

export const zOperationName = z.string().trim().min(1).max(80);

export type PreviewCell = { propertyId: string; before: string; after: string };

export type PreviewStatus = "change" | "same" | "unmatched" | "ambiguous" | "create";

export type PreviewRow = {
  pageId: string;
  title: string;
  status: PreviewStatus;
  matches: { id: string; title: string }[];
  cells: PreviewCell[];
};

export type PreviewTotals = {
  rows: number;
  matched: number;
  unmatched: number;
  ambiguous: number;
  changed: number;
  cells: number;
  creates: number;
  same: number;
  skipped: number;
  linkingNew: number;
};

export type PreviewResult = {
  totals: PreviewTotals;
  sample: PreviewRow[];
  warnings: string[];
};

export type RunStatus = "running" | "done" | "failed" | "reverted";

export type RunDTO = {
  id: string;
  databaseId: string;
  operationId: string | null;
  status: RunStatus;
  total: number;
  processed: number;
  rowsChanged: number;
  cellsChanged: number;
  created: number;
  error: string | null;
  createdBy: string;
  createdAt: string;
  finishedAt: string | null;
  summary: string;
};

export type SavedOperationDTO = {
  id: string;
  databaseId: string;
  name: string;
  spec: OperationSpec;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  automationId: string | null;
};
