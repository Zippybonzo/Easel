import type { Attachment, BaseField, FieldType, LinkRef, SelectOption } from "./types";
import { COMPUTED_TYPES, STORED_TYPES } from "./types";

export class ValueError extends Error {
  fieldId: string;
  constructor(field: BaseField, message: string) {
    super(`${field.name}: ${message}`);
    this.fieldId = field.id;
  }
}

const MAX_TEXT = 100_000;
const MAX_SHORT = 10_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;

export const isStored = (type: FieldType) => STORED_TYPES.has(type);
export const isComputed = (type: FieldType) => COMPUTED_TYPES.has(type);

const optionById = (field: BaseField, id: unknown): SelectOption | undefined =>
  field.config.options?.find((o) => o.id === id);

const optionByName = (field: BaseField, name: string): SelectOption | undefined => {
  const lower = name.trim().toLowerCase();
  return field.config.options?.find((o) => o.name.trim().toLowerCase() === lower);
};

function toNumber(field: BaseField, input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  let n: number;
  if (typeof input === "number") n = input;
  else if (typeof input === "boolean") n = input ? 1 : 0;
  else if (typeof input === "string") {
    const parsed = parseNumberText(input, field.type === "percent");
    if (parsed === null) throw new ValueError(field, "expected a number");
    n = parsed;
  } else throw new ValueError(field, "expected a number");
  if (!Number.isFinite(n)) throw new ValueError(field, "expected a finite number");
  if (field.type === "rating") {
    const max = field.config.max ?? 5;
    return Math.max(0, Math.min(max, Math.round(n)));
  }
  return n;
}

/** "1,234.5", "$12", "12%", "(4)" and "1e3" are all numbers people paste. */
export function parseNumberText(text: string, percent = false): number | null {
  let s = text.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  const isPercent = s.endsWith("%");
  s = s.replace(/[%$€£¥₹\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  let n = Number(s);
  if (isPercent && percent) n = n / 100;
  return negative ? -n : n;
}

/**
 * Timestamps written as one run of digits, the way logs and exports often carry them:
 * `20241103110933` is 3 November 2024 at 11:09:33. Accepts YYYYMMDDHHMMSS, YYYYMMDDHHMM and
 * YYYYMMDD (a trailing `.0` from a numeric column is ignored) and returns an ISO date-time,
 * or null when the digits do not spell a real date and time.
 */
export function compactTimestamp(input: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?(?:\.0+)?$/.exec(input.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1).map((part) => (part === undefined ? 0 : Number(part)));
  if (y! < 1900 || y! > 2200 || mo! < 1 || mo! > 12 || d! < 1 || h! > 23 || mi! > 59 || sec! > 59)
    return null;
  const date = new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, sec!));
  // Date.UTC rolls 31 February into March; a rolled date was not a real one.
  if (date.getUTCMonth() !== mo! - 1 || date.getUTCDate() !== d!) return null;
  return date.toISOString();
}

