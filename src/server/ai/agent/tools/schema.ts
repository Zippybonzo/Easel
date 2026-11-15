import { foldName } from "@/ai/fold";
import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import { rollupFunctions } from "@/database/properties/rollup";
import type { FilterGroup, GroupSpec, PropertyDTO, SortSpec, ViewOptions } from "@/database/types";
import { cleanTemplateConfig, templateViewConfig } from "@/templates/database-preview";
import type { DatabaseLayout, DatabaseTemplateView } from "@/templates/databases";
import { all } from "../../../db/client";
import { loadProperties } from "../../../db/queries/database";
import { createProperty, updateProperty } from "../../../db/queries/properties";
import { requireLinkedValues } from "../../../db/queries/row-writes";
import { createView, deleteView, updateView } from "../../../db/queries/views";
import { compileFormula, resultTypeName } from "../../../formulas";
import { propTypeMap } from "../../../formulas/bridge";
import { filterVisiblePageIds } from "../../../permissions";
import { mapViewFilter, usableProperties } from "../../view-filter";
import type { ToolContext } from "../types";
import { ToolError, canReachPage, requirePageAccess } from "./access";

/**
 * What `create_database`, `add_properties`, `add_view`, `add_rows` and `build_structure` share:
 * reading the model's property, view and row specs, checking them, and creating them through the
 * same code the template builder uses (`createProperty`, `createView`, the formula compiler,
 * `mapViewFilter`). Everything is *planned* first against stand-in properties, so a build that
 * has any problem is refused whole, with every problem named, before a single thing is written;
 * only then is it applied, by name, against the real properties.
 */

const str = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const q = (s: string) => `“${s.length > 48 ? `${s.slice(0, 46)}…` : s}”`;

export const MAX_PROPERTIES = 20;
export const MAX_OPTIONS = 30;

/** Types the model may create. The rest of the registry (files, places, times…) isn't offered. */
export const SPEC_TYPES: PropertyTypeId[] = [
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
  "relation",
  "rollup",
  "formula",
  "unique_id",
];

const NUMBER_FORMATS = [
  "number",
  "number_with_commas",
  "percent",
  "currency_gbp",
  "currency_usd",
  "currency_eur",
  "currency_jpy",
  "currency_cad",
  "currency_aud",
  "ratio",
];
const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
const STATUS_GROUPS = ["todo", "in_progress", "complete"] as const;
type StatusGroupId = (typeof STATUS_GROUPS)[number];

/** The JSON schema of one property spec, as `create_database`, `add_properties` and builds take it. */
export const propertySpecItem = {
  type: "object",
  properties: {
    name: { type: "string" },
    type: { type: "string", enum: SPEC_TYPES },
    options: {
      type: "array",
      description:
        "select, multi_select, status: names, or {name, color, group}. color: gray brown orange yellow green blue purple pink red. status group: todo, in_progress, complete (default: first todo, last complete).",
      items: {
        anyOf: [
          { type: "string" },
          {
            type: "object",
            properties: {
              name: { type: "string" },
              color: { type: "string", enum: COLORS },
              group: { type: "string", enum: [...STATUS_GROUPS] },
            },
            required: ["name"],
          },
        ],
      },
    },
    format: {
      type: "string",
      enum: NUMBER_FORMATS,
      description: "number, formula and rollup results shown as this.",
    },
    precision: { type: "integer", minimum: 0, maximum: 6 },
    expression: {
      type: "string",
      description: 'formula: e.g. prop("Amount") * prop("Probability"). No leading “=”.',
    },
    target: {
      type: "string",
      description:
        "relation: the id of an existing database, or the ref of another database in the same build.",
    },
    two_way: {
      type: "boolean",
      description:
        "relation: also add a back-link in the other database. Default true within a build, false to an existing database.",
    },
    reverse_name: { type: "string", description: "relation: name of the back-link." },
    single: { type: "boolean", description: "relation: allow only one linked row." },
    via: { type: "string", description: "rollup: the relation property (of this database)." },
    of: {
      type: "string",
      description: "rollup: the property to roll up in the related database. Omit to count rows.",
    },
    function: {
      type: "string",
      enum: rollupFunctions,
      description: "rollup: e.g. sum, average, count_all, show_original, latest_date.",
    },
    prefix: { type: "string", description: "unique_id: e.g. “TASK”." },
  },
  required: ["name", "type"],
};

export const propertySpecs = { type: "array", maxItems: MAX_PROPERTIES, items: propertySpecItem };

// ---------------------------------------------------------------------------------------------
// Stand-in properties: what the checks run against before anything exists.

type OptionPlan = { name: string; color?: string; group?: StatusGroupId };

/** A property as the checks see it: a name, a type, a config and options, with made-up ids. */
export function standIn(
  name: string,
  type: PropertyTypeId,
  config: Record<string, unknown> = {},
  options: OptionPlan[] = [],
): PropertyDTO {
  return {
    id: `v:${foldName(name)}`,
    databaseId: "",
    name,
    type,
    config,
    sortIndex: 0,
    hiddenByDefault: false,
    options: options.map((o, i) => ({
      id: `o:${foldName(o.name)}`,
      name: o.name,
      color: o.color ?? "gray",
      sortIndex: i,
      group: o.group ?? null,
    })),
  };
}

export const titleStandIn = (name = "Name") => standIn(name, "title");

export const findProp = (props: PropertyDTO[], name: unknown): PropertyDTO | undefined => {
  const key = foldName(typeof name === "string" ? name : "");
  return key ? props.find((p) => foldName(p.name) === key) : undefined;
};

