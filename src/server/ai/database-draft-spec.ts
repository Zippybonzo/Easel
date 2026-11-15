import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import { notionColors } from "@/lib/colors";
import { parseTemplateValue } from "@/templates/database-preview";
import type {
  DatabaseLayout,
  DatabaseTemplate,
  DatabaseTemplateProperty,
  DatabaseTemplateRow,
  DatabaseTemplateView,
  StatusGroupId,
  TemplateOption,
} from "@/templates/databases";

/**
 * What the model may propose for “describe your database”, and the one place that decides what
 * survives. The proposal is expressed as an ordinary `DatabaseTemplate` with a single source, so
 * the same live preview renders it and the same code that builds the built-in templates creates
 * it. Nothing the model returns is trusted: every field is read defensively, anything that does
 * not fit is repaired or dropped, and the result is idempotent, so a draft that comes back from
 * the browser (a re-draft, or the final “Create”) goes through the same gate again.
 */

export const DRAFT_ID = "ai-draft";
export const MAX_PROPERTIES = 20;
export const MAX_OPTIONS = 30;
export const MAX_VIEWS = 3;
export const MAX_ROWS = 5;

/** Types a proposal may use. Computed and linking types need context a sentence cannot give. */
export const DRAFT_PROPERTY_TYPES = [
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "files",
  "checkbox",
  "url",
  "email",
  "phone",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
] as const satisfies readonly PropertyTypeId[];

const ALLOWED_TYPES = new Set<string>(DRAFT_PROPERTY_TYPES);
const OPTION_TYPES = new Set<string>(["select", "multi_select", "status"]);
const NUMBER_FORMATS = new Set([
  "number",
  "number_with_commas",
  "percent",
  "currency_gbp",
  "currency_usd",
  "currency_eur",
]);
const GROUPS: StatusGroupId[] = ["todo", "in_progress", "complete"];
const COLORS = new Set<string>(notionColors);

/** Layouts a draft may use: the ones that work from a few properties alone. */
export const DRAFT_LAYOUTS = ["table", "board", "list", "calendar", "timeline"] as const;
const LAYOUTS = new Set<string>(DRAFT_LAYOUTS);
const LAYOUT_LABELS: Record<string, string> = {
  table: "Table",
  board: "Board",
  list: "List",
  calendar: "Calendar",
  timeline: "Timeline",
};

const DEFAULT_STATUS: TemplateOption[] = [
  { name: "Not started", color: "gray", group: "todo" },
  { name: "In progress", color: "blue", group: "in_progress" },
  { name: "Done", color: "green", group: "complete" },
];

const FALLBACK_EMOJI = "🗂️";

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** A short, single-line string, or "" when the value is not text. */
function line(value: unknown, max: number): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return (
    String(value)
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max)
      .trim()
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function emojiOf(value: unknown): string {
  const text = line(value, 32);
  if (!text || /^[\w\s.,:;!?'"()-]+$/.test(text) || /[<>&]/.test(text)) return FALLBACK_EMOJI;
  const first = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)][0];
  return first?.segment ?? FALLBACK_EMOJI;
}

/** Gives every status option a group, in an order a person would expect. */
export function groupStatusOptions(options: TemplateOption[]): TemplateOption[] {
  if (!options.length) return DEFAULT_STATUS.map((o) => ({ ...o }));
  const valid = (o: TemplateOption) => !!o.group && GROUPS.includes(o.group);
  const kept = new Set(options.filter(valid).map((o) => o.group));
  // Groups the model gave are kept only when they make a usable board: something to start in
  // and something that counts as finished. Otherwise they are re-derived from position.
  const usable = options.length === 1 || (kept.has("todo") && kept.has("complete"));
  if (usable && options.every(valid)) return options;
  if (usable) {
    let previous: StatusGroupId = "todo";
    return options.map((o) => {
      previous = valid(o) ? (o.group as StatusGroupId) : previous;
      return { ...o, group: previous };
    });
  }
  const last = options.length - 1;
  return options.map((o, i) => {
    const group: StatusGroupId = i === 0 ? "todo" : i === last ? "complete" : "in_progress";
    return { ...o, group };
  });
}

function readOptions(raw: unknown, type: string, problems: string[], owner: string) {
  const list = Array.isArray(raw) ? raw : [];
  const options: TemplateOption[] = [];
  for (const entry of list) {
    const spec = record(entry);
    const name = line(spec ? spec.name : entry, 60);
    if (!name) continue;
    if (options.some((o) => same(o.name, name))) continue;
    const color = line(spec?.color, 16).toLowerCase();
    const group = line(spec?.group, 16)
      .toLowerCase()
      .replace(/[\s-]+/g, "_") as StatusGroupId;
    options.push({
      name,
      ...(COLORS.has(color) ? { color } : {}),
      ...(type === "status" && GROUPS.includes(group) ? { group } : {}),
    });
    if (options.length === MAX_OPTIONS) {
      if (list.length > MAX_OPTIONS)
        problems.push(`${owner}: kept the first ${MAX_OPTIONS} options`);
      break;
    }
  }
  return type === "status" ? groupStatusOptions(options) : options;
}

