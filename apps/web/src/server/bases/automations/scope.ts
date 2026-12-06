import type { BaseField, RecordDTO } from "@/bases/types";
import { NUMBER_TYPES } from "@/bases/types";
import { parseText, valueToText } from "@/bases/values";
import type { Member } from "./people";

/**
 * A record as templates see it: field names to readable values. Numbers stay numbers and
 * checkboxes stay booleans so conditions and formulas can compare them.
 */
export function recordScope(
  fields: BaseField[],
  record: RecordDTO,
  members: Map<string, Member>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: record.id,
    created_time: record.createdAt,
    last_modified_time: record.updatedAt,
  };
  for (const f of fields) {
    const v = record.cells[f.id];
    if (f.type === "button") continue;
    if (NUMBER_TYPES.has(f.type)) out[f.name] = typeof v === "number" ? v : null;
    else if (f.type === "checkbox") out[f.name] = !!v;
    else if (f.type === "multi_select")
      out[f.name] = ((v as string[]) ?? []).map(
        (id) => f.config.options?.find((o) => o.id === id)?.name ?? id,
      );
    else if (f.type === "link")
      out[f.name] = ((v as { label: string }[]) ?? []).map((l) => l.label);
    else if (f.type === "user")
      out[f.name] = ((v as string[]) ?? []).map((id) => members.get(id)?.name ?? id);
    else if (f.type === "attachment")
      out[f.name] = ((v as { name: string }[]) ?? []).map((a) => a.name);
    else if (f.type === "lookup") out[f.name] = (v as unknown[]) ?? [];
    else if (f.type === "formula")
      out[f.name] = v && typeof v === "object" && "error" in (v as object) ? null : v;
    else out[f.name] = valueToText(f, v, { userName: (id) => members.get(id)?.name ?? id }) || null;
  }
  return out;
}

const toIds = (raw: unknown): number[] => {
  const list = Array.isArray(raw) ? raw : [raw];
  const out: number[] = [];
  for (const item of list) {
    if (item && typeof item === "object" && "id" in (item as object))
      out.push(Number((item as { id: unknown }).id));
    else if (typeof item === "number") out.push(item);
    else if (typeof item === "string")
      for (const part of item.split(/[,\s]+/)) if (/^\d+$/.test(part)) out.push(Number(part));
  }
  return [...new Set(out.filter((n) => Number.isInteger(n) && n > 0))];
};

export const recordIdsOf = toIds;

/** Turns a resolved template value into a cell value for a field. */
export function toCell(field: BaseField, raw: unknown, members: Member[]): unknown {
  if (raw === undefined) return undefined;
  if (field.type === "link") return toIds(raw);
  if (raw === null || raw === "") return null;
  const byName = (name: string) => {
    const lower = name.trim().toLowerCase();
    return (
      members.find(
        (m) =>
          m.id === name || m.name.toLowerCase() === lower || m.username.toLowerCase() === lower,
      )?.id ?? null
    );
  };
  if (Array.isArray(raw)) {
    if (field.type === "multi_select" || field.type === "user") {
      const out: string[] = [];
      for (const item of raw) {
        const parsed = parseText(field, String(item), { user: byName });
        if (Array.isArray(parsed)) out.push(...(parsed as string[]));
      }
      return [...new Set(out)];
    }
    return parseText(field, raw.map(String).join(", "), { user: byName });
  }
  if (typeof raw === "number" && ["number", "currency", "percent", "rating"].includes(field.type))
    return raw;
  if (typeof raw === "boolean" && field.type === "checkbox") return raw;
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  const parsed = parseText(field, text, { user: byName });
  return parsed === undefined ? text : parsed;
}