const names = (props: PropertyDTO[], pick?: (p: PropertyDTO) => boolean) =>
  props
    .filter(pick ?? (() => true))
    .map((p) => q(p.name))
    .join(", ") || "none";

/** What a relation points at, as far as the plan needs to know. */
export type TargetInfo = {
  /** The database's id, or its `ref` when it is part of the same build. */
  key: string;
  local: boolean;
  title: string;
  /** Its properties (stand-ins for a database in the same build), mirrors included. */
  props: PropertyDTO[];
};

export type PropertyPlan = {
  /** Position in the model's list: properties keep the order it gave them. */
  index: number;
  name: string;
  type: PropertyTypeId;
  config: Record<string, unknown>;
  options?: OptionPlan[];
  expression?: string;
  relation?: { target: string; twoWay: boolean; reverseName?: string; given: boolean };
  rollup?: { via: string; of: string | null; fn: string };
};

export type PropertyPlanOptions = {
  /** The database's properties already, which names must not repeat and formulas may read. */
  existing: PropertyDTO[];
  /** True in `build_structure`, where a spec the model got wrong is a problem, not a repair. */
  strict: boolean;
  /** Looks up a relation's target by id or ref; throws a ToolError the model can read. */
  resolveTarget: (key: string, twoWay: boolean) => Promise<TargetInfo>;
  /** This database's own key (its ref, or id), to refuse a two-way link to itself. */
  selfKey?: string;
  /** Back-links other databases in the same build will add here, for rollups to read. */
  mirrors?: PropertyDTO[];
  /** May a two-way relation add its back-link to a database that already exists? */
  allowTwoWayExisting: boolean;
  /** Prefix for problems that need to say which database they are about. */
  label?: string;
};

export type PropertiesPlan = {
  plans: PropertyPlan[];
  notes: string[];
  problems: string[];
  /** Existing properties plus stand-ins for everything planned: what views and rows check against. */
  props: PropertyDTO[];
};

/** The back-link a two-way relation adds to its target, as a stand-in (for rollups and rows). */
export function mirrorStandIn(
  from: { key: string; title: string },
  spec: { reverseName?: string },
  taken: PropertyDTO[],
): PropertyDTO {
  const base = spec.reverseName || from.title;
  let name = base;
  for (let i = 2; taken.some((p) => foldName(p.name) === foldName(name)); i++)
    name = `${base} ${i}`;
  return standIn(name, "relation", { targetDatabaseId: from.key, twoWay: true, limit: "multiple" });
}

const NUMERIC_FUNCTIONS = new Set(["sum", "average", "median", "min", "max", "range"]);
const DATE_FUNCTIONS = new Set(["earliest_date", "latest_date", "date_range"]);
const CHECK_FUNCTIONS = new Set(["checked", "unchecked", "percent_checked", "percent_unchecked"]);
const COMPUTED_OR = (p: PropertyDTO, ...types: string[]) =>
  types.includes(p.type) || p.type === "formula" || p.type === "rollup";

/** Does this rollup function make sense over this property? A reason when it doesn't. */
function rollupFits(fn: string, target: PropertyDTO): string | null {
  if (NUMERIC_FUNCTIONS.has(fn) && !COMPUTED_OR(target, "number", "unique_id"))
    return `${fn} needs a number property, and ${q(target.name)} is ${target.type}`;
  if (DATE_FUNCTIONS.has(fn) && !COMPUTED_OR(target, "date", "created_time", "last_edited_time"))
    return `${fn} needs a date property, and ${q(target.name)} is ${target.type}`;
  if (CHECK_FUNCTIONS.has(fn) && target.type !== "checkbox")
    return `${fn} needs a checkbox property, and ${q(target.name)} is ${target.type}`;
  return null;
}

function normaliseOptions(
  type: PropertyTypeId,
  raw: unknown,
  name: string,
  notes: string[],
): OptionPlan[] | undefined {
  if (type !== "select" && type !== "multi_select" && type !== "status") return undefined;
  const list = (Array.isArray(raw) ? raw : []).slice(0, MAX_OPTIONS);
  const out: OptionPlan[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const o = (item && typeof item === "object" ? item : { name: item }) as Record<string, unknown>;
    const optionName = str(o.name, 100);
    if (!optionName || seen.has(foldName(optionName))) continue;
    seen.add(foldName(optionName));
    const plan: OptionPlan = { name: optionName };
    if (typeof o.color === "string" && o.color) {
      if (COLORS.includes(o.color)) plan.color = o.color;
      else notes.push(`${q(name)}: unknown colour ${q(o.color)}, left to the default`);
    }
    if (type === "status" && typeof o.group === "string" && o.group) {
      if ((STATUS_GROUPS as readonly string[]).includes(o.group))
        plan.group = o.group as StatusGroupId;
      else notes.push(`${q(name)}: unknown status group ${q(o.group)}`);
    }
    out.push(plan);
  }
  if (type === "status")
    out.forEach((o, i) => {
      o.group ??=
        i === 0 ? "todo" : i === out.length - 1 && out.length > 1 ? "complete" : "in_progress";
    });
  return out.length ? out : undefined;
}

/**
 * Reads and checks a list of property specs. Nothing is written. Problems that stop a build
 * (a formula that doesn't compile, a relation to a database that can’t be used, a rollup over
 * nothing) come back in `problems`; harmless adjustments (a name the database already has, an
 * unknown colour) come back in `notes`.
 */