export function normaliseDate(input: string, includeTime: boolean): string | null {
  const s = input.trim();
  if (!s) return null;
  if (ISO_DATE.test(s)) return includeTime ? `${s}T00:00:00.000Z` : s;
  if (ISO_DATETIME.test(s)) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return includeTime ? d.toISOString() : d.toISOString().slice(0, 10);
  }
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
    s,
  );
  if (dmy) {
    // Ambiguous d/m vs m/d: prefer month/day unless the first part cannot be a month.
    let a = Number(dmy[1]);
    let b = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += y < 70 ? 2000 : 1900;
    let month = a;
    let day = b;
    if (a > 12 && b <= 12) {
      month = b;
      day = a;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    a = month;
    b = day;
    const date = `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
    if (!includeTime) return date;
    const hh = String(Number(dmy[4] ?? 0)).padStart(2, "0");
    const mm = String(Number(dmy[5] ?? 0)).padStart(2, "0");
    const ss = String(Number(dmy[6] ?? 0)).padStart(2, "0");
    return new Date(`${date}T${hh}:${mm}:${ss}.000Z`).toISOString();
  }
  const compact = compactTimestamp(s);
  if (compact) return includeTime ? compact : compact.slice(0, 10);
  if (/^\d+(\.\d+)?$/.test(s)) {
    // Spreadsheet serial dates (days since 1899-12-30).
    const serial = Number(s);
    if (serial > 20000 && serial < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
      return includeTime ? d.toISOString() : d.toISOString().slice(0, 10);
    }
    return null;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return includeTime ? d.toISOString() : d.toISOString().slice(0, 10);
}

const TRUE_WORDS = new Set(["true", "yes", "y", "1", "x", "checked", "on", "✓", "✔", "☑"]);

export const truthyText = (s: string) => TRUE_WORDS.has(s.trim().toLowerCase());

/**
 * Turns an API or editor value into what is stored in the column. Throws ValueError for
 * input that cannot be a value of this field; never interpolated, always bound.
 */
export function coerceForStorage(field: BaseField, input: unknown): string | number | null {
  if (!isStored(field.type)) throw new ValueError(field, "this field is computed");
  switch (field.type) {
    case "text":
    case "phone": {
      if (input === null || input === undefined) return null;
      const s = String(input).replace(/\r?\n/g, field.type === "text" ? " " : "");
      if (s.length > MAX_SHORT) throw new ValueError(field, "is too long");
      return s === "" ? null : s;
    }
    case "long_text": {
      if (input === null || input === undefined) return null;
      const s = String(input);
      if (s.length > MAX_TEXT) throw new ValueError(field, "is too long");
      return s === "" ? null : s;
    }
    case "email": {
      if (input === null || input === undefined || input === "") return null;
      const s = String(input).trim();
      if (!EMAIL.test(s) || s.length > 320)
        throw new ValueError(field, "expected an email address");
      return s;
    }
    case "url": {
      if (input === null || input === undefined || input === "") return null;
      let s = String(input).trim();
      if (s.length > 2048) throw new ValueError(field, "is too long");
      if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
      try {
        const url = new URL(s);
        if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:")
          throw new Error();
      } catch {
        throw new ValueError(field, "expected a web address");
      }
      return s;
    }
    case "number":
    case "currency":
    case "percent":
    case "rating":
      return toNumber(field, input);
    case "checkbox":
      if (input === null || input === undefined) return 0;
      if (typeof input === "string") return truthyText(input) ? 1 : 0;
      return input ? 1 : 0;
    case "single_select": {
      if (input === null || input === undefined || input === "") return null;
      const id = String(input);
      if (!optionById(field, id)) throw new ValueError(field, "unknown option");
      return id;
    }
    case "multi_select": {
      if (input === null || input === undefined) return null;
      const list = Array.isArray(input) ? input : [input];
      const ids = [...new Set(list.map(String))];
      for (const id of ids)
        if (!optionById(field, id)) throw new ValueError(field, "unknown option");
      return ids.length ? JSON.stringify(ids) : null;
    }
    case "date": {
      if (input === null || input === undefined || input === "") return null;
      const s = normaliseDate(String(input), !!field.config.includeTime);
      if (!s) throw new ValueError(field, "expected a date");
      return s;
    }
    case "user": {
      if (input === null || input === undefined) return null;
      const list = (Array.isArray(input) ? input : [input]).map(String);
      for (const id of list)
        if (!/^[0-9A-Za-z_-]{1,64}$/.test(id)) throw new ValueError(field, "unknown person");
      const ids = [...new Set(list)];
      if (!field.config.multiple && ids.length > 1) return JSON.stringify(ids.slice(0, 1));
      return ids.length ? JSON.stringify(ids) : null;
    }
    case "attachment": {
      if (input === null || input === undefined) return null;
      if (!Array.isArray(input)) throw new ValueError(field, "expected a list of files");
      const list: Attachment[] = input.slice(0, 50).map((a: any) => {
        if (!a || typeof a.id !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(a.id))
          throw new ValueError(field, "expected uploaded files");
        return {
          id: a.id,
          name: String(a.name ?? "file").slice(0, 255),
          size: Number(a.size) || 0,
          mime: String(a.mime ?? "application/octet-stream").slice(0, 120),
        };
      });
      return list.length ? JSON.stringify(list) : null;
    }
    default:
      throw new ValueError(field, "this field is computed");
  }
}

const parseJsonList = (raw: unknown): unknown[] => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Column value (or computed SQL result) to the value the API returns. */
export function fromStorage(field: BaseField, raw: unknown): unknown {
  switch (field.type) {
    case "checkbox":
      return raw === 1 || raw === true || raw === "1";
    case "number":
    case "currency":
    case "percent":
    case "rating":
    case "autonumber":
    case "count":
      return raw === null || raw === undefined || raw === "" ? null : Number(raw);
    case "multi_select":
    case "user":
    case "attachment":
      return parseJsonList(raw);
    case "link": {
      return parseJsonList(raw)
        .filter((v: any) => v && typeof v.id === "number")
        .map((v: any) => ({ id: v.id, label: v.label == null ? "" : String(v.label) }));
    }
    case "lookup":
      return parseJsonList(raw).filter((v) => v !== null && v !== "");
    case "rollup":
      return raw ?? null;
    case "created_by":
    case "modified_by":
      return raw ?? null;
    default:
      return raw ?? null;
  }
}

export type ParseContext = {
  /** Resolve a person by name, username or id; null when unknown. */
  user?: (text: string) => string | null;
  /** Add a missing select option on the fly (imports, paste); null to refuse. */
  addOption?: (field: BaseField, name: string) => SelectOption | null;
};

/** Parses text a person typed or pasted, or a cell from an imported file. */
export function parseText(field: BaseField, text: string, ctx: ParseContext = {}): unknown {
  const s = text ?? "";
  switch (field.type) {
    case "text":
    case "long_text":
    case "phone":
      return s === "" ? null : s;
    case "email":
    case "url":
      return s.trim() === "" ? null : s.trim();
    case "number":
    case "currency":
    case "percent":
    case "rating":
      return s.trim() === "" ? null : parseNumberText(s, field.type === "percent");
    case "checkbox":
      return truthyText(s);
    case "single_select": {
      const name = s.trim();
      if (!name) return null;
      const option = optionByName(field, name) ?? ctx.addOption?.(field, name) ?? null;
      return option?.id ?? null;
    }
    case "multi_select": {
      const names = splitList(s);
      const ids: string[] = [];
      for (const name of names) {
        const option = optionByName(field, name) ?? ctx.addOption?.(field, name) ?? null;
        if (option && !ids.includes(option.id)) ids.push(option.id);
      }
      return ids;
    }
    case "date":
      return s.trim() === "" ? null : normaliseDate(s, !!field.config.includeTime);
    case "user": {
      const ids = splitList(s)
        .map((name) => ctx.user?.(name) ?? null)
        .filter((v): v is string => !!v);
      return ids;
    }
    default:
      return undefined;
  }
}

/** Splits "a, b, c" but respects "quoted, values". */
export function splitList(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if ((ch === "," || ch === ";" || ch === "\n") && !quoted) {
      if (current.trim()) out.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

export type DisplayContext = {
  userName?: (id: string) => string;
  /** Resolves a lookup's target field, so its values read as names rather than stored ids. */
  fieldById?: (id: string) => BaseField | undefined;
};

/** One looked-up value as text, read the way the field it comes from would show it. */
export function lookupItemText(
  target: BaseField | undefined,
  value: unknown,
  ctx: DisplayContext = {},
): string {
  if (value === null || value === undefined) return "";
  if (!target) return typeof value === "object" ? "" : String(value);
  switch (target.type) {
    case "single_select":
    case "multi_select":
      return optionById(target, value)?.name ?? "";
    case "user":
    case "created_by":
    case "modified_by":
      return ctx.userName?.(String(value)) ?? String(value);
    case "checkbox":
      return value === true || value === 1 ? "checked" : "unchecked";
    case "attachment":
      return String((value as Attachment).name ?? "");
    case "link": {
      const link = value as LinkRef;
      return link.label || `#${link.id}`;
    }
    default:
      return typeof value === "object" ? JSON.stringify(value) : String(value);
  }
}

