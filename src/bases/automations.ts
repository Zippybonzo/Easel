import { z } from "zod";
import type { FilterGroup } from "./types";

export const MAX_STEPS = 25;
export const MAX_DEPTH = 3;
export const MAX_REPEAT = 100;
export const RUNS_PER_HOUR = 500;
export const FAILURES_BEFORE_DISABLE = 5;
export const MAX_RETRIES = 3;
export const MAX_DELAY_SECONDS = 12 * 3600;

const zId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const zTemplate = z.string().max(10_000);

const zFilterGroup: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    op: z.enum(["and", "or"]),
    conditions: z
      .array(
        z.union([
          z.object({
            fieldId: z.string().max(40),
            operator: z.string().max(40),
            value: z.any().optional(),
          }),
          zFilterGroup,
        ]),
      )
      .max(30),
  }),
) as z.ZodType<FilterGroup>;

export const zSchedule = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("interval"),
    hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 30),
  }),
  z.object({
    kind: z.literal("daily"),
    hour: z.number().int().min(0).max(23),
    tz: z.string().max(64),
  }),
  z.object({
    kind: z.literal("weekly"),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    hour: z.number().int().min(0).max(23),
    tz: z.string().max(64),
  }),
  z.object({ kind: z.literal("cron"), expr: z.string().max(100), tz: z.string().max(64) }),
]);
export type Schedule = z.infer<typeof zSchedule>;

export const zTrigger = z.discriminatedUnion("type", [
  z.object({ type: z.literal("record_created"), tableId: zId }),
  z.object({
    type: z.literal("record_updated"),
    tableId: zId,
    fieldIds: z.array(zId).max(50).optional(),
  }),
  z.object({ type: z.literal("record_matches"), tableId: zId, filter: zFilterGroup }),
  z.object({ type: z.literal("record_enters_view"), tableId: zId, viewId: zId }),
  z.object({ type: z.literal("form_submitted"), formId: zId }),
  z.object({ type: z.literal("schedule"), schedule: zSchedule }),
  z.object({ type: z.literal("webhook") }),
  z.object({ type: z.literal("button"), tableId: zId }),
]);
export type Trigger = z.infer<typeof zTrigger>;
export type TriggerType = Trigger["type"];

export type ValueCondition = { left: string; operator: string; right?: string };
export type ConditionGroup = { op: "and" | "or"; conditions: (ValueCondition | ConditionGroup)[] };

const zCondition: z.ZodType<ConditionGroup> = z.lazy(() =>
  z.object({
    op: z.enum(["and", "or"]),
    conditions: z
      .array(
        z.union([
          z.object({ left: zTemplate, operator: z.string().max(40), right: zTemplate.optional() }),
          zCondition,
        ]),
      )
      .max(20),
  }),
) as z.ZodType<ConditionGroup>;

const zValues = z.record(zId, zTemplate);

type StepBase = { id: string; name?: string };
export type Step = StepBase &
  (
    | { type: "create_record"; tableId: string; values: Record<string, string> }
    | { type: "update_record"; tableId: string; recordId: string; values: Record<string, string> }
    | { type: "delete_record"; tableId: string; recordId: string }
    | {
        type: "find_records";
        tableId: string;
        filter: FilterGroup | null;
        viewId?: string | null;
        limit: number;
      }
    | { type: "discord"; target: "workspace" | "custom"; url?: string; message: string }
    | { type: "notify"; userIds: string[]; recipients?: string; message: string }
    | {
        type: "http";
        method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
        url: string;
        headers: { name: string; value: string }[];
        body?: string;
      }
    | {
        type: "branch";
        branches: { condition: ConditionGroup; steps: Step[] }[];
        otherwise: Step[];
      }
    | { type: "repeat"; items: string; steps: Step[] }
    | { type: "delay"; seconds: number }
    | { type: "set_vars"; vars: { name: string; expression: string }[] }
  );

const zStepId = z.string().regex(/^[a-z0-9_]{1,24}$/);