export async function planProperties(
  input: unknown,
  opts: PropertyPlanOptions,
): Promise<PropertiesPlan> {
  const notes: string[] = [];
  const problems: string[] = [];
  const at = opts.label ? `${opts.label}: ` : "";
  const problem = (text: string) => problems.push(`${at}${text}`);
  const plans: PropertyPlan[] = [];
  const taken = new Set(opts.existing.map((p) => foldName(p.name)));
  const list = Array.isArray(input) ? input : [];
  if (list.length > MAX_PROPERTIES)
    notes.push(`only the first ${MAX_PROPERTIES} properties were used`);

  list.slice(0, MAX_PROPERTIES).forEach((raw, index) => {
    const spec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const name = str(spec.name, 100);
    if (!name) {
      notes.push("a property with no name was skipped");
      return;
    }
    if (taken.has(foldName(name))) {
      notes.push(`“${name}” already exists, so it was left as it is`);
      return;
    }
    const known = SPEC_TYPES.includes(spec.type as PropertyTypeId);
    let type = (known ? spec.type : "text") as PropertyTypeId;
    if (!known) {
      if (opts.strict)
        return problem(
          `property ${q(name)} has unknown type ${q(str(spec.type, 30))}. Types: ${SPEC_TYPES.join(", ")}`,
        );
      notes.push(`“${name}”: unknown type, made it text`);
      type = "text";
    }
    taken.add(foldName(name));
    const plan: PropertyPlan = { index, name, type, config: {} };
    plan.options = normaliseOptions(type, spec.options, name, notes);

    const format = str(spec.format, 40);
    const precision =
      typeof spec.precision === "number" && Number.isFinite(spec.precision)
        ? Math.max(0, Math.min(6, Math.trunc(spec.precision)))
        : undefined;
    const formatKey = type === "number" ? "format" : "numberFormat";
    if (format && ["number", "formula", "rollup"].includes(type)) {
      if (NUMBER_FORMATS.includes(format)) plan.config[formatKey] = format;
      else notes.push(`${q(name)}: unknown number format ${q(format)}`);
    }
    if (precision !== undefined && ["number", "formula", "rollup"].includes(type))
      plan.config.precision = precision;

    if (type === "unique_id") plan.config.prefix = str(spec.prefix, 12).replace(/[^\w]/g, "");
    if (type === "formula") plan.expression = str(spec.expression, 2000).replace(/^=\s*/, "");
    if (type === "relation") {
      plan.config.limit = spec.single === true ? "single" : "multiple";
      plan.relation = {
        target: str(spec.target, 64),
        twoWay: spec.two_way === true,
        given: typeof spec.two_way === "boolean",
        reverseName: str(spec.reverse_name, 100) || undefined,
      };
    }
    if (type === "rollup") {
      const fn = str(spec.function, 30);
      const of = str(spec.of, 100) || null;
      plan.rollup = { via: str(spec.via, 100), of, fn: fn || (of ? "show_original" : "count_all") };
    }
    plans.push(plan);
  });

  // Stand-ins, in the order the real properties will be made: plain ones, relations (and the
  // back-links they bring), formulas, then rollups. Each later kind may read the earlier ones.
  const props: PropertyDTO[] = [...opts.existing];
  const standInFor = (p: PropertyPlan) =>
    standIn(
      p.name,
      p.type,
      { ...p.config, ...(p.relation ? { twoWay: p.relation.twoWay } : {}) },
      p.options,
    );
  for (const p of plans)
    if (!p.relation && p.type !== "formula" && p.type !== "rollup") props.push(standInFor(p));
  for (const p of opts.mirrors ?? []) props.push(p);

  const targets = new Map<string, TargetInfo>();
  const target = async (key: string, twoWay: boolean): Promise<TargetInfo | null> => {
    const cacheKey = `${key}:${twoWay}`;
    if (targets.has(cacheKey)) return targets.get(cacheKey)!;
    try {
      const found = await opts.resolveTarget(key, twoWay);
      targets.set(cacheKey, found);
      return found;
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      problem(`relation target ${q(key)}: ${error.message}`);
      return null;
    }
  };

  for (const p of plans) {
    if (!p.relation) continue;
    const rel = p.relation;
    if (!rel.target) {
      problem(
        `relation ${q(p.name)} needs a target: a database id, or the ref of another database in the build`,
      );
      continue;
    }
    const info = await target(rel.target, false);
    if (!info) continue;
    const self = !!opts.selfKey && info.key === opts.selfKey;
    // Within a build, links go both ways unless the model says otherwise.
    if (!rel.given && info.local && !self) rel.twoWay = true;
    if (rel.twoWay && self) {
      problem(`relation ${q(p.name)} can’t link a database to itself two-way; make it one-way`);
      continue;
    }
    if (rel.twoWay && !info.local) {
      if (!opts.allowTwoWayExisting) {
        problem(
          `relation ${q(p.name)} to an existing database can’t add a back-link here (that would change ${q(info.title)}); make it one-way, or add the back-link afterwards with add_properties`,
        );
        continue;
      }
      if (!(await target(rel.target, true))) continue;
    }
    p.config.twoWay = rel.twoWay;
    props.push(
      standIn(p.name, "relation", {
        targetDatabaseId: info.key,
        twoWay: rel.twoWay,
        limit: p.config.limit,
      }),
    );
  }

  for (const p of plans) {
    if (p.type !== "formula") continue;
    const expression = p.expression ?? "";
    if (!expression) {
      problem(`formula ${q(p.name)} needs an expression`);
      continue;
    }
    const compiled = compileFormula(expression, propTypeMap(props));
    if (!compiled.ok) {
      problem(
        `formula ${q(p.name)} doesn’t compile: ${compiled.error.message}${
          compiled.error.length
            ? ` (at “${expression.slice(compiled.error.position, compiled.error.position + compiled.error.length).slice(0, 40)}”)`
            : ""
        }. Reference properties as prop("Exact Name"); this database has ${names(props)}`,
      );
      continue;
    }
    p.config.resultType = resultTypeName(compiled.compiled.resultType);
    props.push(standIn(p.name, "formula", { ...p.config, expression }));
  }

  for (const p of plans) {
    if (!p.rollup) continue;
    const { via, of, fn } = p.rollup;
    const relation = findProp(
      props.filter((x) => x.type === "relation"),
      via,
    );
    if (!relation) {
      problem(
        `rollup ${q(p.name)}: via ${q(via)} isn’t a relation property of this database (relations: ${names(props, (x) => x.type === "relation")})`,
      );
      continue;
    }
    if (!(rollupFunctions as string[]).includes(fn)) {
      problem(
        `rollup ${q(p.name)}: unknown function ${q(fn)}. Use one of ${rollupFunctions.join(", ")}`,
      );
      continue;
    }
    const info = await target(String(relation.config.targetDatabaseId ?? ""), false);
    if (!info) continue;
    if (of) {
      const on = findProp(info.props, of);
      if (!on) {
        problem(
          `rollup ${q(p.name)}: ${q(info.title)} has no property ${q(of)} (it has ${names(info.props)})`,
        );
        continue;
      }
      const misfit = rollupFits(fn, on);
      if (misfit) {
        problem(`rollup ${q(p.name)}: ${misfit}`);
        continue;
      }
      p.rollup.of = on.name;
    }
    p.rollup.via = relation.name;
    props.push(standIn(p.name, "rollup", p.config));
  }

  // Types of stand-ins for the computed kinds are added above only when they check out; keep
  // the list in the model's order so later views list columns the way it asked for them.
  return { plans, notes, problems, props };
}

