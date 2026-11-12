import { propertyType } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { type FValue, isPage, isStyled, isUser } from "../formulas/types";

export type Portable =
  | { t: "empty" }
  | { t: "text"; text: string; rich?: unknown }
  | { t: "number"; n: number }
  | { t: "bool"; b: boolean }
  | { t: "date"; start: string; end?: string | null; hasTime?: boolean }
  | { t: "names"; names: string[] }
  | { t: "pages"; ids: string[]; titles: string[]; databaseId?: string | null }
  | { t: "users"; ids: string[]; names: string[] }
  | { t: "raw"; type: string; value: unknown; text: string };

export const EMPTY: Portable = { t: "empty" };

export const LIST_TYPES = new Set(["relation", "multi_select", "person"]);
export const TEXT_TYPES = new Set(["title", "text", "url", "email", "phone"]);
export const UNWRITABLE_TYPES = new Set([
  "formula",
  "rollup",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "unique_id",
  "button",
  "verification",
  "files",
]);

const nameOfOption = (prop: PropertyDTO, id: unknown) =>
  typeof id === "string" ? (prop.options?.find((o) => o.id === id)?.name ?? "") : "";

const toIso = (v: unknown): string | null => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function fromProperty(prop: PropertyDTO, value: unknown, lookup: LookupCtx = {}): Portable {
  const core = propertyType(prop.type);
  if (value === undefined || value === null) return EMPTY;
  switch (prop.type) {
    case "title":
    case "text": {
      const text = inlineToPlain(value);
      return text ? { t: "text", text, rich: value } : EMPTY;
    }
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? { t: "number", n: value }
        : EMPTY;
    case "checkbox":
      return { t: "bool", b: value === true };
    case "date": {
      const v = value as { start?: string; end?: string | null; hasTime?: boolean };
      return v?.start
        ? { t: "date", start: v.start, end: v.end ?? null, hasTime: !!v.hasTime }
        : EMPTY;
    }
    case "created_time":
    case "last_edited_time":
      return typeof value === "string" ? { t: "date", start: value, hasTime: true } : EMPTY;
    case "select":
    case "status": {
      const name = nameOfOption(prop, value);
      return name ? { t: "names", names: [name] } : EMPTY;
    }
    case "multi_select": {
      const names = (Array.isArray(value) ? value : [])
        .map((id) => nameOfOption(prop, id))
        .filter(Boolean);
      return names.length ? { t: "names", names } : EMPTY;
    }
    case "person":
    case "created_by":
    case "last_edited_by": {
      const ids = (Array.isArray(value) ? value : []).filter(
        (v): v is string => typeof v === "string",
      );
      return ids.length
        ? { t: "users", ids, names: ids.map((id) => lookup.users?.get(id)?.name ?? "") }
        : EMPTY;
    }
    case "relation": {
      const ids = (Array.isArray(value) ? value : []).filter(
        (v): v is string => typeof v === "string",
      );
      return ids.length
        ? {
            t: "pages",
            ids,
            titles: ids.map((id) => lookup.pages?.get(id)?.title ?? ""),
            databaseId: prop.config?.targetDatabaseId ?? null,
          }
        : EMPTY;
    }
    case "formula":
    case "rollup": {
      if (prop.type === "formula" && prop.config?.resultType === "date") {
        const iso = toIso(value);
        if (iso) return { t: "date", start: iso, hasTime: true };
      }
      if (Array.isArray(value)) {
        const names = value.map((x) => String(x ?? "")).filter(Boolean);
        return names.length ? { t: "names", names } : EMPTY;
      }
      return fromFormula(value as FValue);
    }
    default: {
      if (core.isEmpty(value as never, prop.config)) return EMPTY;
      return {
        t: "raw",
        type: prop.type,
        value,
        text: core.toText(value as never, prop.config, lookup),
      };
    }
  }
}

export function fromFormula(value: FValue): Portable {
  if (value === null || value === undefined) return EMPTY;
  if (typeof value === "number") return Number.isFinite(value) ? { t: "number", n: value } : EMPTY;
  if (typeof value === "boolean") return { t: "bool", b: value };
  if (value instanceof Date)
    return Number.isNaN(value.getTime())
      ? EMPTY
      : { t: "date", start: value.toISOString(), hasTime: true };
  if (typeof value === "string") return value ? { t: "text", text: value } : EMPTY;
  if (isStyled(value)) return value.text ? { t: "text", text: value.text } : EMPTY;
  if (Array.isArray(value)) {
    if (!value.length) return EMPTY;
    if (value.every(isPage))
      return { t: "pages", ids: value.map((p) => p.id), titles: value.map((p) => p.title) };
    if (value.every(isUser))
      return { t: "users", ids: value.map((u) => u.id), names: value.map((u) => u.name) };
    return { t: "names", names: value.map((v) => textOf(fromFormula(v))).filter(Boolean) };
  }
  if (isPage(value)) return { t: "pages", ids: [value.id], titles: [value.title] };
  if (isUser(value)) return { t: "users", ids: [value.id], names: [value.name] };
  return EMPTY;
}

