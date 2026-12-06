import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import { httpUrl } from "@/lib/urls";
import { isoDay, parseNaturalDate } from "./natural-date";

export type InsertBlocksAction = {
  type: "insert_blocks";
  markdown?: string;
  blocks?: unknown[];
};
export type AddPageAction = {
  type: "add_page";
  databaseId: string;
  databaseTitle?: string;
  inputs?: Record<string, string>;
  values?: Record<string, unknown>;
};
export type OpenPageAction = { type: "open_page"; pageId: string; title?: string };
export type OpenUrlAction = { type: "open_url"; url: string };
export type EditPropertyAction = {
  type: "edit_property";
  databaseId: string;
  filter?: unknown;
  values?: Record<string, unknown>;
};

export type ButtonAction =
  | InsertBlocksAction
  | AddPageAction
  | OpenPageAction
  | OpenUrlAction
  | EditPropertyAction;

export const BUTTON_ACTION_LABELS: Record<ButtonAction["type"], string> = {
  insert_blocks: "Insert blocks",
  add_page: "Add page to",
  open_page: "Open page",
  open_url: "Open URL",
  edit_property: "Edit pages in",
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const str = (v: unknown) => (typeof v === "string" ? v : "");

const stringRecord = (v: unknown): Record<string, string> => {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, value] of Object.entries(v))
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      out[k] = String(value);
  return out;
};

export function normaliseAction(raw: unknown): ButtonAction | null {
  if (!isRecord(raw)) return null;
  switch (raw.type) {
    case "insert_blocks":
      return {
        type: "insert_blocks",
        markdown: str(raw.markdown),
        ...(Array.isArray(raw.blocks) ? { blocks: raw.blocks } : {}),
      };
    case "add_page":
      return {
        type: "add_page",
        databaseId: str(raw.databaseId),
        ...(str(raw.databaseTitle) ? { databaseTitle: str(raw.databaseTitle) } : {}),
        inputs: stringRecord(raw.inputs),
        ...(isRecord(raw.values) ? { values: raw.values } : {}),
      };
    case "open_page":
      return {
        type: "open_page",
        pageId: str(raw.pageId),
        ...(str(raw.title) ? { title: str(raw.title) } : {}),
      };
    case "open_url":
      return { type: "open_url", url: str(raw.url) };
    case "edit_property":
      return {
        type: "edit_property",
        databaseId: str(raw.databaseId),
        filter: raw.filter ?? null,
        values: isRecord(raw.values) ? raw.values : {},
      };
    default:
      return null;
  }
}

export function parseButtonActions(raw: unknown): ButtonAction[] {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.map(normaliseAction).filter((a): a is ButtonAction => !!a);
}

export const serialiseButtonActions = (actions: ButtonAction[]): string =>
  JSON.stringify(actions.map(normaliseAction).filter(Boolean));

export function actionProblem(action: ButtonAction): string | null {
  switch (action.type) {
    case "insert_blocks":
      return action.markdown?.trim() || action.blocks?.length ? null : "Add content to insert";
    case "add_page":
    case "edit_property":
      return action.databaseId ? null : "Choose a database";
    case "open_page":
      return action.pageId ? null : "Choose a page";
    case "open_url":
      return safeOpenUrl(action.url) ? null : "Enter a valid http(s) link";
  }
}

export function safeOpenUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  return httpUrl(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
}

export function describeAction(action: ButtonAction): string {
  switch (action.type) {
    case "insert_blocks": {
      const first = (action.markdown ?? "").split("\n").find((l) => l.trim());
      return first ? `Insert “${first.trim().slice(0, 40)}”` : "Insert blocks";
    }
    case "add_page":
      return `Add page to ${action.databaseTitle || "database"}`;
    case "open_page":
      return `Open ${action.title || "page"}`;
    case "open_url":
      return `Open ${action.url || "URL"}`;
    case "edit_property":
      return "Edit pages";
  }
}

export function buttonSummary(label: string, actions: ButtonAction[]): string {
  const steps = actions.map(describeAction);
  return steps.length ? `${label} (${steps.join(", ")})` : label;
}

export const PRESET_TYPES = new Set([
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "checkbox",
  "url",
  "email",
  "phone",
]);

export type PresetProperty = {
  id: string;
  name: string;
  type: string;
  config?: Record<string, any>;
  options?: { id: string; name: string }[];
};

function optionId(input: string, options: PresetProperty["options"]): string | null {
  const list = options ?? [];
  const byId = list.find((o) => o.id === input);
  if (byId) return byId.id;
  const byName = list.find((o) => o.name.toLowerCase() === input.trim().toLowerCase());
  return byName?.id ?? null;
}

export function presetValues(
  inputs: Record<string, string> | undefined,
  properties: PresetProperty[],
  now: Date = new Date(),
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const property of properties) {
    const raw = inputs?.[property.id];
    if (raw === undefined || raw === "" || !PRESET_TYPES.has(property.type)) continue;
    if (property.type === "select" || property.type === "status") {
      const id = optionId(raw, property.options);
      if (id) out[property.id] = id;
      continue;
    }
    if (property.type === "multi_select") {
      const ids = raw
        .split(",")
        .map((part) => optionId(part, property.options))
        .filter((id): id is string => !!id);
      if (ids.length) out[property.id] = [...new Set(ids)];
      continue;
    }
    if (property.type === "date") {
      const day = parseNaturalDate(raw, now);
      if (day) out[property.id] = { start: `${isoDay(day)}T00:00:00.000Z`, hasTime: false };
      continue;
    }
    const value = propertyType(property.type as PropertyTypeId).parse(raw, property.config ?? {}, {
      options: property.options as any,
    } as any);
    if (value !== undefined && value !== null) out[property.id] = value;
  }
  return out;
}