// ---------------------------------------------------------------------------------------------
// Making the properties

type Apply = {
  databaseId: string;
  plans: PropertyPlan[];
  /** Names the database's existing properties took before these were added (for sort order). */
  sortBase?: number;
};

/**
 * Creates the planned properties of one or more databases, in dependency order: plain ones,
 * then relations (with their back-links, renamed as asked), formulas, then rollups. `refs`
 * maps a build's refs to the ids of the databases made for them. Relations and rollups use the
 * property code the app uses, so nothing here is a second way of making them.
 */
export async function applyProperties(
  items: Apply[],
  refs: Map<string, string>,
  actorId: string,
): Promise<Map<string, { name: string; type: string }[]>> {
  const made = new Map<string, { name: string; type: string }[]>(
    items.map((i) => [i.databaseId, []]),
  );
  const note = (databaseId: string, p: { name: string; type: string }) =>
    made.get(databaseId)!.push({ name: p.name, type: p.type });
  const bases = new Map<string, number>();
  for (const item of items) {
    const existing = await loadProperties(item.databaseId);
    bases.set(
      item.databaseId,
      existing.reduce((m, p) => Math.max(m, p.sortIndex), 0),
    );
  }
  const sortIndex = (databaseId: string, p: PropertyPlan) =>
    bases.get(databaseId)! + (p.index + 1) * 1024;
  const idOf = (key: string) => refs.get(key) ?? key;

  // Plain properties.
  for (const item of items)
    for (const p of item.plans) {
      if (p.relation || p.type === "formula" || p.type === "rollup") continue;
      const created = await createProperty({
        databaseId: item.databaseId,
        actorId,
        name: p.name,
        type: p.type,
        config: p.config,
        options: p.options,
        sortIndex: sortIndex(item.databaseId, p),
      });
      if (created.type === "status" && created.options?.length) {
        const first = created.options.find((o) => o.group === "todo") ?? created.options[0]!;
        await updateProperty(created.id, { config: { defaultOptionId: first.id } }, actorId);
      }
      note(item.databaseId, p);
    }

  // Relations, and the back-links they add to the other side.
  for (const item of items)
    for (const p of item.plans) {
      if (!p.relation) continue;
      const created = await createProperty({
        databaseId: item.databaseId,
        actorId,
        name: p.name,
        type: "relation",
        config: {
          ...p.config,
          targetDatabaseId: idOf(p.relation.target),
          twoWay: p.relation.twoWay,
        },
        sortIndex: sortIndex(item.databaseId, p),
      });
      const mirrorId = created.config?.syncedPropertyId;
      if (p.relation.twoWay && p.relation.reverseName && typeof mirrorId === "string")
        await updateProperty(mirrorId, { name: p.relation.reverseName }, actorId);
      note(item.databaseId, p);
    }

  // Formulas, compiled against the properties that now exist.
  for (const item of items)
    for (const p of item.plans) {
      if (p.type !== "formula") continue;
      const own = await loadProperties(item.databaseId);
      const compiled = compileFormula(p.expression ?? "", propTypeMap(own));
      await createProperty({
        databaseId: item.databaseId,
        actorId,
        name: p.name,
        type: "formula",
        config: {
          ...cleanTemplateConfig(p.config),
          expression: p.expression ?? "",
          resultType: compiled.ok ? resultTypeName(compiled.compiled.resultType) : "null",
        },
        sortIndex: sortIndex(item.databaseId, p),
      });
      note(item.databaseId, p);
    }

  // Rollups: one that reads another rollup waits until that one exists.
  let pending = items.flatMap((item) =>
    item.plans.filter((p) => p.rollup).map((p) => ({ item, p })),
  );
  for (let pass = 0; pending.length && pass < 4; pass++) {
    const next: typeof pending = [];
    for (const entry of pending) {
      const { item, p } = entry;
      const own = await loadProperties(item.databaseId);
      const via = findProp(own, p.rollup!.via);
      const targetId = via?.config?.targetDatabaseId as string | undefined;
      const on =
        p.rollup!.of && targetId ? findProp(await loadProperties(targetId), p.rollup!.of) : null;
      if (!via || (p.rollup!.of && !on)) {
        next.push(entry);
        continue;
      }
      await createProperty({
        databaseId: item.databaseId,
        actorId,
        name: p.name,
        type: "rollup",
        config: {
          ...p.config,
          relationPropertyId: via.id,
          targetPropertyId: on?.id ?? null,
          function: p.rollup!.fn,
        },
        sortIndex: sortIndex(item.databaseId, p),
      });
      note(item.databaseId, p);
    }
    pending = next;
  }
  return made;
}

