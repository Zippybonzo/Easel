import { propertyType } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO, RowDTO } from "@/database/types";
import { inlineToPlain } from "@/lib/rich-text";
import {
  type CompiledFormula,
  type FType,
  type FValue,
  compileFormula,
  runFormula,
} from "../formulas";
import { propTypeMap, toFormulaValue } from "../formulas/bridge";
import {
  EMPTY,
  LIST_TYPES,
  type Portable,
  TEXT_TYPES,
  UNWRITABLE_TYPES,
  fromFormula,
  fromProperty,
  isEmptyPortable,
  listOf,
  numberOf,
  sameValue,
  textOf,
  toProperty,
} from "./coerce";
import { KeyIndex, keysMatch, keysOf } from "./keys";
import type {
  Assignment,
  CombineMode,
  KeyRef,
  OperationSpec,
  PreviewResult,
  PreviewRow,
  PreviewStatus,
  PreviewTotals,
} from "./spec";

export const MATCH_PREFIX = "Match.";
export const SAMPLE_SIZE = 50;
const KEY_TYPES = new Set(["title", "text", "number", "url", "email", "phone", "select"]);

export type Side = {
  databaseId: string;
  title?: string;
  props: Map<string, PropertyDTO>;
  rows: RowDTO[];
  lookup: LookupCtx;
};

export type RowPlan = {
  row: RowDTO;
  status: PreviewStatus;
  matches: RowDTO[];
  patch: Record<string, unknown>;
  before: Record<string, unknown>;
  createKey?: string;
};

export type Plan = {
  rows: RowPlan[];
  creates: { key: string; label: string; values: Record<string, unknown> }[];
  warnings: string[];
  totals: PreviewTotals;
};

export function formulaTypes(
  target: Map<string, PropertyDTO>,
  source: Map<string, PropertyDTO> | null,
): Map<string, FType> {
  const out = propTypeMap([...target.values()]);
  if (source)
    for (const [name, type] of propTypeMap([...source.values()]))
      out.set(`${MATCH_PREFIX}${name}`, type);
  return out;
}

export function writableProperty(prop: PropertyDTO | undefined): boolean {
  return !!prop && !UNWRITABLE_TYPES.has(prop.type);
}

export function defaultCombine(prop: PropertyDTO, assignment: Assignment): CombineMode {
  if (assignment.value.kind === "link") return "all";
  if (LIST_TYPES.has(prop.type)) return "all";
  if (prop.type === "number") return assignment.value.kind === "source" ? "sum" : "first";
  if (prop.type === "date") return "max";
  if (prop.type === "title" || prop.type === "text") return "concat";
  return "first";
}

