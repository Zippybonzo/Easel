import { zFilterGroup } from "@/lib/zod";
import { z } from "zod";

export const MAX_TRIGGERS = 5;
export const MAX_ACTIONS = 10;
export const MAX_MESSAGE = 1900;
export const RUNS_PER_HOUR = 1000;
export const SCHEDULE_ROW_LIMIT = 200;
export const NOTIFY_LIMIT = 50;

export const RELATIVE_UNITS = ["minute", "hour", "day", "week", "month"] as const;
export type RelativeUnit = (typeof RELATIVE_UNITS)[number];

export type ValueSpec =
  | { kind: "value"; value?: unknown }
  | { kind: "me" }
  | { kind: "author" }
  | { kind: "now" }
  | { kind: "relative"; amount: number; unit: RelativeUnit }
  | { kind: "clear" };

export type Trigger =
  | { type: "page_added" }
  | {
      type: "property_edited";
      propertyId: string;
      to?: { operator: string; value?: unknown } | null;
    }
  | {
      type: "schedule";
      frequency: "daily" | "weekly";
      hour: number;
      weekday?: number;
      timezone: string;
    };

export type Action =
  | { type: "set_properties"; values: Record<string, ValueSpec> }
  | { type: "add_page"; databaseId: string; title?: string; values: Record<string, ValueSpec> }
  | {
      type: "notify";
      propertyIds: string[];
      userIds: string[];
      author?: boolean;
      message?: string;
    }
  | {
      type: "discord";
      target: "workspace" | "custom";
      url?: string;
      keepUrl?: boolean;
      message: string;
    }
  | { type: "run_operation"; operationId: string };

export type AutomationSpec = { triggers: Trigger[]; filter: any | null };

export type AutomationEvent = "page_added" | "property_edited" | "schedule";

const zValueSpec = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("value"), value: z.unknown() }),
  z.object({ kind: z.literal("me") }),
  z.object({ kind: z.literal("author") }),
  z.object({ kind: z.literal("now") }),
  z.object({
    kind: z.literal("relative"),
    amount: z.number().int().min(-3650).max(3650),
    unit: z.enum(RELATIVE_UNITS),
  }),
  z.object({ kind: z.literal("clear") }),
]);

const zValues = z.record(z.string().max(64), zValueSpec);

const zTrigger = z.discriminatedUnion("type", [
  z.object({ type: z.literal("page_added") }),
  z.object({
    type: z.literal("property_edited"),
    propertyId: z.string().min(1).max(64),
    to: z
      .object({ operator: z.string().max(40), value: z.unknown().optional() })
      .nullable()
      .optional(),
  }),
  z.object({
    type: z.literal("schedule"),
    frequency: z.enum(["daily", "weekly"]),
    hour: z.number().int().min(0).max(23),
    weekday: z.number().int().min(0).max(6).optional(),
    timezone: z.string().min(1).max(64),
  }),
]);

const zAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set_properties"), values: zValues }),
  z.object({
    type: z.literal("add_page"),
    databaseId: z.string().min(1).max(64),
    title: z.string().max(500).optional(),
    values: zValues,
  }),
  z.object({
    type: z.literal("notify"),
    propertyIds: z.array(z.string().max(64)).max(10),
    userIds: z.array(z.string().max(64)).max(NOTIFY_LIMIT),
    author: z.boolean().optional(),
    message: z.string().max(500).optional(),
  }),
  z.object({
    type: z.literal("discord"),
    target: z.enum(["workspace", "custom"]),
    url: z.string().max(300).optional(),
    keepUrl: z.boolean().optional(),
    message: z.string().min(1).max(MAX_MESSAGE),
  }),
  z.object({ type: z.literal("run_operation"), operationId: z.string().min(1).max(64) }),
]);

export const zAutomationInput = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().optional(),
  triggers: z.array(zTrigger).min(1).max(MAX_TRIGGERS),
  filter: zFilterGroup.nullable().optional(),
  actions: z.array(zAction).min(1).max(MAX_ACTIONS),
});

export type AutomationInput = z.infer<typeof zAutomationInput>;

export type AutomationDTO = {
  id: string;
  databaseId: string;
  name: string;
  enabled: boolean;
  triggers: Trigger[];
  filter: any | null;
  actions: (Action | (Extract<Action, { type: "discord" }> & { urlHint?: string }))[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  runCount: number;
  lastError: string | null;
};