// ---------------------------------------------------------------------------------------------
// Views

export const VIEW_LAYOUTS = [
  "table",
  "board",
  "list",
  "gallery",
  "calendar",
  "timeline",
  "chart",
] as const;
const GROUPABLE = new Set<string>(["select", "status", "multi_select", "person", "checkbox"]);
const CHART_AGGREGATES = ["count_all", "sum", "average", "min", "max", "median"];

/** The JSON schema of one view spec, for `create_database`, `add_view` and builds. */
export const viewSpecItem = {
  type: "object",
  properties: {
    name: { type: "string" },
    layout: { type: "string", enum: [...VIEW_LAYOUTS] },
    group_by: {
      type: "string",
      description: "A select, status, multi_select, person or checkbox property. Boards need one.",
    },
    sorts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          property: { type: "string" },
          direction: { type: "string", enum: ["asc", "desc"] },
        },
        required: ["property"],
      },
    },
    filter: {
      type: "object",
      description:
        'e.g. {"op":"and","conditions":[{"property":"Stage","operator":"is_not","value":"Won"}]}. Operators: is, is_not, contains, does_not_contain, starts_with, is_empty, is_not_empty, equals, greater_than, less_than, is_before, is_after, is_within (dates, with a word like this_week or YYYY-MM-DD), group_is (status). Select and status values are option names; people only “me”.',
    },
    properties: {
      type: "array",
      items: { type: "string" },
      description:
        "Columns shown, in order (the title is always first). Default: all (cards: title).",
    },
    date: { type: "string", description: "calendar, timeline: the date property." },
    chart: {
      type: "object",
      description: "chart: what to plot.",
      properties: {
        type: { type: "string", enum: ["bar", "line", "donut", "number"] },
        x: { type: "string", description: "Property to group by." },
        aggregate: { type: "string", enum: CHART_AGGREGATES },
        of: { type: "string", description: "Property to aggregate (sum, average…)." },
      },
      required: ["x"],
    },
    card_size: {
      type: "string",
      enum: ["small", "medium", "large"],
      description: "board, gallery.",
    },
  },
  required: ["layout"],
};

export type ViewPlan = {
  name: string;
  layout: (typeof VIEW_LAYOUTS)[number];
  options: ViewOptions;
  filter: FilterGroup | null;
  sorts: SortSpec[];
  group: GroupSpec | null;
  /** Property ids shown, title first; null leaves the layout's own default. */
  visible: string[] | null;
};

const layoutName = (layout: string) => layout[0]!.toUpperCase() + layout.slice(1);

/**
 * Checks one view spec against a database's properties and turns it into what `createView` and
 * `updateView` take. Filters and sorts go through `mapViewFilter`, the same mapper the AI filter
 * on a view uses; anything it can’t map is reported rather than quietly dropped.
 */