/** Everything that is wrong with a spec against the two databases' current properties. */
export function checkSpec(
  spec: OperationSpec,
  target: Map<string, PropertyDTO>,
  source: Map<string, PropertyDTO> | null,
): string[] {
  const errors: string[] = [];
  const keyError = (ref: KeyRef, props: Map<string, PropertyDTO>, side: string) => {
    if (ref.kind === "property") {
      if (!props.has(ref.propertyId))
        errors.push(`A match condition refers to a ${side} property that no longer exists`);
      return;
    }
    const compiled = compileFormula(ref.expression, propTypeMap([...props.values()]));
    if (!compiled.ok) errors.push(`Match formula: ${compiled.error.message}`);
  };

  if (spec.source) {
    if (!source) errors.push("The database to match against no longer exists");
    else {
      const join = spec.source.join;
      if (join.kind === "relation") {
        const rel = target.get(join.propertyId);
        if (rel?.type !== "relation" || rel.config?.targetDatabaseId !== spec.source.databaseId)
          errors.push("Choose a relation that points at the database you are matching against");
      } else
        for (const condition of join.conditions) {
          keyError(condition.target, target, "target");
          keyError(condition.source, source, "source");
        }
      if (spec.source.createMissing) {
        const first = join.kind === "match" ? join.conditions[0] : null;
        const key = first?.source.kind === "property" ? source.get(first.source.propertyId) : null;
        if (!first || join.kind !== "match" || join.conditions.length !== 1 || !key)
          errors.push("Missing rows can only be created when matching on a single property");
        else if (!KEY_TYPES.has(key.type))
          errors.push(`New rows cannot be created from a ${propertyType(key.type).label} property`);
      }
    }
  }

  const types = formulaTypes(target, source);
  for (const a of spec.assignments) {
    const prop = target.get(a.propertyId);
    if (!prop) {
      errors.push("A property to set no longer exists");
      continue;
    }
    if (!writableProperty(prop)) {
      errors.push(`${prop.name} is calculated and cannot be set`);
      continue;
    }
    if (a.write === "append" && !LIST_TYPES.has(prop.type))
      errors.push(
        `${prop.name}: only relation, multi-select and person properties can be added to`,
      );
    const v = a.value;
    if (v.kind === "source") {
      const from = source?.get(v.propertyId);
      if (!from) errors.push(`${prop.name}: the source property no longer exists`);
      else if (
        prop.type === "relation" &&
        !(
          from.type === "relation" &&
          from.config?.targetDatabaseId === prop.config?.targetDatabaseId
        )
      )
        errors.push(
          `${prop.name}: copy from a relation to the same database, or link to the match`,
        );
    } else if (v.kind === "target") {
      if (!target.has(v.propertyId))
        errors.push(`${prop.name}: the property to copy no longer exists`);
    } else if (v.kind === "link") {
      if (prop.type !== "relation" || prop.config?.targetDatabaseId !== spec.source?.databaseId)
        errors.push(`${prop.name} must be a relation to the database you are matching against`);
    } else if (v.kind === "replace") {
      if (!TEXT_TYPES.has(prop.type)) errors.push(`${prop.name}: find and replace works on text`);
    } else if (v.kind === "formula") {
      const compiled = compileFormula(v.expression, types);
      if (!compiled.ok) errors.push(`${prop.name}: ${compiled.error.message}`);
    } else if (v.kind === "constant") {
      const checked = propertyType(prop.type).validate(v.value, prop.config);
      if (!checked.ok) errors.push(`${prop.name}: ${checked.error}`);
    }
  }
  return errors;
}

type Compiled = Map<string, CompiledFormula>;

function compileAll(spec: OperationSpec, target: Side, source: Side | null): Compiled {
  const out: Compiled = new Map();
  const types = formulaTypes(target.props, source?.props ?? null);
  const add = (expression: string, map: Map<string, FType>) => {
    if (out.has(expression)) return;
    const c = compileFormula(expression, map);
    if (c.ok) out.set(expression, c.compiled);
  };
  for (const a of spec.assignments) if (a.value.kind === "formula") add(a.value.expression, types);
  if (spec.source?.join.kind === "match")
    for (const c of spec.source.join.conditions) {
      if (c.target.kind === "formula")
        add(c.target.expression, propTypeMap([...target.props.values()]));
      if (c.source.kind === "formula" && source)
        add(c.source.expression, propTypeMap([...source.props.values()]));
    }
  return out;
}

function formulaEnv(side: Side, row: RowDTO | null, prefix = "", into = new Map<string, FValue>()) {
  for (const prop of side.props.values())
    into.set(
      `${prefix}${prop.name}`,
      row ? toFormulaValue(prop, row.values[prop.id], side.lookup) : null,
    );
  return into;
}

function evaluate(
  compiled: CompiledFormula | undefined,
  env: Map<string, FValue>,
  pageId: string,
  now: Date,
): Portable {
  if (!compiled) return EMPTY;
  const result = runFormula(compiled, { props: env, pageId, now });
  return result.ok ? fromFormula(result.value) : EMPTY;
}

