import { formatOperand } from "@/database/filter-labels";
import { filterOperatorLabels, unaryOperators } from "@/database/properties/registry.types";
import type { FilterCondition, FilterGroup, PropertyDTO } from "@/database/types";
import { isGroup } from "@/database/types";
import type { Assignment, CombineMode, KeyRef, MatchMode, OperationSpec } from "./spec";

type Named = { title: string; properties: PropertyDTO[] };

export const ident = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;

const literal = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "EMPTY";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
};

const COMBINE_SQL: Record<CombineMode, string> = {
  first: "FIRST",
  all: "ALL",
  concat: "JOIN",
  sum: "SUM",
  count: "COUNT",
  min: "MIN",
  max: "MAX",
};

function keyText(ref: KeyRef, db: Named, mode: MatchMode): string {
  const base =
    ref.kind === "formula"
      ? `formula(${ref.expression})`
      : `${ident(db.title || "Untitled")}.${ident(db.properties.find((p) => p.id === ref.propertyId)?.name ?? "?")}`;
  switch (mode) {
    case "ignore_case":
      return `lower(${base})`;
    case "trimmed":
      return `trim(${base})`;
    case "number":
      return `number(${base})`;
    case "date":
      return `date(${base})`;
    default:
      return base;
  }
}

function conditionText(node: FilterCondition | FilterGroup, db: Named): string {
  if (isGroup(node)) {
    const parts = node.conditions.map((c) => conditionText(c, db)).filter(Boolean);
    if (!parts.length) return "";
    return parts.length === 1 ? parts[0]! : `(${parts.join(` ${node.op.toUpperCase()} `)})`;
  }
  const prop = db.properties.find((p) => p.id === node.property);
  if (!prop) return "";
  const label = (filterOperatorLabels as Record<string, string>)[node.operator] ?? node.operator;
  const op = label.toLowerCase();
  if ((unaryOperators as string[]).includes(node.operator))
    return `${ident(db.title || "Untitled")}.${ident(prop.name)} ${op}`;
  const operand = Array.isArray(node.value)
    ? node.value.map((v) => formatOperand(prop, v)).join(", ")
    : formatOperand(prop, node.value);
  return `${ident(db.title || "Untitled")}.${ident(prop.name)} ${op} ${literal(operand)}`;
}

function valueText(
  a: Assignment,
  spec: OperationSpec,
  target: Named,
  source: Named | null,
): string {
  const t = ident(target.title || "Untitled");
  const s = ident(source?.title || "Untitled");
  const propName = (props: PropertyDTO[], id: string) =>
    ident(props.find((p) => p.id === id)?.name ?? "?");
  const combine = (inner: string) =>
    spec.source?.multiple === "combine" && a.combine && a.combine !== "first"
      ? `${COMBINE_SQL[a.combine]}(${inner})`
      : inner;
  const v = a.value;
  switch (v.kind) {
    case "source":
      return combine(`${s}.${propName(source?.properties ?? [], v.propertyId)}`);
    case "target":
      return `${t}.${propName(target.properties, v.propertyId)}`;
    case "link":
      return `LINK(${s})`;
    case "formula":
      return combine(`formula(${v.expression})`);
    case "replace":
      return `replace(${propName(target.properties, a.propertyId)}, ${literal(v.find)}, ${literal(v.replace)}${v.matchCase ? "" : ", IGNORE CASE"})`;
    case "clear":
      return "EMPTY";
    case "constant": {
      const prop = target.properties.find((p) => p.id === a.propertyId);
      if (prop && Array.isArray(v.value) && v.value.every((x) => typeof x === "object"))
        return literal(v.value.map((x: any) => x?.text ?? "").join(""));
      if (prop && ["select", "status"].includes(prop.type))
        return literal(formatOperand(prop, v.value));
      if (prop && Array.isArray(v.value))
        return `(${v.value.map((x) => literal(formatOperand(prop, x))).join(", ")})`;
      if (v.value && typeof v.value === "object" && "start" in (v.value as object))
        return literal((v.value as { start: string }).start.slice(0, 10));
      return literal(v.value);
    }
  }
}

/** A read-only, SQL-flavoured rendering of an operation, for people who think in queries. */
export function operationToQuery(spec: OperationSpec, target: Named, source: Named | null): string {
  const t = ident(target.title || "Untitled");
  const lines: string[] = [`UPDATE ${t}`];
  spec.assignments.forEach((a, i) => {
    const name = ident(target.properties.find((p) => p.id === a.propertyId)?.name ?? "?");
    let value = valueText(a, spec, target, source);
    if (a.write === "append") value = `${name} + ${value}`;
    if (a.write === "fill_empty") value = `COALESCE(${name}, ${value})`;
    lines.push(
      `${i === 0 ? "SET" : "   "} ${name} = ${value}${i < spec.assignments.length - 1 ? "," : ""}`,
    );
  });
  const where: string[] = [];
  if (spec.source && source) {
    const s = ident(source.title || "Untitled");
    lines.push(`FROM ${s}`);
    const join = spec.source.join;
    if (join.kind === "relation")
      where.push(
        `${s}.id IN ${t}.${ident(target.properties.find((p) => p.id === join.propertyId)?.name ?? "?")}`,
      );
    else
      for (const c of join.conditions) {
        const left = keyText(c.target, target, c.mode);
        const right = keyText(c.source, source, c.mode);
        where.push(c.mode === "contains" ? `${left} CONTAINS ${right}` : `${left} = ${right}`);
      }
    const sourceFilter = spec.source.filter ? conditionText(spec.source.filter, source) : "";
    if (sourceFilter) where.push(sourceFilter);
  }
  const targetFilter = spec.filter ? conditionText(spec.filter, target) : "";
  if (targetFilter) where.push(targetFilter);
  where.forEach((w, i) => lines.push(`${i === 0 ? "WHERE" : "  AND"} ${w}`));
  if (spec.source) {
    lines.push(
      spec.source.multiple === "skip"
        ? "ON MANY MATCHES SKIP"
        : spec.source.multiple === "combine"
          ? "ON MANY MATCHES COMBINE"
          : "ON MANY MATCHES TAKE FIRST",
    );
    if (spec.source.createMissing && source)
      lines.push(`INSERT MISSING INTO ${ident(source.title || "Untitled")}`);
  }
  return lines.join("\n");
}
