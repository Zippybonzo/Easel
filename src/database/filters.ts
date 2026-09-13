import { propertyType } from "./properties/registry";
import type { CompileCtx, EvalCtx, FilterOperator, SqlFragment } from "./properties/registry.types";
import {
  type FilterCondition,
  type FilterGroup,
  type PropertyDTO,
  type RowDTO,
  isGroup,
} from "./types";

export const MAX_FILTER_DEPTH = 3;

export type FilterEnv = {
  properties: Map<string, PropertyDTO>;
  now: Date;
  userId?: string | null;
  timezone?: string;
  aliasFor(propertyId: string): string;
};

export function compileFilter(
  node: FilterGroup | FilterCondition | null | undefined,
  env: FilterEnv,
  depth = 0,
): { sql: SqlFragment | null; jsOnly: FilterCondition[] } {
  const jsOnly: FilterCondition[] = [];
  if (!node) return { sql: null, jsOnly };
  if (depth > MAX_FILTER_DEPTH) return { sql: null, jsOnly };

  if (isGroup(node)) {
    const parts: SqlFragment[] = [];
    for (const child of node.conditions) {
      const r = compileFilter(child, env, depth + 1);
      if (r.sql) parts.push(r.sql);
      jsOnly.push(...r.jsOnly);
    }
    if (!parts.length) return { sql: null, jsOnly };
    const joiner = node.op === "or" ? " OR " : " AND ";
    if (node.op === "or" && jsOnly.length) return { sql: null, jsOnly: collectConditions(node) };
    return {
      sql: {
        sql: `(${parts.map((p) => p.sql).join(joiner)})`,
        params: parts.flatMap((p) => p.params),
      },
      jsOnly,
    };
  }

  const prop = env.properties.get(node.property);
  if (!prop) return { sql: null, jsOnly };
  const core = propertyType(prop.type);
  const ctx: CompileCtx = {
    alias: env.aliasFor(prop.id),
    operator: node.operator as FilterOperator,
    operand: node.value,
    config: prop.config,
    options: prop.options,
    now: env.now,
    userId: env.userId,
    timezone: env.timezone,
  };
  const frag = core.compile(ctx);
  if (!frag) {
    jsOnly.push(node);
    return { sql: null, jsOnly };
  }
  return {
    sql: { sql: `(${ctx.alias}.page_id IS NOT NULL OR 1) AND ${frag.sql}`, params: frag.params },
    jsOnly,
  };
}

function collectConditions(node: FilterGroup | FilterCondition): FilterCondition[] {
  if (!isGroup(node)) return [node];
  return node.conditions.flatMap(collectConditions);
}

export function evaluateFilter(
  row: RowDTO,
  node: FilterGroup | FilterCondition | null | undefined,
  env: Omit<FilterEnv, "aliasFor">,
  depth = 0,
): boolean {
  if (!node) return true;
  if (depth > MAX_FILTER_DEPTH) return true;
  if (isGroup(node)) {
    if (!node.conditions.length) return true;
    return node.op === "or"
      ? node.conditions.some((c) => evaluateFilter(row, c, env, depth + 1))
      : node.conditions.every((c) => evaluateFilter(row, c, env, depth + 1));
  }
  const prop = env.properties.get(node.property);
  if (!prop) return true;
  const core = propertyType(prop.type);
  const ctx: EvalCtx = {
    operator: node.operator as FilterOperator,
    operand: node.value,
    config: prop.config,
    options: prop.options,
    now: env.now,
    userId: env.userId,
    timezone: env.timezone,
  };
  return core.matches(row.values[prop.id] ?? core.empty(), ctx);
}

export function filterReferencedProperties(
  node: FilterGroup | FilterCondition | null | undefined,
): string[] {
  if (!node) return [];
  if (isGroup(node)) return [...new Set(node.conditions.flatMap(filterReferencedProperties))];
  return [node.property];
}

export function countConditions(node: FilterGroup | FilterCondition | null | undefined): number {
  if (!node) return 0;
  if (isGroup(node)) return node.conditions.reduce((n, c) => n + countConditions(c), 0);
  return 1;
}

export const emptyFilter = (): FilterGroup => ({ op: "and", conditions: [] });

export function addCondition(filter: FilterGroup | null, condition: FilterCondition): FilterGroup {
  const base = filter ?? emptyFilter();
  return { ...base, conditions: [...base.conditions, condition] };
}

export function removeConditionAt(filter: FilterGroup, index: number): FilterGroup {
  return { ...filter, conditions: filter.conditions.filter((_, i) => i !== index) };
}

export function updateConditionAt(
  filter: FilterGroup,
  index: number,
  patch: Partial<FilterCondition>,
): FilterGroup {
  return {
    ...filter,
    conditions: filter.conditions.map((c, i) =>
      i === index && !isGroup(c) ? { ...c, ...patch } : c,
    ),
  };
}
