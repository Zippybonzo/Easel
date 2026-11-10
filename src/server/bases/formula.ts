import type { BaseField } from "@/bases/types";
import {
  type CompiledFormula,
  type FType,
  type FValue,
  T,
  compileFormula,
  runFormula,
} from "@/server/formulas";

/** Formula types of a base table's fields, by name, as `prop("Name")` sees them. */
export function formulaTypes(fields: BaseField[]): Map<string, FType> {
  const out = new Map<string, FType>();
  for (const f of fields) {
    let t: FType;
    switch (f.type) {
      case "number":
      case "currency":
      case "percent":
      case "rating":
      case "autonumber":
      case "count":
        t = T.number;
        break;
      case "checkbox":
        t = T.boolean;
        break;
      case "date":
      case "created_time":
      case "modified_time":
        t = T.date;
        break;
      case "multi_select":
      case "lookup":
      case "link":
      case "attachment":
      case "user":
        t = T.list(T.string);
        break;
      case "rollup":
      case "formula":
        t = T.any;
        break;
      case "button":
        continue;
      default:
        t = T.string;
    }
    out.set(f.name, t);
  }
  return out;
}

function toFormulaValue(field: BaseField, value: unknown): FValue {
  if (value === null || value === undefined) return null;
  switch (field.type) {
    case "number":
    case "currency":
    case "percent":
    case "rating":
    case "autonumber":
    case "count":
      return typeof value === "number" ? value : null;
    case "checkbox":
      return !!value;
    case "date":
    case "created_time":
    case "modified_time":
      return typeof value === "string"
        ? new Date(value.length === 10 ? `${value}T00:00:00Z` : value)
        : null;
    case "single_select":
      return field.config.options?.find((o) => o.id === value)?.name ?? null;
    case "multi_select":
      return (value as string[]).map(
        (id) => field.config.options?.find((o) => o.id === id)?.name ?? id,
      );
    case "link":
      return (value as { label: string }[]).map((l) => l.label);
    case "attachment":
      return (value as { name: string }[]).map((a) => a.name);
    case "lookup":
    case "user":
      return (value as unknown[]).map((v) => (v === null ? null : String(v)));
    case "rollup":
      return typeof value === "number" || typeof value === "string" ? value : null;
    default:
      return typeof value === "string" ? value : String(value);
  }
}

export function formulaToJson(value: FValue): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(formulaToJson);
  if (value && typeof value === "object") {
    if ("__kind" in value && (value as any).__kind === "styled") return (value as any).text;
    if ("title" in value) return (value as any).title;
    if ("name" in value) return (value as any).name;
  }
  return value;
}

const compiledCache = new Map<string, CompiledFormula | null>();

/** Fills formula cells in place; formulas may read other formulas in field order. */
export function applyFormulas(
  fields: BaseField[],
  cells: Record<string, unknown>,
  recordId: number,
) {
  const formulas = fields.filter((f) => f.type === "formula" && f.config.expression);
  if (!formulas.length) return;
  const types = formulaTypes(fields);
  for (const f of formulas) {
    const key = `${f.id}:${f.config.expression}`;
    let compiled = compiledCache.get(key);
    if (compiled === undefined) {
      const result = compileFormula(f.config.expression!, types);
      compiled = result.ok ? result.compiled : null;
      if (compiledCache.size > 500) compiledCache.clear();
      compiledCache.set(key, compiled);
    }
    if (!compiled) {
      cells[f.id] = null;
      continue;
    }
    const props = new Map<string, FValue>();
    for (const other of fields) {
      if (other.id === f.id || other.type === "button") continue;
      props.set(other.name, toFormulaValue(other, cells[other.id]));
    }
    const out = runFormula(compiled, { props, pageId: String(recordId) });
    cells[f.id] = out.ok ? formulaToJson(out.value) : { error: out.error.message };
  }
}
