import type { PropertyDTO } from "@/database/types";

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export type OverrideResult = { ok: true; value: unknown } | { ok: false; error: string };

export function applyOverride(
  prop: PropertyDTO,
  override: Record<string, any> | undefined,
  value: unknown,
): OverrideResult {
  const rules = override ?? {};
  if (["select", "status", "multi_select"].includes(prop.type)) {
    const known = new Set((prop.options ?? []).map((o) => o.id));
    const picked = Array.isArray(value) ? value : value ? [value] : [];
    if (picked.some((id) => !known.has(String(id))))
      return { ok: false, error: "Choose one of the listed options" };
  }
  if (prop.type === "number" && typeof value === "number") {
    const min = finite(rules.min);
    const max = finite(rules.max);
    if (min !== null && value < min) return { ok: false, error: `Must be at least ${min}` };
    if (max !== null && value > max) return { ok: false, error: `Must be at most ${max}` };
  }
  if (prop.type === "multi_select" && Array.isArray(value)) {
    const limit = finite(rules.maxSelections);
    if (limit !== null && limit > 0 && value.length > limit)
      return { ok: false, error: `Choose at most ${limit}` };
  }
  if (prop.type === "date" && value && typeof value === "object")
    return { ok: true, value: { ...(value as object), hasTime: !!rules.withTime } };
  return { ok: true, value };
}