function keyPortable(
  ref: KeyRef,
  side: Side,
  row: RowDTO,
  compiled: Compiled,
  now: Date,
): Portable {
  if (ref.kind === "property") {
    const prop = side.props.get(ref.propertyId);
    return prop ? fromProperty(prop, row.values[prop.id], side.lookup) : EMPTY;
  }
  return evaluate(compiled.get(ref.expression), formulaEnv(side, row), row.id, now);
}

export function combine(values: Portable[], mode: CombineMode): Portable {
  const present = values.filter((v) => !isEmptyPortable(v));
  if (mode === "count") return { t: "number", n: present.length };
  if (!present.length) return EMPTY;
  if (present.length === 1 && mode !== "concat") return present[0]!;
  switch (mode) {
    case "first":
      return present[0]!;
    case "sum": {
      const nums = present.map(numberOf).filter((n): n is number => n !== null);
      return nums.length ? { t: "number", n: nums.reduce((a, b) => a + b, 0) } : EMPTY;
    }
    case "min":
    case "max": {
      const pick = (a: number, b: number) => (mode === "min" ? a < b : a > b);
      if (present.every((v) => v.t === "date")) {
        let best = present[0] as Extract<Portable, { t: "date" }>;
        for (const v of present as Extract<Portable, { t: "date" }>[])
          if (pick(new Date(v.start).getTime(), new Date(best.start).getTime())) best = v;
        return best;
      }
      const nums = present.map(numberOf).filter((n): n is number => n !== null);
      if (!nums.length) return EMPTY;
      return { t: "number", n: nums.reduce((a, b) => (pick(b, a) ? b : a)) };
    }
    case "concat": {
      const texts = [...new Set(present.map(textOf).filter(Boolean))];
      return texts.length ? { t: "text", text: texts.join(", ") } : EMPTY;
    }
    case "all": {
      const kind = present[0]!.t;
      if (kind === "pages" && present.every((v) => v.t === "pages")) {
        const ids: string[] = [];
        const titles: string[] = [];
        for (const v of present as Extract<Portable, { t: "pages" }>[])
          v.ids.forEach((id, i) => {
            if (ids.includes(id)) return;
            ids.push(id);
            titles.push(v.titles[i] ?? "");
          });
        return { t: "pages", ids, titles, databaseId: (present[0] as any).databaseId ?? null };
      }
      if (kind === "users" && present.every((v) => v.t === "users")) {
        const ids: string[] = [];
        const names: string[] = [];
        for (const v of present as Extract<Portable, { t: "users" }>[])
          v.ids.forEach((id, i) => {
            if (ids.includes(id)) return;
            ids.push(id);
            names.push(v.names[i] ?? "");
          });
        return { t: "users", ids, names };
      }
      return { t: "names", names: [...new Set(present.flatMap(listOf).filter(Boolean))] };
    }
  }
}

function replaceIn(
  prop: PropertyDTO,
  value: unknown,
  find: string,
  replace: string,
  matchCase: boolean,
) {
  const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "g" : "gi");
  const swap = (s: string) => s.replace(pattern, () => replace);
  if (prop.type === "title" || prop.type === "text") {
    if (!Array.isArray(value)) return value;
    const runs = value.map((node: any) =>
      node && typeof node.text === "string"
        ? { ...node, text: swap(node.text) }
        : node && Array.isArray(node.content)
          ? {
              ...node,
              content: node.content.map((c: any) =>
                typeof c?.text === "string" ? { ...c, text: swap(c.text) } : c,
              ),
            }
          : node,
    );
    if (inlineToPlain(runs) === inlineToPlain(value) && pattern.test(inlineToPlain(value)))
      return [{ type: "text", text: swap(inlineToPlain(value)), styles: {} }];
    return runs;
  }
  return typeof value === "string" ? swap(value) : value;
}

function unionList(current: unknown, next: unknown): unknown {
  const a = Array.isArray(current) ? current : [];
  const b = Array.isArray(next) ? next : [];
  return [...new Set([...a, ...b])];
}

