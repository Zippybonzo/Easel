import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { type DateOrder, parseDateInput } from "@/ui/date-picker";
import { parseDayText } from "../../date-input";
import { zonedMidnight } from "../../properties/_util";
import { type DateValue, formatDateValue } from "../../properties/date";
import type { NumberFormat } from "../../properties/number";
import { propertyType } from "../../properties/registry";
import type { LookupCtx } from "../../properties/registry.types";
import type { PropertyDTO, RowDTO } from "../../types";
import { typedNumberFormat } from "../../ui/suggest";
import { type CellPos, type GridRange, tileMatrix } from "./grid";

export type GridMember = { id: string; name: string; username?: string | null };

export type GridTextCtx = {
  members: GridMember[];
  pages?: Map<string, { id: string; title: string }>;
  files?: Map<string, { id: string; name: string; mime: string }>;
  timezone?: string | null;
  /** How the viewer writes numeric dates, for date columns left on the default format. */
  dateOrder?: DateOrder;
};

export type CellValues = { pageId: string; values: Record<string, unknown> };

export type PastePlan = {
  updates: CellValues[];
  creates: Record<string, unknown>[];
  skipped: number;
  range: GridRange;
};

const PASTEABLE = new Set([
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "checkbox",
  "url",
  "email",
  "phone",
]);

const CLEARABLE_EXTRA = new Set(["relation", "files", "place"]);

export const isPasteable = (property: PropertyDTO) => PASTEABLE.has(property.type);

export const isClearable = (property: PropertyDTO) =>
  PASTEABLE.has(property.type) || CLEARABLE_EXTRA.has(property.type);

const lookupOf = (property: PropertyDTO, ctx: GridTextCtx): LookupCtx => ({
  options: property.options,
  users: new Map(ctx.members.map((m) => [m.id, { id: m.id, name: m.name }])),
  pages: ctx.pages,
  files: ctx.files,
  property,
});

export function cellToText(property: PropertyDTO, value: unknown, ctx: GridTextCtx): string {
  if (value === null || value === undefined) return "";
  if (property.type === "title" || property.type === "text") return inlineToPlain(value);
  if (property.type === "date")
    return formatDateValue(
      value as DateValue,
      {
        dateFormat: "full",
        timeFormat: property.config?.timeFormat === "12" ? "12" : "24",
        timezone: property.config?.timezone ?? null,
      },
      { timezone: ctx.timezone ?? undefined },
    );
  if (property.type === "number") return typeof value === "number" ? String(value) : "";
  if (property.type === "relation")
    return (Array.isArray(value) ? value : [])
      .map((id) => ctx.pages?.get(String(id))?.title || "Untitled")
      .join(", ");
  try {
    return propertyType(property.type).toText(value, property.config, lookupOf(property, ctx));
  } catch {
    return typeof value === "string" ? value : "";
  }
}

const RANGE_SPLIT = /\s*(?:→|->|–|—)\s*|\s+to\s+/i;
const TIME_TAIL =
  /^(.*?)[\sT,@]+(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*(?:([ap])\.?m\.?)?$/i;
const WEEKDAY_PREFIX = /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i;

type DatePoint = { iso: string; hasTime: boolean };

const parseDay = (text: string, order: DateOrder) =>
  parseDateInput(text.trim().replace(WEEKDAY_PREFIX, "").replace(/,$/, ""), order);

/**
 * What people type rather than spreadsheets write: "fri", "tomorrow", "in 2 weeks", "dec 3".
 * The time pattern leaves "tomorrow at 3pm" as "tomorrow a", so a trailing "a"/"at" goes.
 */
const parseSaid = (text: string, order: DateOrder) =>
  parseDayText(text.replace(/\s+at?$/i, ""), order);

function parseDatePoint(
  input: string,
  timezone?: string | null,
  order: DateOrder = "dmy",
): DatePoint | null {
  const text = input.trim().replace(/\s+/g, " ");
  if (!text) return null;

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    const at = new Date(text);
    if (Number.isNaN(at.getTime())) return null;
    const midnight = /T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?$/.test(text);
    return { iso: at.toISOString(), hasTime: !midnight };
  }

  const day = parseDay(text, order);
  if (day)
    return { iso: new Date(Date.UTC(day.y, day.m - 1, day.d)).toISOString(), hasTime: false };

  const tail = TIME_TAIL.exec(text);
  if (tail && (tail[3] !== undefined || tail[4])) {
    const date = parseDay(tail[1] ?? "", order) ?? parseSaid(tail[1] ?? "", order);
    let hh = Number(tail[2]);
    const mm = Number(tail[3] ?? 0);
    const meridiem = tail[4]?.toLowerCase();
    if (meridiem) {
      if (hh < 1 || hh > 12) return null;
      hh = (hh % 12) + (meridiem === "p" ? 12 : 0);
    }
    if (!date || hh > 23 || mm > 59) return null;
    const base = zonedMidnight(date.y, date.m - 1, date.d, timezone ?? "UTC").getTime();
    return { iso: new Date(base + (hh * 60 + mm) * 60000).toISOString(), hasTime: true };
  }

  const loose = Date.parse(text);
  if (!Number.isNaN(loose) && /[a-z]/i.test(text) && /\d{4}/.test(text)) {
    const at = new Date(loose);
    return {
      iso: new Date(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate())).toISOString(),
      hasTime: false,
    };
  }

  const said = parseSaid(text, order);
  if (said)
    return { iso: new Date(Date.UTC(said.y, said.m - 1, said.d)).toISOString(), hasTime: false };
  return null;
}