/**
 * A number as its field shows it. `autoDigits` caps the decimals of a field with no precision
 * of its own: ten for numbers people typed, fewer for results the system computed.
 */
export function formatNumberValue(field: BaseField, n: number | null, autoDigits = 10): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "";
  const precision = field.config.precision ?? (field.type === "currency" ? 2 : undefined);
  const opts: Intl.NumberFormatOptions = {
    useGrouping: field.type === "currency" || field.config.thousands !== false,
  };
  if (precision !== undefined) {
    opts.minimumFractionDigits = precision;
    opts.maximumFractionDigits = precision;
  } else opts.maximumFractionDigits = autoDigits;
  if (field.type === "percent") return `${(n * 100).toLocaleString("en-US", opts)}%`;
  const body = Math.abs(n).toLocaleString("en-US", opts);
  if (field.type === "currency") return `${n < 0 ? "-" : ""}${field.config.symbol ?? "$"}${body}`;
  return `${n < 0 ? "-" : ""}${body}`;
}

/** Decimals shown for a computed number (formula, rollup, average) with no precision set. */
export const COMPUTED_DIGITS = 4;

export function formatDateValue(field: BaseField | null, value: string | null): string {
  if (!value) return "";
  const dateOnly = ISO_DATE.test(value);
  const d = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return value;
  const format = field?.config.dateFormat ?? "local";
  const withTime = !dateOnly && field?.config.includeTime !== false;
  if (format === "iso")
    return withTime ? d.toISOString().slice(0, 16).replace("T", " ") : value.slice(0, 10);
  const locale = format === "us" ? "en-US" : format === "eu" ? "en-GB" : undefined;
  const date = d.toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: dateOnly ? "UTC" : undefined,
  });
  if (!withTime) return date;
  return `${date} ${d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`;
}