type Ctx = {
  spec: OperationSpec;
  target: Side;
  source: Side | null;
  compiled: Compiled;
  now: Date;
  failures: Map<string, number>;
};

function assignmentValue(
  a: Assignment,
  prop: PropertyDTO,
  row: RowDTO,
  matches: RowDTO[],
  ctx: Ctx,
): { ok: true; value: unknown } | { ok: false } {
  const { target, source } = ctx;
  const v = a.value;
  const mode =
    ctx.spec.source?.multiple === "combine" ? (a.combine ?? defaultCombine(prop, a)) : "first";
  let portable: Portable;
  switch (v.kind) {
    case "constant":
      return { ok: true, value: v.value };
    case "clear":
      return { ok: true, value: propertyType(prop.type).empty() };
    case "replace":
      return {
        ok: true,
        value: replaceIn(prop, row.values[prop.id], v.find, v.replace, !!v.matchCase),
      };
    case "target": {
      const from = target.props.get(v.propertyId);
      portable = from ? fromProperty(from, row.values[from.id], target.lookup) : EMPTY;
      break;
    }
    case "source": {
      const from = source?.props.get(v.propertyId);
      portable = from
        ? combine(
            matches.map((m) => fromProperty(from, m.values[from.id], source!.lookup)),
            mode,
          )
        : EMPTY;
      break;
    }
    case "link": {
      const picked = mode === "first" ? matches.slice(0, 1) : matches;
      portable = picked.length
        ? {
            t: "pages",
            ids: picked.map((m) => m.id),
            titles: picked.map((m) => m.title),
            databaseId: source?.databaseId ?? null,
          }
        : EMPTY;
      if (mode === "count") portable = { t: "number", n: picked.length };
      break;
    }
    case "formula": {
      const compiled = ctx.compiled.get(v.expression);
      const base = formulaEnv(target, row);
      const runs = source
        ? matches.map((m) =>
            evaluate(compiled, formulaEnv(source, m, MATCH_PREFIX, new Map(base)), row.id, ctx.now),
          )
        : [evaluate(compiled, base, row.id, ctx.now)];
      portable = combine(runs, mode);
      break;
    }
  }
  const converted = toProperty(portable, prop, {
    ...target.lookup,
    users: target.lookup.users ?? source?.lookup.users,
  });
  if (!converted.ok) {
    ctx.failures.set(prop.id, (ctx.failures.get(prop.id) ?? 0) + 1);
    return { ok: false };
  }
  return converted;
}