export function textOf(p: Portable): string {
  switch (p.t) {
    case "empty":
      return "";
    case "text":
      return p.text;
    case "number":
      return String(p.n);
    case "bool":
      return p.b ? "Yes" : "No";
    case "date":
      return p.hasTime ? p.start : p.start.slice(0, 10);
    case "names":
      return p.names.join(", ");
    case "pages":
      return p.titles.filter(Boolean).join(", ");
    case "users":
      return p.names.filter(Boolean).join(", ");
    case "raw":
      return p.text;
  }
}

export function numberOf(p: Portable): number | null {
  if (p.t === "number") return p.n;
  if (p.t === "bool") return p.b ? 1 : 0;
  if (p.t === "date") return new Date(p.start).getTime();
  const text = textOf(p).replace(/[\s,£$€¥]/g, "");
  if (!text) return null;
  const n = Number(text.replace(/%$/, ""));
  return Number.isFinite(n) ? n : null;
}

export function listOf(p: Portable): string[] {
  switch (p.t) {
    case "names":
      return p.names;
    case "pages":
    case "users":
      return p.ids;
    case "empty":
      return [];
    default: {
      const text = textOf(p);
      return text ? [text] : [];
    }
  }
}

export const isEmptyPortable = (p: Portable) =>
  p.t === "empty" || (p.t !== "bool" && p.t !== "number" && listOf(p).length === 0);

export type Converted = { ok: true; value: unknown } | { ok: false; reason: string };

const optionRef = (prop: PropertyDTO, name: string) => {
  const found = prop.options?.find((o) => o.name.toLowerCase() === name.trim().toLowerCase());
  return found ? found.id : `new:${name.trim()}`;
};

const splitNames = (p: Portable): string[] =>
  p.t === "names"
    ? p.names
    : textOf(p)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

export function toProperty(p: Portable, prop: PropertyDTO, lookup: LookupCtx = {}): Converted {
  const core = propertyType(prop.type);
  if (p.t === "empty") return { ok: true, value: core.empty() };
  const text = textOf(p);
  const fail = { ok: false as const, reason: `cannot be converted to ${core.label}` };
  switch (prop.type) {
    case "title":
    case "text":
      return {
        ok: true,
        value: p.t === "text" && Array.isArray(p.rich) ? p.rich : plainToInline(text),
      };
    case "url":
    case "email":
    case "phone":
      return { ok: true, value: text };
    case "number": {
      const n = numberOf(p);
      return n === null ? fail : { ok: true, value: n };
    }
    case "checkbox": {
      if (p.t === "bool") return { ok: true, value: p.b };
      if (p.t === "number") return { ok: true, value: p.n !== 0 };
      const parsed = core.parse(text, prop.config);
      return parsed === undefined ? fail : { ok: true, value: parsed };
    }
    case "date": {
      if (p.t === "date")
        return {
          ok: true,
          value: { start: p.start, ...(p.end ? { end: p.end } : {}), hasTime: !!p.hasTime },
        };
      const parsed = core.parse(text, prop.config);
      return parsed === undefined || parsed === null ? fail : { ok: true, value: parsed };
    }
    case "select":
    case "status": {
      const first = splitNames(p)[0];
      return first ? { ok: true, value: optionRef(prop, first) } : { ok: true, value: null };
    }
    case "multi_select":
      return { ok: true, value: [...new Set(splitNames(p).map((n) => optionRef(prop, n)))] };
    case "person": {
      if (p.t === "users") return { ok: true, value: p.ids };
      const names = splitNames(p).map((n) => n.toLowerCase());
      const ids: string[] = [];
      lookup.users?.forEach((u, id) => {
        if (names.includes(u.name.toLowerCase())) ids.push(id);
      });
      return ids.length ? { ok: true, value: ids } : fail;
    }
    case "relation": {
      if (p.t === "pages" && (!p.databaseId || p.databaseId === prop.config?.targetDatabaseId))
        return { ok: true, value: p.ids };
      return fail;
    }
    case "place":
      if (p.t === "raw" && p.type === "place") return { ok: true, value: p.value };
      return fail;
    default:
      return fail;
  }
}

export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));
}

function normalise(v: unknown): unknown {
  if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) return null;
  if (Array.isArray(v)) return v.map(normalise);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(v).sort()) {
      const inner = (v as Record<string, unknown>)[key];
      if (inner === undefined || inner === null || inner === false) continue;
      if (key === "styles" && inner && typeof inner === "object" && !Object.keys(inner).length)
        continue;
      out[key] = normalise(inner);
    }
    return out;
  }
  return v;
}