export function planView(
  raw: unknown,
  props: PropertyDTO[],
  label = "",
): { plan: ViewPlan | null; problems: string[] } {
  const spec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const layout = str(spec.layout, 20) as ViewPlan["layout"];
  const name = str(spec.name, 100) || layoutName(layout || "view");
  const at = `${label}view ${q(name)}: `;
  const problems: string[] = [];
  const bad = (text: string) => problems.push(`${at}${text}`);
  if (!VIEW_LAYOUTS.includes(layout)) {
    bad(`unknown layout ${q(layout)}. Layouts: ${VIEW_LAYOUTS.join(", ")}`);
    return { plan: null, problems };
  }
  const byName = new Map(props.map((p) => [p.name, p]));
  const need = (value: unknown, what: string, ok?: (p: PropertyDTO) => boolean) => {
    const prop = findProp(props, value);
    if (!prop) {
      bad(`${what} ${q(str(value, 80))} isn’t a property (properties: ${names(props)})`);
      return null;
    }
    if (ok && !ok(prop)) {
      bad(`${what} ${q(prop.name)} is ${prop.type}, which can’t be used for that`);
      return null;
    }
    return prop;
  };

  const out: DatabaseTemplateView = { name, layout: layout as DatabaseLayout };
  if (spec.group_by !== undefined && spec.group_by !== null && spec.group_by !== "") {
    const g = need(spec.group_by, "group_by", (p) => GROUPABLE.has(p.type));
    if (g) out.group = { property: g.name };
  } else if (layout === "board") {
    const g = props.find((p) => p.type === "status") ?? props.find((p) => p.type === "select");
    if (g) out.group = { property: g.name };
    else
      bad("a board needs a select or status property to group by; add one first or name group_by");
  }
  if (layout === "calendar" || layout === "timeline") {
    const d =
      spec.date !== undefined && spec.date !== ""
        ? need(spec.date, "date", (p) => p.type === "date")
        : props.find((p) => p.type === "date");
    if (d) out.date = d.name;
    else if (spec.date === undefined || spec.date === "")
      bad(`a ${layout} needs a date property; add one first or name date`);
  }
  if (layout === "chart") {
    const c = (spec.chart && typeof spec.chart === "object" ? spec.chart : {}) as Record<
      string,
      unknown
    >;
    const x = need(c.x, "chart x", (p) => !["relation", "rollup", "formula"].includes(p.type));
    const aggregate = str(c.aggregate, 20) || "count_all";
    if (!CHART_AGGREGATES.includes(aggregate))
      bad(`chart aggregate ${q(aggregate)} must be one of ${CHART_AGGREGATES.join(", ")}`);
    const of = c.of
      ? need(c.of, "chart of", (p) => p.type === "number" || p.type === "formula")
      : null;
    if (aggregate !== "count_all" && !of && CHART_AGGREGATES.includes(aggregate))
      bad(`chart ${aggregate} needs “of”, a number property`);
    if (x && CHART_AGGREGATES.includes(aggregate))
      out.chart = {
        type: (["bar", "line", "donut", "number"].includes(str(c.type, 10))
          ? str(c.type, 10)
          : "bar") as never,
        x: x.name,
        aggregate: aggregate as never,
        ...(of ? { of: of.name } : {}),
      };
  }
  const size = str(spec.card_size, 10);
  if (
    size &&
    ["small", "medium", "large"].includes(size) &&
    (layout === "board" || layout === "gallery")
  )
    out.options = { cardSize: size as never };

  let visible: string[] | null = null;
  if (Array.isArray(spec.properties)) {
    const shown: PropertyDTO[] = [];
    for (const item of spec.properties) {
      const p = need(item, "column", (x) => x.type !== "title");
      if (p && !shown.includes(p)) shown.push(p);
    }
    out.properties = shown.map((p) => p.name);
  }

  // Filters and sorts: mapped by the same code as the AI filter, and refused if it drops any.
  let filter: FilterGroup | null = null;
  let sorts: SortSpec[] = [];
  const hasFilter = spec.filter && typeof spec.filter === "object";
  const hasSorts = Array.isArray(spec.sorts) && spec.sorts.length > 0;
  if (spec.filter !== undefined && spec.filter !== null && !hasFilter)
    bad("filter must be an object with op and conditions");
  if (hasFilter || hasSorts) {
    const mapped = mapViewFilter(
      {
        filter: hasFilter ? spec.filter : { op: "and", conditions: [] },
        sorts: hasSorts ? spec.sorts : [],
      },
      usableProperties(props),
    );
    for (const skipped of mapped.skipped) bad(skipped.replace(/\.$/, ""));
    if (
      hasSorts &&
      !mapped.skipped.length &&
      mapped.sorts.length < Math.min(3, (spec.sorts as unknown[]).length)
    )
      bad("some sorts repeat a property or name none");
    filter = mapped.filter;
    sorts = mapped.sorts;
  }
  if (problems.length) return { plan: null, problems };

  const cfg = templateViewConfig(out, byName, []);
  visible = out.properties ? cfg.visibleProperties : null;
  return {
    plan: { name, layout, options: cfg.options, filter, sorts, group: cfg.group, visible },
    problems,
  };
}

/** Creates a view from a plan. Returns its id. */
export async function applyView(
  databaseId: string,
  plan: ViewPlan,
  actorId: string,
  isDefault = false,
): Promise<string> {
  const created = await createView({
    databaseId,
    layout: plan.layout,
    name: plan.name,
    actorId,
    options: plan.options,
    isDefault,
  });
  await updateView(
    created.id,
    {
      ...(plan.filter ? { filter: plan.filter } : {}),
      ...(plan.sorts.length ? { sorts: plan.sorts } : {}),
      ...(plan.group ? { group: plan.group } : {}),
      ...(plan.visible ? { visibleProperties: plan.visible } : {}),
    },
    actorId,
  );
  return created.id;
}

/**
 * Replaces a new database's placeholder table with the views asked for, the first becoming its
 * default. Each is planned again against the real properties (the names are the same, so it
 * cannot fail where the earlier check passed).
 */
export async function applyViews(
  databaseId: string,
  placeholderViewId: string,
  specs: unknown[],
  actorId: string,
): Promise<number> {
  const props = await loadProperties(databaseId);
  const plans = specs.map((s) => planView(s, props).plan).filter((p): p is ViewPlan => p !== null);
  if (!plans.length) return 0;
  let first = true;
  for (const plan of plans) {
    await applyView(databaseId, plan, actorId, first);
    first = false;
  }
  await deleteView(placeholderViewId, actorId);
  return plans.length;
}

// ---------------------------------------------------------------------------------------------
// Rows

/** A relation cell as the model gave it: titles (or ids) to be looked up in the related database. */
export type RelationCell = { prop: PropertyDTO; tokens: string[] };

/** Splits a relation value: a list of titles, or text with titles separated by “|” (or commas). */
export function relationTokens(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw.map((x) => String(x ?? ""))
    : raw == null
      ? []
      : [String(raw)];
  return items
    .flatMap((s) => (Array.isArray(raw) || !s.includes("|") ? [s] : s.split("|")))
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 50);
}