export const zStep: z.ZodType<Step> = z.lazy(
  () =>
    z.intersection(
      z.object({ id: zStepId, name: z.string().max(80).optional() }),
      z.discriminatedUnion("type", [
        z.object({ type: z.literal("create_record"), tableId: zId, values: zValues }),
        z.object({
          type: z.literal("update_record"),
          tableId: zId,
          recordId: zTemplate,
          values: zValues,
        }),
        z.object({ type: z.literal("delete_record"), tableId: zId, recordId: zTemplate }),
        z.object({
          type: z.literal("find_records"),
          tableId: zId,
          filter: zFilterGroup.nullable(),
          viewId: zId.nullable().optional(),
          limit: z.number().int().min(1).max(100),
        }),
        z.object({
          type: z.literal("discord"),
          target: z.enum(["workspace", "custom"]),
          url: z.string().max(300).optional(),
          message: zTemplate.max(1900),
        }),
        z.object({
          type: z.literal("notify"),
          userIds: z.array(z.string().max(64)).max(50),
          recipients: zTemplate.optional(),
          message: zTemplate.max(500),
        }),
        z.object({
          type: z.literal("http"),
          method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
          url: zTemplate.max(2000),
          headers: z
            .array(z.object({ name: z.string().max(100), value: zTemplate.max(2000) }))
            .max(20),
          body: zTemplate.optional(),
        }),
        z.object({
          type: z.literal("branch"),
          branches: z
            .array(z.object({ condition: zCondition, steps: z.array(zStep).max(MAX_STEPS) }))
            .min(1)
            .max(5),
          otherwise: z.array(zStep).max(MAX_STEPS),
        }),
        z.object({
          type: z.literal("repeat"),
          items: zTemplate.max(200),
          steps: z.array(zStep).max(MAX_STEPS),
        }),
        z.object({
          type: z.literal("delay"),
          seconds: z.number().int().min(1).max(MAX_DELAY_SECONDS),
        }),
        z.object({
          type: z.literal("set_vars"),
          vars: z
            .array(
              z.object({
                name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/),
                expression: zTemplate.max(2000),
              }),
            )
            .max(20),
        }),
      ]),
    ) as unknown as z.ZodType<Step>,
);

export const zAutomationInput = z.object({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean().optional(),
  trigger: zTrigger,
  steps: z.array(zStep).max(MAX_STEPS),
});
export type AutomationInput = z.infer<typeof zAutomationInput>;

export type AutomationDTO = {
  id: string;
  name: string;
  enabled: boolean;
  trigger: Trigger;
  steps: Step[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  runCount: number;
  failureStreak: number;
  lastError: string | null;
  webhookUrl?: string | null;
};

export type StepLog = {
  stepId: string;
  path: string;
  type: Step["type"];
  status: "ok" | "error" | "skipped";
  input?: unknown;
  output?: unknown;
  error?: string;
  ms: number;
};

export type RunDTO = {
  id: string;
  automationId: string;
  status: "running" | "ok" | "error" | "waiting";
  test: boolean;
  trigger: unknown;
  log: StepLog[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  depth: number;
  attempt: number;
};

/** Delays may only sit at the top level, where a run can be paused and resumed. */
export function nestedDelay(steps: Step[], nested = false): boolean {
  for (const s of steps) {
    if (s.type === "delay" && nested) return true;
    if (
      s.type === "branch" &&
      (s.branches.some((b) => nestedDelay(b.steps, true)) || nestedDelay(s.otherwise, true))
    )
      return true;
    if (s.type === "repeat" && nestedDelay(s.steps, true)) return true;
  }
  return false;
}

export function allStepIds(steps: Step[], out: string[] = []): string[] {
  for (const s of steps) {
    out.push(s.id);
    if (s.type === "branch") {
      for (const b of s.branches) allStepIds(b.steps, out);
      allStepIds(s.otherwise, out);
    }
    if (s.type === "repeat") allStepIds(s.steps, out);
  }
  return out;
}

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  record_created: "When a record is created",
  record_updated: "When a record is updated",
  record_matches: "When a record matches conditions",
  record_enters_view: "When a record enters a view",
  form_submitted: "When a form is submitted",
  schedule: "On a schedule",
  webhook: "When a webhook is received",
  button: "When a button is pressed",
};

export const STEP_LABELS: Record<Step["type"], string> = {
  create_record: "Create record",
  update_record: "Update record",
  delete_record: "Delete record",
  find_records: "Find records",
  discord: "Send Discord message",
  notify: "Send Easel notification",
  http: "HTTP request",
  branch: "If / otherwise",
  repeat: "Repeat for each",
  delay: "Wait",
  set_vars: "Set variables",
};