function findMatches(
  ctx: Ctx,
  index: { keys: string[][]; lookup: KeyIndex } | null,
  row: RowDTO,
): RowDTO[] {
  const { spec, target, source } = ctx;
  if (!spec.source || !source) return [];
  const join = spec.source.join;
  if (join.kind === "relation") {
    const ids = Array.isArray(row.values[join.propertyId])
      ? (row.values[join.propertyId] as string[])
      : [];
    const byId = new Map(source.rows.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter((r): r is RowDTO => !!r);
  }
  if (!index) return [];
  const targetKeys = join.conditions.map((c) =>
    keysOf(keyPortable(c.target, target, row, ctx.compiled, ctx.now), c.mode),
  );
  const candidates = index.lookup.find(targetKeys[0]!);
  return candidates
    .filter((i) =>
      join.conditions.every(
        (c, ci) => ci === 0 || keysMatch(targetKeys[ci]!, sourceKeys(ctx, index, i, ci), c.mode),
      ),
    )
    .map((i) => source.rows[i]!)
    .filter((m) => m.id !== row.id || spec.source!.databaseId !== spec.databaseId);
}

const sourceKeyCache = new WeakMap<object, Map<string, string[]>>();

function sourceKeys(ctx: Ctx, index: { keys: string[][] }, i: number, ci: number): string[] {
  if (ci === 0) return index.keys[i]!;
  let cache = sourceKeyCache.get(index);
  if (!cache) {
    cache = new Map();
    sourceKeyCache.set(index, cache);
  }
  const key = `${i}:${ci}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const join = ctx.spec.source!.join;
  if (join.kind !== "match") return [];
  const c = join.conditions[ci]!;
  const keys = keysOf(
    keyPortable(c.source, ctx.source!, ctx.source!.rows[i]!, ctx.compiled, ctx.now),
    c.mode,
  );
  cache.set(key, keys);
  return keys;
}

export function planOperation(input: {
  spec: OperationSpec;
  target: Side;
  source: Side | null;
  now?: Date;
  pageIds?: Set<string>;
}): Plan {
  const { spec, target, source } = input;
  const ctx: Ctx = {
    spec,
    target,
    source,
    compiled: compileAll(spec, target, source),
    now: input.now ?? new Date(),
    failures: new Map(),
  };

  const join = spec.source?.join;
  let index: { keys: string[][]; lookup: KeyIndex } | null = null;
  if (source && join?.kind === "match") {
    const first = join.conditions[0]!;
    const keys = source.rows.map((r) =>
      keysOf(keyPortable(first.source, source, r, ctx.compiled, ctx.now), first.mode),
    );
    index = { keys, lookup: new KeyIndex(keys, first.mode) };
  }

  const creates = new Map<string, Plan["creates"][number]>();
  const createProp =
    spec.source?.createMissing &&
    join?.kind === "match" &&
    join.conditions[0]!.source.kind === "property"
      ? source?.props.get(join.conditions[0]!.source.propertyId)
      : undefined;

  const totals: PreviewTotals = {
    rows: 0,
    matched: 0,
    unmatched: 0,
    ambiguous: 0,
    changed: 0,
    cells: 0,
    creates: 0,
    same: 0,
    skipped: 0,
    linkingNew: 0,
  };
  const rows: RowPlan[] = [];
  const targetRows = input.pageIds
    ? target.rows.filter((r) => input.pageIds!.has(r.id))
    : target.rows;

  for (const row of targetRows) {
    totals.rows++;
    let matches: RowDTO[] = [];
    if (spec.source) {
      matches = findMatches(ctx, index, row);
      if (!matches.length) {
        totals.unmatched++;
        if (createProp && join?.kind === "match") {
          const condition = join.conditions[0]!;
          const portable = keyPortable(condition.target, target, row, ctx.compiled, ctx.now);
          const keys = keysOf(portable, condition.mode);
          const text = textOf(portable).trim().replace(/\s+/g, " ");
          if (keys.length === 1 && text) {
            const converted = toProperty({ t: "text", text }, createProp, source?.lookup);
            if (converted.ok) {
              if (!creates.has(keys[0]!))
                creates.set(keys[0]!, {
                  key: keys[0]!,
                  label: text,
                  values: { [createProp.id]: converted.value },
                });
              totals.linkingNew++;
              rows.push({
                row,
                status: "create",
                matches,
                patch: {},
                before: {},
                createKey: keys[0],
              });
              continue;
            }
          }
        }
        rows.push({ row, status: "unmatched", matches, patch: {}, before: {} });
        continue;
      }
      totals.matched++;
      if (matches.length > 1) {
        totals.ambiguous++;
        if (spec.source.multiple === "skip") {
          totals.skipped++;
          rows.push({ row, status: "ambiguous", matches, patch: {}, before: {} });
          continue;
        }
      }
    }
    const used = spec.source?.multiple === "first" ? matches.slice(0, 1) : matches;
    if (!spec.source) totals.matched++;

    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    for (const a of spec.assignments) {
      const prop = target.props.get(a.propertyId);
      if (!prop || !writableProperty(prop)) continue;
      const core = propertyType(prop.type);
      const current = row.values[prop.id] ?? core.empty();
      if (a.write === "fill_empty" && !core.isEmpty(current as never, prop.config)) continue;
      const computed = assignmentValue(a, prop, row, used, ctx);
      if (!computed.ok) continue;
      const raw = a.write === "append" ? unionList(current, computed.value) : computed.value;
      const next = core.validate(raw, prop.config);
      if (!next.ok) {
        ctx.failures.set(prop.id, (ctx.failures.get(prop.id) ?? 0) + 1);
        continue;
      }
      const was = core.validate(current, prop.config);
      if (sameValue(was.ok ? was.value : current, next.value)) continue;
      patch[prop.id] = next.value;
      before[prop.id] = current;
    }
    const changed = Object.keys(patch).length > 0;
    if (changed) {
      totals.changed++;
      totals.cells += Object.keys(patch).length;
    } else totals.same++;
    rows.push({ row, status: changed ? "change" : "same", matches, patch, before });
  }

  totals.creates = creates.size;
  const warnings: string[] = [];
  for (const [propId, count] of ctx.failures) {
    const prop = target.props.get(propId);
    warnings.push(
      `${count.toLocaleString("en-GB")} ${count === 1 ? "value" : "values"} could not be converted to ${prop ? `${prop.name} (${propertyType(prop.type).label})` : "the property"} and will be left as they are`,
    );
  }
  return { rows, creates: [...creates.values()], warnings, totals };
}

const STATUS_ORDER: Record<PreviewStatus, number> = {
  change: 0,
  create: 1,
  ambiguous: 2,
  unmatched: 3,
  same: 4,
};

export function displayValue(prop: PropertyDTO, value: unknown, lookup: LookupCtx): string {
  if (value === undefined || value === null) return "";
  const core = propertyType(prop.type);
  const named = (raw: unknown) =>
    typeof raw === "string" && raw.startsWith("new:") ? raw.slice(4) : null;
  if (prop.type === "select" || prop.type === "status") {
    const fresh = named(value);
    if (fresh) return fresh;
  }
  if (prop.type === "multi_select" && Array.isArray(value))
    return value
      .map((v) => named(v) ?? prop.options?.find((o) => o.id === v)?.name ?? "")
      .filter(Boolean)
      .join(", ");
  try {
    return core.toText(value as never, prop.config, { ...lookup, options: prop.options });
  } catch {
    return "";
  }
}

export function previewOf(
  plan: Plan,
  target: Side,
  source: Side | null,
  spec: OperationSpec,
): PreviewResult {
  const pages = new Map(target.lookup.pages ?? []);
  for (const r of source?.rows ?? []) pages.set(r.id, { id: r.id, title: r.title || "Untitled" });
  for (const r of target.rows) pages.set(r.id, { id: r.id, title: r.title || "Untitled" });
  const lookup: LookupCtx = { ...target.lookup, pages };
  const linkProps = spec.assignments
    .filter((a) => a.value.kind === "link")
    .map((a) => a.propertyId);

  const taken = new Map<PreviewStatus, number>();
  const sample: PreviewRow[] = [...plan.rows]
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
    .filter((p) => {
      const group = p.status === "create" ? "change" : p.status;
      const n = taken.get(group) ?? 0;
      taken.set(group, n + 1);
      return n < SAMPLE_SIZE;
    })
    .map((p) => ({
      pageId: p.row.id,
      title: p.row.title || "Untitled",
      status: p.status,
      matches: p.matches.slice(0, 5).map((m) => ({ id: m.id, title: m.title || "Untitled" })),
      cells:
        p.status === "create"
          ? linkProps.map((propertyId) => {
              const prop = target.props.get(propertyId)!;
              return {
                propertyId,
                before: displayValue(prop, p.row.values[propertyId], lookup),
                after: plan.creates.find((c) => c.key === p.createKey)?.label ?? "",
              };
            })
          : Object.keys(p.patch).map((propertyId) => {
              const prop = target.props.get(propertyId)!;
              return {
                propertyId,
                before: displayValue(prop, p.before[propertyId], lookup),
                after: displayValue(prop, p.patch[propertyId], lookup),
              };
            }),
    }));
  return { totals: plan.totals, sample, warnings: plan.warnings };
}
