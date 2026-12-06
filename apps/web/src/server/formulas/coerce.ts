import { type FValue, isPage, isStyled, isUser } from "./types";

export function toStr(v: FValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return v.map(toStr).join(",");
  if (isStyled(v)) return v.text;
  if (isUser(v) || isPage(v)) return isUser(v) ? v.name : v.title;
  return String(v);
}

export function toNum(v: FValue): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  if (Array.isArray(v)) return v.length;
  const n = Number(String(v).replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : Number.NaN;
}

export function toBool(v: FValue): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v instanceof Date) return true;
  return true;
}

export function toDate(v: FValue): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v);
  if (typeof v === "string") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function toList(v: FValue): FValue[] {
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined) return [];
  return [v];
}

export function isEmptyValue(v: FValue): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v === "";
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "number") return Number.isNaN(v);
  return false;
}

export function equals(a: FValue, b: FValue): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => equals(x, b[i]!));
  if (isUser(a) && isUser(b)) return a.id === b.id;
  if (isPage(a) && isPage(b)) return a.id === b.id;
  if (a === null || a === undefined) return b === null || b === undefined || b === "";
  if (b === null || b === undefined) return a === "" || a === null;
  if (typeof a === typeof b) return a === b;
  if (typeof a === "number" || typeof b === "number") return toNum(a) === toNum(b);
  return toStr(a) === toStr(b);
}

export function compareValues(a: FValue, b: FValue): number {
  if (a instanceof Date || b instanceof Date) {
    const da = toDate(a)?.getTime() ?? Number.NaN;
    const db = toDate(b)?.getTime() ?? Number.NaN;
    return da === db ? 0 : da < db ? -1 : 1;
  }
  if (typeof a === "number" || typeof b === "number") {
    const na = toNum(a);
    const nb = toNum(b);
    return na === nb ? 0 : na < nb ? -1 : 1;
  }
  if (typeof a === "boolean" || typeof b === "boolean") {
    return Number(toBool(a)) - Number(toBool(b));
  }
  return toStr(a).localeCompare(toStr(b), "en");
}
