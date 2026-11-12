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
  weekStart?: 0 | 1;
  aliasFor(propertyId: string): string;
};

export type CompiledFilter = {
  sql: SqlFragment | null;
  jsOnly: FilterCondition[];
  residual: FilterGroup | FilterCondition | null;
};

type Part = { sql: SqlFragment | null; residual: FilterGroup | FilterCondition | null };

const VALUELESS = new Set(["is_empty", "is_not_empty"]);

/**
 * A rule still waiting for its value ("Name is …") filters nothing, as in Notion, so adding a
 * filter never empties the view before the user has typed anything.
 */
export function isPendingCondition(condition: FilterCondition): boolean {
  if (VALUELESS.has(condition.operator)) return false;
  const value = condition.value as unknown;
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && !value.trim()) ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** The filter as it narrows rows: rules still waiting for a value, and empty groups, dropped. */
export function activeFilter(node: FilterGroup | null | undefined): FilterGroup | null {
  if (!node) return null;
  const conditions = node.conditions.flatMap((c): (FilterGroup | FilterCondition)[] => {
    if (!isGroup(c)) return isPendingCondition(c) ? [] : [c];
    const inner = activeFilter(c);
    return inner ? [inner] : [];
  });
  return conditions.length ? { ...node, conditions } : null;
}

function compileNode(node: FilterGroup | FilterCondition, env: FilterEnv, depth: number): Part {
  if (depth > MAX_FILTER_DEPTH) return { sql: null, residual: null };

  if (isGroup(node)) {
    const conditions = node.conditions.filter((c) => isGroup(c) || !isPendingCondition(c));
    if (!conditions.length) return { sql: null, residual: null };
    const children = conditions.map((child) => compileNode(child, env, depth + 1));
    if (node.op === "or") {
      if (children.some((c) => !c.sql && !c.residual)) return { sql: null, residual: null };
      if (children.some((c) => c.residual)) return { sql: null, residual: node };
      return {
        sql: {
          sql: `(${children.map((c) => c.sql!.sql).join(" OR ")})`,
          params: children.flatMap((c) => c.sql!.params),
        },
        residual: null,
      };
    }
    const sqlParts = children.map((c) => c.sql).filter((p): p is SqlFragment => !!p);
    const residuals = children
      .map((c) => c.residual)
      .filter((r): r is NonNullable<typeof r> => !!r);
    return {
      sql: sqlParts.length
        ? {
            sql: `(${sqlParts.map((p) => p.sql).join(" AND ")})`,
            params: sqlParts.flatMap((p) => p.params),
          }
        : null,
      residual: residuals.length ? { op: "and", conditions: residuals } : null,
    };
  }

  const prop = env.properties.get(node.property);
  if (!prop || isPendingCondition(node)) return { sql: null, residual: null };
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
    weekStart: env.weekStart,
  };
  const frag = core.compile(ctx);
  if (!frag) return { sql: null, residual: node };
  return {
    sql: { sql: `(${ctx.alias}.page_id IS NOT NULL OR 1) AND ${frag.sql}`, params: frag.params },
    residual: null,
  };
}

export function compileFilter(
  node: FilterGroup | FilterCondition | null | undefined,
  env: FilterEnv,
  depth = 0,
): CompiledFilter {
  if (!node) return { sql: null, jsOnly: [], residual: null };
  const part = compileNode(node, env, depth);
  return {
    sql: part.sql,
    jsOnly: part.residual ? collectConditions(part.residual) : [],
    residual: part.residual,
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
    const conditions = node.conditions.filter((c) => isGroup(c) || !isPendingCondition(c));
    if (!conditions.length) return true;
    return node.op === "or"
      ? conditions.some((c) => evaluateFilter(row, c, env, depth + 1))
      : conditions.every((c) => evaluateFilter(row, c, env, depth + 1));
  }
  const prop = env.properties.get(node.property);
  if (!prop || isPendingCondition(node)) return true;
  const core = propertyType(prop.type);
  const ctx: EvalCtx = {
    operator: node.operator as FilterOperator,
    operand: node.value,
    config: prop.config,
    options: prop.options,
    now: env.now,
    userId: env.userId,
    timezone: env.timezone,
    weekStart: env.weekStart,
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
