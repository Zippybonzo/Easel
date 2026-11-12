import { COMPUTED_TYPES } from "../../types";
import type { BaseField, RecordDTO, SelectOption } from "../../types";
import { parseText, valueToText } from "../../values";
import type { Member } from "../context";

export function rangeToRows(
  records: RecordDTO[],
  fields: BaseField[],
  members: Map<string, Member>,
  fieldById?: (id: string) => BaseField | undefined,
): string[][] {
  const userName = (id: string) => members.get(id)?.name ?? id;
  return records.map((r) =>
    fields.map((f) => valueToText(f, r.cells[f.id], { userName, fieldById })),
  );
}

export const writable = (f: BaseField) =>
  !COMPUTED_TYPES.has(f.type) && f.type !== "link" && f.type !== "attachment";

/** Select option names in pasted text that the field does not have yet. */
export function missingOptions(field: BaseField, texts: string[]): string[] {
  if (field.type !== "single_select" && field.type !== "multi_select") return [];
  const have = new Set((field.config.options ?? []).map((o) => o.name.toLowerCase()));
  const out = new Set<string>();
  for (const t of texts) {
    const parts = field.type === "multi_select" ? t.split(",").map((s) => s.trim()) : [t.trim()];
    for (const p of parts) if (p && !have.has(p.toLowerCase())) out.add(p);
  }
  return [...out].slice(0, 200);
}

/** Turns pasted text into a cell value; undefined means "leave the cell alone". */
export function pastedValue(field: BaseField, text: string, members: Member[]): unknown {
  if (!writable(field)) return undefined;
  const user = (name: string) => {
    const lower = name.trim().toLowerCase();
    return (
      members.find((m) => m.name.toLowerCase() === lower || m.username.toLowerCase() === lower)
        ?.id ?? null
    );
  };
  const value = parseText(field, text, { user });
  if (field.type === "user" && Array.isArray(value) && !field.config.multiple)
    return value.slice(0, 1);
  return value;
}

export function emptyValue(field: BaseField): unknown {
  if (field.type === "checkbox") return false;
  if (["multi_select", "user", "attachment", "link"].includes(field.type)) return [];
  return null;
}

export type OptionAdd = { field: BaseField; options: SelectOption[] };