/**
 * Turns `{ "Status": "Done", "Due": "2026-12-01" }` into stored values, by property name.
 * Relation cells aren't resolved here (that needs the related rows): they come back as
 * `relations`, for the caller to look up and add to `values`.
 */
export function valuesFromText(
  props: PropertyDTO[],
  input: unknown,
  /** Workspace members, for person properties (see `peopleIndex`). Without it they can't be set. */
  people?: PeopleIndex,
): {
  values: Record<string, unknown>;
  title: string | null;
  relations: RelationCell[];
  problems: string[];
} {
  const values: Record<string, unknown> = {};
  const problems: string[] = [];
  const relations: RelationCell[] = [];
  let title: string | null = null;
  if (!input || typeof input !== "object") return { values, title, relations, problems };
  for (const [name, raw] of Object.entries(input as Record<string, unknown>)) {
    const prop =
      props.find((p) => p.name.toLowerCase() === name.trim().toLowerCase()) ??
      (name.trim().toLowerCase() === "title" ? props.find((p) => p.type === "title") : undefined);
    if (!prop) {
      problems.push(`no property “${name}”`);
      continue;
    }
    if (prop.type === "relation") {
      relations.push({ prop, tokens: relationTokens(raw) });
      continue;
    }
    const text = Array.isArray(raw) ? raw.map(String).join(", ") : raw == null ? "" : String(raw);
    if (prop.type === "title") {
      title = text.slice(0, 300);
      continue;
    }
    const core = propertyType(prop.type);
    if (core.isComputed) {
      problems.push(`“${prop.name}” is computed`);
      continue;
    }
    if (prop.type === "person") {
      if (!people) {
        problems.push(`can’t set people for ${prop.name} here`);
        continue;
      }
      const found = resolvePeople(people, text);
      problems.push(...found.problems.map((p) => `${prop.name}: ${p}`));
      // A cell where no name resolved is left alone rather than emptied: "Sam" mistyped must
      // not clear who it was assigned to.
      if (found.ids.length || !text.trim()) values[prop.id] = found.ids;
      continue;
    }
    if (prop.type === "multi_select") {
      const wanted = text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      values[prop.id] = wanted.map(
        (n) =>
          prop.options?.find((o) => o.name.toLowerCase() === n.toLowerCase())?.id ?? `new:${n}`,
      );
      continue;
    }
    const parsed = core.parse(text, prop.config, { options: prop.options });
    if (parsed === undefined)
      problems.push(`couldn’t read “${text.slice(0, 40)}” for ${prop.name}`);
    else values[prop.id] = parsed;
  }
  return { values, title, relations, problems };
}

/** Active members of a workspace, for turning names in a row's person cells into user ids. */
export type PeopleIndex = {
  /** The person the run acts for: what "me" means. */
  actorId: string;
  members: { id: string; username: string; name: string | null }[];
};

const MAX_MEMBERS = 5000;

/** Loads the index once per tool call, and only when a person property is involved. */
export async function peopleIndex(
  ctx: Pick<ToolContext, "workspaceId" | "actor">,
): Promise<PeopleIndex> {
  const members = await all<{ id: string; username: string; name: string | null }>(
    `SELECT u.id, u.username, u.global_name AS name FROM workspace_members m
       JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ? AND m.status = 'active' LIMIT ${MAX_MEMBERS}`,
    [ctx.workspaceId],
  );
  return { actorId: ctx.actor.user.id, members };
}

/** The index only if one of these properties is a person property; otherwise no query. */
export const peopleFor = (
  props: PropertyDTO[],
  ctx: Pick<ToolContext, "workspaceId" | "actor">,
): Promise<PeopleIndex | undefined> =>
  props.some((p) => p.type === "person") ? peopleIndex(ctx) : Promise.resolve(undefined);

/**
 * "Sam, @ada, me" → user ids. A name matches a member's display name or handle exactly, ignoring
 * case and accents; a name two members share, or nobody has, is a problem, never a guess.
 */
export function resolvePeople(
  people: PeopleIndex,
  text: string,
): { ids: string[]; problems: string[] } {
  const ids: string[] = [];
  const problems: string[] = [];
  const tokens = text
    .split(/[,;]|\band\b/i)
    .map((t) => t.trim().replace(/^@/, ""))
    .filter(Boolean)
    .slice(0, 20);
  for (const token of tokens) {
    const folded = foldName(token);
    if (folded === "me" || folded === "myself") {
      if (people.members.some((m) => m.id === people.actorId)) ids.push(people.actorId);
      continue;
    }
    const byId = people.members.find((m) => m.id === token);
    const matches = byId
      ? [byId]
      : people.members.filter(
          (m) => foldName(m.username) === folded || (m.name && foldName(m.name) === folded),
        );
    if (matches.length === 1) ids.push(matches[0]!.id);
    else if (matches.length > 1)
      problems.push(
        `more than one member is called “${token}” (${matches
          .slice(0, 4)
          .map((m) => `@${m.username}`)
          .join(", ")}); use their @handle`,
      );
    else problems.push(`no active member called “${token}”`);
  }
  return { ids: [...new Set(ids)], problems };
}

const ULID = /^[0-9A-Z]{26}$/;

type Found = { id: string; title: string };