function readProperties(
  raw: unknown,
  titleName: string,
  problems: string[],
): DatabaseTemplateProperty[] {
  const out: DatabaseTemplateProperty[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const spec = record(entry);
    if (!spec) continue;
    const name = line(spec.name, 60);
    if (!name) continue;
    if (same(name, titleName) || same(name, "name")) {
      problems.push(`${name}: the title column is already there`);
      continue;
    }
    if (out.some((p) => same(p.name, name))) {
      problems.push(`${name}: duplicate name dropped`);
      continue;
    }
    if (out.length === MAX_PROPERTIES) {
      problems.push(`kept the first ${MAX_PROPERTIES} properties`);
      break;
    }
    const wanted = line(spec.type, 24)
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    const type = (ALLOWED_TYPES.has(wanted) ? wanted : "text") as PropertyTypeId;
    if (type !== wanted) problems.push(`${name}: “${wanted || "no type"}” became text`);
    const property: DatabaseTemplateProperty = { name, type };
    if (OPTION_TYPES.has(type)) property.options = readOptions(spec.options, type, problems, name);
    if (type === "number") {
      const format = line(spec.format ?? record(spec.config)?.format, 24);
      property.config = { format: NUMBER_FORMATS.has(format) ? format : "number" };
    }
    out.push(property);
  }
  return out;
}

const SORTABLE = new Set<string>(["title", ...DRAFT_PROPERTY_TYPES]);