/** Plain text for a value: copy, CSV export, search and templating all use this. */
export function valueToText(field: BaseField, value: unknown, ctx: DisplayContext = {}): string {
  if (value === null || value === undefined) return "";
  switch (field.type) {
    case "checkbox":
      return value ? "checked" : "";
    case "number":
    case "currency":
    case "percent":
      return typeof value === "number" ? String(value) : "";
    case "rating":
    case "autonumber":
    case "count":
      return String(value);
    case "single_select":
      return optionById(field, value)?.name ?? "";
    case "multi_select":
      return (value as string[])
        .map((id) => optionById(field, id)?.name)
        .filter(Boolean)
        .map((n) => (n!.includes(",") ? `"${n}"` : n))
        .join(", ");
    case "user":
      return (value as string[]).map((id) => ctx.userName?.(id) ?? id).join(", ");
    case "created_by":
    case "modified_by":
      return ctx.userName?.(String(value)) ?? String(value);
    case "attachment":
      return (value as Attachment[]).map((a) => a.name).join(", ");
    case "link":
      return (value as LinkRef[]).map((l) => l.label || `#${l.id}`).join(", ");
    case "lookup": {
      const target = ctx.fieldById?.(field.config.fieldId ?? "");
      return (value as unknown[])
        .map((v) => lookupItemText(target, v, ctx))
        .filter(Boolean)
        .join(", ");
    }
    case "button":
      return "";
    default:
      if (Array.isArray(value)) return value.map(String).join(", ");
      if (typeof value === "object") return JSON.stringify(value);
      return String(value);
  }
}

export function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  );
}