/** Rows of a database whose title matches one of `tokens` (case-insensitively) or whose id is one. */
async function rowsMatching(databaseId: string, tokens: string[]): Promise<Found[]> {
  const found = new Map<string, Found>();
  // “Acme, Globex” may be one title or two: look for the whole and for the parts.
  const parts = tokens.flatMap((t) => (t.includes(",") ? t.split(",").map((x) => x.trim()) : []));
  const wanted = [...new Set([...tokens, ...parts].filter(Boolean).map((t) => t.toLowerCase()))];
  const ids = [...new Set(tokens.filter((t) => ULID.test(t)))];
  for (let i = 0; i < wanted.length; i += 40) {
    const slice = wanted.slice(i, i + 40);
    for (const row of await all<Found>(
      `SELECT id, title FROM pages WHERE database_id = ? AND archived = 0
         AND COALESCE(json_extract(properties_cache_json, '$.__is_template'), 0) != 1
         AND lower(title) IN (${slice.map(() => "?").join(",")})`,
      [databaseId, ...slice],
    ))
      found.set(row.id, row);
  }
  for (let i = 0; i < ids.length; i += 40) {
    const slice = ids.slice(i, i + 40);
    for (const row of await all<Found>(
      `SELECT id, title FROM pages WHERE database_id = ? AND archived = 0 AND id IN (${slice.map(() => "?").join(",")})`,
      [databaseId, ...slice],
    ))
      found.set(row.id, row);
  }
  return [...found.values()];
}

/** Picks the rows `tokens` name out of `candidates`: by id, else by exact title. */
export function pickRows(
  tokens: string[],
  candidates: Found[],
  databaseTitle: string,
  limit: "single" | "multiple",
): { ids: string[]; problems: string[] } {
  const ids: string[] = [];
  const problems: string[] = [];
  const byTitle = (t: string) => candidates.filter((c) => foldName(c.title) === foldName(t));
  const take = (token: string): string[] => {
    if (ULID.test(token) && candidates.some((c) => c.id === token)) return [token];
    const hits = byTitle(token);
    if (hits.length === 1) return [hits[0]!.id];
    if (hits.length > 1) {
      problems.push(
        `${q(token)} matches ${hits.length} rows in ${q(databaseTitle)}; give a row id (${hits
          .slice(0, 4)
          .map((h) => h.id)
          .join(", ")})`,
      );
      return [];
    }
    return [];
  };
  for (const token of tokens) {
    let got = take(token);
    // “Acme, Inc.” is one title; “Acme, Globex” is two. Try the whole text first.
    if (!got.length && !problems.length && token.includes(",") && !byTitle(token).length) {
      const parts = token
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const resolved = parts.map(take);
      if (resolved.every((r) => r.length)) got = resolved.flat();
    }
    if (!got.length && !problems.some((p) => p.startsWith(q(token))))
      problems.push(`no row ${q(token)} in ${q(databaseTitle)}`);
    ids.push(...got);
  }
  const unique = [...new Set(ids)];
  if (limit === "single" && unique.length > 1) {
    problems.push(
      `only one row can be linked here; kept ${q(candidates.find((c) => c.id === unique[0])?.title ?? "the first")}`,
    );
    return { ids: unique.slice(0, 1), problems };
  }
  return { ids: unique, problems };
}

/**
 * The rows a relation cell names, in the (existing) database the relation points at. That
 * database must be one the person may open (edit, for a two-way relation, which writes the
 * back-link) and the run may reach, and so must each row linked.
 */
export async function lookupLinkedRows(
  ctx: ToolContext,
  prop: PropertyDTO,
  tokens: string[],
): Promise<{ ids: string[]; problems: string[] }> {
  const targetId = prop.config?.targetDatabaseId;
  if (typeof targetId !== "string" || !targetId)
    return { ids: [], problems: [`${q(prop.name)} isn’t linked to a database`] };
  let targetTitle = "the related database";
  try {
    const { page } = await requirePageAccess(ctx, targetId, prop.config?.twoWay ? "edit" : "view");
    targetTitle = page.title;
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return { ids: [], problems: [`${prop.name}: ${error.message}`] };
  }
  const candidates = await rowsMatching(targetId, tokens);
  const visible = await filterVisiblePageIds(
    ctx.actor.user,
    candidates.map((c) => c.id),
  );
  const reachable: Found[] = [];
  for (const c of candidates)
    if (visible.has(c.id) && (await canReachPage(ctx, c.id))) reachable.push(c);
  const picked = pickRows(
    tokens,
    reachable,
    targetTitle,
    prop.config?.limit === "single" ? "single" : "multiple",
  );
  return { ids: picked.ids, problems: picked.problems.map((p) => `${prop.name}: ${p}`) };
}

/** Looks up relation cells for rows of an existing database, and checks the links may be made. */
export async function resolveRelationCells(
  ctx: ToolContext,
  cells: RelationCell[],
  link: { databaseId: string; props: Map<string, PropertyDTO>; rowId?: string },
): Promise<{ values: Record<string, unknown>; problems: string[] }> {
  const values: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const { prop, tokens } of cells) {
    if (!tokens.length) {
      values[prop.id] = [];
      continue;
    }
    const found = await lookupLinkedRows(ctx, prop, tokens);
    problems.push(...found.problems);
    if (!found.ids.length) continue;
    try {
      await requireLinkedValues(
        ctx.actor.user,
        link.databaseId,
        { [prop.id]: found.ids },
        link.rowId ? [link.rowId] : [],
        link.props,
      );
    } catch (error) {
      problems.push(`${prop.name}: ${(error as Error).message}`);
      continue;
    }
    values[prop.id] = found.ids;
  }
  return { values, problems };
}