function readViews(
  raw: unknown,
  titleName: string,
  properties: DatabaseTemplateProperty[],
  problems: string[],
): [DatabaseTemplateView, ...DatabaseTemplateView[]] {
  const byName = new Map(properties.map((p) => [p.name.toLowerCase(), p]));
  const find = (value: unknown, accept: (p: DatabaseTemplateProperty) => boolean) => {
    const wanted = line(record(value) ? record(value)?.property : value, 60).toLowerCase();
    const found = wanted ? byName.get(wanted) : undefined;
    return found && accept(found) ? found : undefined;
  };
  const groupable = (p: DatabaseTemplateProperty) => p.type === "status" || p.type === "select";
  const dated = (p: DatabaseTemplateProperty) => p.type === "date";

  const views: DatabaseTemplateView[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const spec = record(entry);
    if (!spec) continue;
    if (views.length === MAX_VIEWS) break;
    const wanted = line(spec.layout, 16).toLowerCase();
    let layout = (LAYOUTS.has(wanted) ? wanted : "table") as DatabaseLayout;
    if (layout !== wanted)
      problems.push(`view “${line(spec.name, 40)}”: “${wanted}” became a table`);

    const view: DatabaseTemplateView = { name: "", layout };
    if (layout === "board") {
      // A board needs something to group by: the one asked for, else the first status, else the
      // first select. Without any, a table is the honest answer.
      const group =
        find(spec.group ?? spec.groupBy, groupable) ??
        properties.find((p) => p.type === "status") ??
        properties.find((p) => p.type === "select");
      if (group) view.group = { property: group.name, hideEmpty: true };
      else layout = "table";
    }
    if (layout === "calendar" || layout === "timeline") {
      const date = find(spec.date ?? spec.dateProperty, dated) ?? properties.find(dated);
      if (date) view.date = date.name;
      else layout = "table";
    }
    if (layout !== view.layout) {
      problems.push(`view “${line(spec.name, 40)}”: no property to lay out by, so a table`);
      view.layout = layout;
    }
    view.name = line(spec.name, 40) || LAYOUT_LABELS[layout] || "View";

    const sorts: NonNullable<DatabaseTemplateView["sorts"]> = [];
    const asked = Array.isArray(spec.sorts) ? spec.sorts : spec.sortBy ? [spec] : [];
    for (const sort of asked.slice(0, 2)) {
      const s = record(sort);
      const target = s?.property ?? s?.sortBy;
      const name = line(target, 60);
      const prop = name ? (same(name, titleName) ? "title" : find(name, () => true)) : undefined;
      const resolved = prop === "title" ? titleName : prop?.name;
      const type = prop === "title" ? "title" : prop?.type;
      if (!resolved || !type || !SORTABLE.has(type)) continue;
      const dir = line(s?.direction ?? s?.sortDirection, 4).toLowerCase();
      sorts.push({ property: resolved, direction: dir === "desc" ? "desc" : "asc" });
    }
    if (sorts.length) view.sorts = sorts;
    views.push(view);
  }

  if (!views.length) views.push({ name: "All", layout: "table" });
  // View names are tab labels: keep them distinct.
  const seen = new Set<string>();
  for (const view of views) {
    let name = view.name;
    if (seen.has(name.toLowerCase())) name = `${name} ${LAYOUT_LABELS[view.layout] ?? ""}`.trim();
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${view.name} ${n}`;
    seen.add(name.toLowerCase());
    view.name = name;
  }
  return views as [DatabaseTemplateView, ...DatabaseTemplateView[]];
}

/** Property → value pairs from either `{ "Status": "Done" }` or `[{ property, value }]`. */
function valuePairs(raw: unknown): [string, string][] {
  const out: [string, string][] = [];
  const push = (name: unknown, value: unknown) => {
    const key = line(name, 60);
    const text = Array.isArray(value)
      ? value
          .map((v) => line(v, 120))
          .filter(Boolean)
          .join(", ")
      : typeof value === "boolean"
        ? value
          ? "yes"
          : "no"
        : line(value, 300);
    if (key && text) out.push([key, text]);
  };
  if (Array.isArray(raw))
    for (const pair of raw) {
      const spec = record(pair);
      if (spec) push(spec.property ?? spec.name, spec.value);
    }
  else for (const [name, value] of Object.entries(record(raw) ?? {})) push(name, value);
  return out;
}

function readRows(
  raw: unknown,
  properties: DatabaseTemplateProperty[],
  problems: string[],
): DatabaseTemplateRow[] {
  const now = new Date();
  const rows: DatabaseTemplateRow[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const spec = record(entry);
    const title = line(spec?.title ?? spec?.name, 120);
    if (!spec || !title) continue;
    if (rows.length === MAX_ROWS) break;
    const values: Record<string, string> = {};
    for (const [name, text] of valuePairs(spec.values)) {
      const prop = properties.find((p) => same(p.name, name));
      if (!prop || prop.name in values) continue;
      let candidate = text;
      if (OPTION_TYPES.has(prop.type)) {
        // Only options that exist: a row never invents one the person did not review.
        const parts = prop.type === "multi_select" ? text.split(",") : [text];
        const names = parts
          .map((part) => prop.options?.find((o) => same(o.name, part.trim()))?.name)
          .filter((n): n is string => !!n);
        if (!names.length || names.length < parts.filter((p) => p.trim()).length) {
          problems.push(`${title}: “${text}” is not an option of ${prop.name}`);
          continue;
        }
        candidate = names.join(", ");
      }
      const core = propertyType(prop.type);
      const parsed = parseTemplateValue(
        {
          name: prop.name,
          type: prop.type,
          config: { ...core.defaultConfig(), ...prop.config },
          options: prop.options?.map((o) => ({
            id: o.name,
            name: o.name,
            color: o.color ?? "gray",
          })),
        } as never,
        candidate,
        "preview",
        now,
      );
      if (parsed.value === undefined) {
        problems.push(`${title}: ${parsed.problem ?? `${prop.name} did not fit`}`);
        continue;
      }
      values[prop.name] = candidate;
    }
    const icon = spec.icon ? emojiOf(spec.icon) : undefined;
    rows.push({
      title,
      ...(icon && icon !== FALLBACK_EMOJI ? { icon } : {}),
      ...(Object.keys(values).length ? { values } : {}),
    });
  }
  return rows;
}

export type NormalisedDraft = { template: DatabaseTemplate; problems: string[] };

/**
 * Turns anything into a safe, previewable, creatable database spec. Accepts the model's answer
 * or a previously normalised draft (the single source of a `DatabaseTemplate`).
 */
export function normaliseDatabaseDraft(raw: unknown): NormalisedDraft {
  const problems: string[] = [];
  const top = record(raw) ?? {};
  const sources = Array.isArray(top.sources) ? top.sources : null;
  const root = (sources ? record(sources[0]) : null) ?? top;

  const title = line(root.title ?? top.name, 80) || "Untitled database";
  const emoji = emojiOf(root.emoji ?? root.icon ?? top.emoji);
  const titleName = line(root.titleName, 40) || "Name";
  const properties = readProperties(root.properties, titleName, problems);
  const views = readViews(root.views, titleName, properties, problems);
  const rows = readRows(root.rows, properties, problems);

  const source = {
    key: "main",
    title,
    emoji,
    ...(titleName !== "Name" ? { titleName } : {}),
    properties,
    views,
    ...(rows.length ? { rows } : {}),
  };
  const template: DatabaseTemplate = {
    id: DRAFT_ID,
    name: title,
    description: line(top.description, 200) || `A database for ${title.toLowerCase()}.`,
    emoji,
    tint: "blue",
    category: "projects",
    sources: [source],
  };
  return { template, problems };
}