/** `order` reads numeric dates the way the property is set to show them (day first unless set). */
export function parseDateText(
  text: string,
  timezone?: string | null,
  order: DateOrder = "dmy",
): DateValue | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(RANGE_SPLIT).filter(Boolean);
  const start = parseDatePoint(parts[0] ?? "", timezone, order);
  if (!start) return undefined;
  const end = parts[1] ? parseDatePoint(parts[1], timezone, order) : null;
  if (parts[1] && !end) return undefined;
  const hasTime = start.hasTime || !!end?.hasTime;
  return { start: start.iso, ...(end ? { end: end.iso } : {}), hasTime };
}

/** A cell's list of values: "a, b; c" or one per line, each once. */
export const splitList = (text: string) => [
  ...new Set(
    text
      .split(/\s*[,;\n]\s*/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

function optionRef(property: PropertyDTO, name: string): string {
  const found = property.options?.find((o) => o.name.toLowerCase() === name.toLowerCase());
  return found ? found.id : `new:${name}`;
}

export type ParsedCell = { ok: true; value: unknown } | { ok: false };

export function parseCellText(property: PropertyDTO, text: string, ctx: GridTextCtx): ParsedCell {
  const raw = text.replace(/\r\n?/g, "\n");
  const trimmed = raw.trim();
  switch (property.type) {
    case "title":
      return { ok: true, value: plainToInline(raw.replace(/\s*\n\s*/g, " ").trim()) };
    case "text":
      return { ok: true, value: plainToInline(raw) };
    case "number": {
      if (!trimmed) return { ok: true, value: null };
      const value = propertyType("number").parse(trimmed, property.config);
      return value === undefined ? { ok: false } : { ok: true, value };
    }
    case "select":
    case "status":
      return { ok: true, value: trimmed ? optionRef(property, trimmed) : null };
    case "multi_select":
      return {
        ok: true,
        value: [...new Set(splitList(trimmed).map((name) => optionRef(property, name)))],
      };
    case "date": {
      const format = property.config?.dateFormat;
      const order: DateOrder =
        format === "month_day_year"
          ? "mdy"
          : format === "year_month_day"
            ? "ymd"
            : format === "day_month_year"
              ? "dmy"
              : (ctx.dateOrder ?? "dmy");
      const value = parseDateText(trimmed, ctx.timezone, order);
      return value === undefined ? { ok: false } : { ok: true, value };
    }
    case "person": {
      const ids: string[] = [];
      for (const token of splitList(trimmed)) {
        const needle = token.replace(/^@/, "").toLowerCase();
        const member =
          ctx.members.find((m) => m.name.toLowerCase() === needle) ??
          ctx.members.find((m) => m.username?.toLowerCase() === needle) ??
          ctx.members.find((m) => m.id === token);
        if (member && !ids.includes(member.id)) ids.push(member.id);
      }
      if (trimmed && !ids.length) return { ok: false };
      return {
        ok: true,
        value: property.config?.limit === "single" ? ids.slice(0, 1) : ids,
      };
    }
    case "checkbox": {
      const lower = trimmed.toLowerCase();
      if (["true", "yes", "y", "1", "checked", "✓", "✔", "x", "on"].includes(lower))
        return { ok: true, value: true };
      if (["false", "no", "n", "0", "", "unchecked", "off"].includes(lower))
        return { ok: true, value: false };
      return { ok: false };
    }
    case "url":
    case "email":
    case "phone": {
      if (!trimmed) return { ok: true, value: "" };
      const checked = propertyType(property.type).validate(trimmed, property.config);
      return checked.ok ? { ok: true, value: checked.value } : { ok: false };
    }
    default:
      return { ok: false };
  }
}

/**
 * A range copied from a spreadsheet often carries its header line. Dropping it keeps every value
 * on its own row: otherwise the header cell is skipped in a Number or Date column but its row is
 * still consumed, which shifts all the values down one. A header is a first line that names the
 * target properties, or one whose cell is not a valid number/date where every later cell is.
 */
export function dropHeaderRow(
  matrix: string[][],
  anchorCol: number,
  properties: PropertyDTO[],
  ctx: GridTextCtx,
): string[][] {
  const first = matrix[0];
  if (matrix.length < 2 || !first) return matrix;
  const filled = first.map((t) => t.trim()).filter(Boolean);
  if (!filled.length) return matrix;
  const named = first.filter(
    (t, j) => t.trim() && properties[anchorCol + j]?.name.toLowerCase() === t.trim().toLowerCase(),
  ).length;
  if (named >= Math.ceil(filled.length / 2)) return matrix.slice(1);
  const typed = first.some((t, j) => {
    const property = properties[anchorCol + j];
    if (!property || !t.trim() || (property.type !== "number" && property.type !== "date"))
      return false;
    if (parseCellText(property, t, ctx).ok) return false;
    const rest = matrix.slice(1).map((line) => line[j]?.trim() ?? "");
    const values = rest.filter(Boolean);
    return values.length > 0 && values.every((v) => parseCellText(property, v, ctx).ok);
  });
  return typed ? matrix.slice(1) : matrix;
}

export function planPaste(input: {
  matrix: string[][];
  anchor: CellPos;
  selection?: GridRange | null;
  rowIds: string[];
  /** The property under each column; a gap is a column the paste leaves out. */
  properties: (PropertyDTO | undefined)[];
  ctx: GridTextCtx;
  allowCreate?: boolean;
  maxNewRows?: number;
  newRowValues?: Record<string, unknown>;
}): PastePlan {
  const matrix = tileMatrix(input.matrix, input.selection ?? null);
  const maxNew = input.allowCreate === false ? 0 : (input.maxNewRows ?? 500);
  const byRow = new Map<string, Record<string, unknown>>();
  const creates: Record<string, unknown>[] = [];
  let skipped = 0;
  let lastRow = input.anchor.r;
  let lastCol = input.anchor.c;

  matrix.forEach((cells, i) => {
    const r = input.anchor.r + i;
    const creating = r >= input.rowIds.length;
    const createIndex = r - input.rowIds.length;
    if (creating && createIndex >= maxNew) {
      skipped += cells.length;
      return;
    }
    let target: Record<string, unknown> | undefined;
    cells.forEach((text, j) => {
      const c = input.anchor.c + j;
      const property = input.properties[c];
      if (!property) return;
      if (!isPasteable(property)) {
        skipped++;
        return;
      }
      const parsed = parseCellText(property, text, input.ctx);
      if (!parsed.ok) {
        skipped++;
        return;
      }
      if (!target) {
        if (creating) {
          while (creates.length <= createIndex) creates.push({ ...(input.newRowValues ?? {}) });
          target = creates[createIndex]!;
        } else {
          const id = input.rowIds[r]!;
          target = byRow.get(id) ?? {};
          byRow.set(id, target);
        }
      }
      target[property.id] = parsed.value;
      lastRow = Math.max(lastRow, r);
      lastCol = Math.max(lastCol, c);
    });
  });

  return {
    updates: [...byRow].map(([pageId, values]) => ({ pageId, values })),
    creates,
    skipped,
    range: { r0: input.anchor.r, r1: lastRow, c0: input.anchor.c, c1: lastCol },
  };
}

/**
 * Plain Number columns whose first value is arriving as "45%" or "$12": they should show that
 * way. Only when nothing outside the paste already holds a number, so existing data keeps
 * its format. `rows` are every row of the section; `plan` says which ones the paste replaces.
 */
export function pastedNumberFormats(
  matrix: string[][],
  anchorCol: number,
  properties: PropertyDTO[],
  rows: RowDTO[],
  plan: Pick<PastePlan, "updates">,
): { property: PropertyDTO; format: NumberFormat }[] {
  const out: { property: PropertyDTO; format: NumberFormat }[] = [];
  const replaced = new Set(plan.updates.map((u) => u.pageId));
  matrix[0]?.forEach((_, j) => {
    const property = properties[anchorCol + j];
    if (!property || property.type !== "number") return;
    const config = property.config ?? {};
    if ((config.format ?? "number") !== "number" || (config.showAs ?? "number") !== "number")
      return;
    if (rows.some((r) => !replaced.has(r.id) && typeof r.values[property.id] === "number")) return;
    // A header line ("Amount") is not a number and says nothing; a bare "12" beside "45%" means
    // the column is mixed, so it stays plain.
    const formats = new Set(
      matrix
        .map((line) => line[j]?.trim())
        .filter(
          (t): t is string => !!t && typeof propertyType("number").parse(t, config) === "number",
        )
        .map(typedNumberFormat),
    );
    const [only] = formats;
    if (formats.size === 1 && only) out.push({ property, format: only });
  });
  return out;
}

export function planClear(input: {
  range: GridRange;
  rowIds: string[];
  properties: PropertyDTO[];
}): CellValues[] {
  const out: CellValues[] = [];
  for (let r = input.range.r0; r <= input.range.r1; r++) {
    const pageId = input.rowIds[r];
    if (!pageId) continue;
    const values: Record<string, unknown> = {};
    for (let c = input.range.c0; c <= input.range.c1; c++) {
      const property = input.properties[c];
      if (property && isClearable(property))
        values[property.id] = propertyType(property.type).empty();
    }
    if (Object.keys(values).length) out.push({ pageId, values });
  }
  return out;
}

export function copyMatrix(input: {
  range: GridRange;
  rows: RowDTO[];
  properties: PropertyDTO[];
  ctx: GridTextCtx;
}): string[][] {
  const out: string[][] = [];
  for (let r = input.range.r0; r <= input.range.r1; r++) {
    const row = input.rows[r];
    if (!row) continue;
    const line: string[] = [];
    for (let c = input.range.c0; c <= input.range.c1; c++) {
      const property = input.properties[c];
      if (!property) continue;
      const value =
        property.type === "title"
          ? (row.values[property.id] ?? plainToInline(row.title))
          : row.values[property.id];
      line.push(cellToText(property, value, input.ctx));
    }
    out.push(line);
  }
  return out;
}

export function inverseOf(updates: CellValues[], rows: Map<string, RowDTO>): CellValues[] {
  return updates.map(({ pageId, values }) => {
    const row = rows.get(pageId);
    const previous: Record<string, unknown> = {};
    for (const propertyId of Object.keys(values))
      previous[propertyId] = row?.values[propertyId] ?? null;
    return { pageId, values: previous };
  });
}

export type BulkCell = { pageId: string; propertyId: string; value: unknown };

export const flattenCells = (updates: CellValues[]): BulkCell[] =>
  updates.flatMap(({ pageId, values }) =>
    Object.entries(values).map(([propertyId, value]) => ({ pageId, propertyId, value })),
  );

export function chunkBulk(
  cells: BulkCell[],
  creates: Record<string, unknown>[],
  limit = 500,
): { cells: BulkCell[]; creates: Record<string, unknown>[] }[] {
  const out: { cells: BulkCell[]; creates: Record<string, unknown>[] }[] = [];
  let current = { cells: [] as BulkCell[], creates: [] as Record<string, unknown>[] };
  let weight = 0;
  const flush = () => {
    if (current.cells.length || current.creates.length) out.push(current);
    current = { cells: [], creates: [] };
    weight = 0;
  };
  for (const cell of cells) {
    if (weight + 1 > limit) flush();
    current.cells.push(cell);
    weight++;
  }
  for (const values of creates) {
    const w = Math.max(1, Object.keys(values).length);
    if (weight + w > limit) flush();
    current.creates.push(values);
    weight += w;
  }
  flush();
  return out;
}
