import { inferType } from "@/bases/infer";
import type { PropertyTypeId } from "../../properties/registry.types";
import type { PropertyDTO } from "../../types";
import { fitsCore, fittingType, suggestPropertyType } from "../../ui/suggest";
import { type GridMember, type GridTextCtx, dropHeaderRow, splitList } from "./paste";

/** A property a paste adds for a column the table doesn't have yet. */
export type NewColumn = {
  /** Empty: the server names it after its type, as a new property is. */
  name: string;
  type: PropertyTypeId;
  config?: Record<string, unknown>;
  options?: { name: string }[];
};

/** Where one pasted column lands: a property, a property to add, or nowhere. */
export type ColumnTarget = PropertyDTO | NewColumn | null;

export type ColumnPlan = {
  /** The lines to paste; a header line is not one of them. */
  body: string[][];
  /** The header line, when the paste had one. */
  header: string[] | null;
  /** What each pasted column lands in, left to right. */
  targets: ColumnTarget[];
  /** Columns were lined up with properties by their header rather than by position. */
  byName: boolean;
  /** A fresh table's "Name" takes the word its first column was given ("Company"). */
  titleName: string | null;
};

const DEFAULT_STATUS = ["not started", "in progress", "done"];

/** A fresh table's own Status column: still the three starter options, nothing chosen yet. */
export const isStarterStatus = (property: PropertyDTO): boolean => {
  if (property.type !== "status") return false;
  const names = (property.options ?? []).map((o) => o.name.trim().toLowerCase());
  return names.length === 3 && DEFAULT_STATUS.every((n) => names.includes(n));
};

export const isNewColumn = (target: ColumnTarget | undefined): target is NewColumn =>
  !!target && !("id" in target);

/** At most this many properties come from one paste; anything wider is left out. */
export const MAX_NEW_COLUMNS = 30;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The types a pasted column can become; anything else a name asks for is text. */
const CREATABLE = new Set<PropertyTypeId>([
  "text",
  "number",
  "select",
  "multi_select",
  "date",
  "person",
  "checkbox",
  "url",
  "email",
  "phone",
]);

/** Types whose values say more than a name can, so a name only wins when every value fits it. */
const STRICT = new Set<PropertyTypeId>(["number", "date", "checkbox", "url", "email", "phone"]);

const isMember = (members: GridMember[], token: string) => {
  const needle = token.replace(/^@/, "").toLowerCase();
  return members.some(
    (m) => m.name.toLowerCase() === needle || m.username?.toLowerCase() === needle,
  );
};

const choices = (values: string[], multi: boolean) => {
  const names = new Map<string, string>();
  for (const v of values)
    for (const name of multi ? splitList(v) : [v])
      if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  return [...names.values()].slice(0, 100).map((name) => ({ name }));
};

/** A few short values that come round again ("Lead", "Won", "Lead") are a choice. */
const repeats = (values: string[]) => {
  if (values.length < 3 || values.some((v) => v.length > 40 || v.includes("\n"))) return false;
  const distinct = new Set(values.map((v) => v.toLowerCase())).size;
  return distinct < values.length && distinct <= Math.max(2, Math.ceil(values.length * 0.6));
};

/**
 * The property a pasted column should become, from its values first and its header second:
 * a column of dates is a Date whatever it's called, "Budget" of plain numbers is money,
 * "Owner" is a Person when every value names a member, "Stage" of a few repeating words is a
 * Select with those words as its options. Anything else is Text, so no value is lost.
 */
export function inferColumn(name: string, texts: string[], members: GridMember[] = []): NewColumn {
  const values = texts.map((t) => t.trim()).filter(Boolean);
  const label = name.trim().slice(0, 120);
  const named = label ? suggestPropertyType(label) : null;
  const namedType = named ? (named.type === "status" ? "select" : named.type) : null;
  const column = (
    type: PropertyTypeId,
    extra: Pick<NewColumn, "config" | "options"> = {},
  ): NewColumn => ({ name: label, type, ...extra });

  if (!values.length)
    return namedType && CREATABLE.has(namedType)
      ? column(namedType, named?.config ? { config: named.config } : {})
      : column("text");

  // A link has a dot or a scheme in it; any word is a valid URL to the parser.
  const namedFits = (v: string) =>
    !!namedType && fitsCore(namedType, v) && (namedType !== "url" || /^\S+[.:]\S+$/.test(v));
  if (namedType && STRICT.has(namedType) && values.every(namedFits)) {
    const fit = namedType === "number" ? fittingType(values) : null;
    const format = fit?.format ?? named?.config?.format;
    return column(namedType, format ? { config: { format } } : {});
  }
  const fit = fittingType(values);
  if (fit) return column(fit.type, fit.format ? { config: { format: fit.format } } : {});

  if (
    namedType === "person" &&
    members.length &&
    values.every((v) => splitList(v).every((token) => isMember(members, token)))
  )
    return column("person");
  if (namedType === "select" || namedType === "multi_select")
    return column(namedType, { options: choices(values, namedType === "multi_select") });
  const inferred = inferType(values).type;
  if (inferred === "multi_select")
    return column("multi_select", { options: choices(values, true) });
  if (inferred === "single_select" || repeats(values))
    return column("select", { options: choices(values, false) });
  return column("text");
}

/**
 * Whether a paste's first line names its columns rather than holding a row. Strong signs
 * first: a cell names a property this database has, or a column of numbers, dates or links
 * sits under a cell that isn't one. Failing those, most of a wide line's cells name a type
 * ("Email", "Due date", "Owner") and none of them is a value.
 */
export function looksLikeHeader(matrix: string[][], properties: PropertyDTO[]): boolean {
  const [first, ...rest] = matrix;
  if (!first || !rest.length) return false;
  const cells = first.map((c) => c.trim());
  const filled = cells.filter(Boolean);
  if (!filled.length || filled.length < cells.length / 2) return false;
  if (cells.some((c) => c.length > 80 || c.includes("\n"))) return false;
  if (new Set(filled.map(norm)).size !== filled.length) return false;
  const names = new Set(properties.map((p) => norm(p.name)));
  if (filled.some((c) => names.has(norm(c)))) return true;
  const typed = cells.some((c, j) => {
    const fit = c ? fittingType(rest.map((line) => line[j] ?? "")) : null;
    return !!fit && !fitsCore(fit.type, c);
  });
  if (typed) return true;
  if (filled.length < 2 || filled.some((c) => fittingType([c]))) return false;
  const named = filled.filter((c) => suggestPropertyType(c) !== null).length;
  return named >= 2 && named >= Math.ceil((filled.length * 2) / 3);
}

/**
 * Lines a paste's columns up with the table. A paste that only adds rows from the title
 * column, under a header line, goes by name: each column lands in the property it names,
 * whatever order the view shows them in, and a name the table doesn't have yet becomes a new
 * property typed from its values. Any other paste goes by position as a spreadsheet does,
 * and columns past the last one become new properties too (named from the header, if any).
 */
export function planColumns(input: {
  matrix: string[][];
  anchorCol: number;
  /** The view's columns, left to right. */
  visible: PropertyDTO[];
  /** Every property of the database, for matching names. */
  all: PropertyDTO[];
  /** The paste starts in the title column and only fills rows that have no title yet. */
  append: boolean;
  /** Nothing in the table yet, so its default "Name" can take the header's word. */
  fresh?: boolean;
  /** The first line is a header, as a CSV file's is. */
  header?: boolean;
  ctx: GridTextCtx;
}): ColumnPlan {
  const { matrix, anchorCol, visible, ctx } = input;
  const title = input.all.find((p) => p.type === "title");
  const members = ctx.members;
  let added = 0;
  const newColumn = (name: string, values: string[]): ColumnTarget => {
    if (!name.trim() && values.every((v) => !v.trim())) return null;
    if (added >= MAX_NEW_COLUMNS) return null;
    added++;
    return inferColumn(name, values, members);
  };
  const columnOf = (lines: string[][], j: number) => lines.map((line) => line[j] ?? "");

  if (input.append && title && (input.header || looksLikeHeader(matrix, input.all))) {
    const header = matrix[0]!.map((c) => c.trim());
    const body = matrix.slice(1).filter((line) => line.some((c) => c.trim()));
    const named = header.findIndex((h) => norm(h) === norm(title.name));
    const titleAt = named >= 0 ? named : 0;
    const used = new Set([title.id]);
    const targets = header.map((h, j): ColumnTarget => {
      if (j === titleAt) return title;
      const match = h
        ? input.all.find((p) => !used.has(p.id) && norm(p.name) === norm(h))
        : undefined;
      if (match) {
        used.add(match.id);
        return match;
      }
      return newColumn(h, columnOf(body, j));
    });
    const first = header[titleAt] ?? "";
    const titleName =
      input.fresh && named < 0 && first && norm(title.name) === "name" ? first.slice(0, 120) : null;
    return { body, header, targets, byName: true, titleName };
  }

  const dropped = dropHeaderRow(matrix, anchorCol, visible, ctx);
  const header = dropped === matrix ? null : matrix[0]!.map((c) => c.trim());
  const body = input.append ? dropped.filter((line) => line.some((c) => c.trim())) : dropped;
  const width = Math.max(0, ...body.map((line) => line.length), header?.length ?? 0);
  const targets = Array.from({ length: width }, (_, j): ColumnTarget => {
    const property = visible[anchorCol + j];
    // Into an untouched table, a column of anything but the starter statuses is a column of
    // its own; it doesn't pour its words into Status as options.
    if (property && input.fresh && j > 0 && isStarterStatus(property)) {
      const values = columnOf(body, j)
        .map((v) => v.trim())
        .filter(Boolean);
      const known = new Set((property.options ?? []).map((o) => o.name.trim().toLowerCase()));
      if (values.length && !values.every((v) => known.has(v.toLowerCase())))
        return newColumn(header?.[j] ?? "", columnOf(body, j));
    }
    return property ?? newColumn(header?.[j] ?? "", columnOf(body, j));
  });
  return { body, header, targets, byName: false, titleName: null };
}
