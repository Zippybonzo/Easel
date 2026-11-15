import {
  type FValue,
  compileFormula,
  isPage,
  isStyled,
  isUser,
  resultTypeName,
  runFormula,
} from "../../../formulas";
import type { AgentTool } from "../types";
import { ToolError } from "./access";

/**
 * Exact arithmetic for a model that is poor at it. `calculate` runs an expression through
 * Easel's own formula engine (the one behind formula properties), with no properties to read,
 * so what it computes is what a formula in a database would compute. It touches nothing in the
 * workspace: no pages, no people, no network.
 */

const MAX_EXPRESSION = 2000;
const MAX_OUTPUT = 4000;

/**
 * A number as people write it. The engine works in double precision, so 0.1 + 0.2 is
 * 0.30000000000000004; fifteen significant digits is as far as a double can be trusted, and
 * rounding there gives the figure the person expects without hiding real precision.
 */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Number(n.toPrecision(15));
  if (Object.is(rounded, -0)) return "0";
  return rounded.toString();
}

/** A formula value as text: dates as ISO 8601 (a bare date at midnight UTC), lists as JSON. */
export function formatValue(value: FValue): string {
  if (value === null) return "(empty)";
  if (typeof value === "number") return formatNumber(value);
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "(invalid date)";
    const iso = value.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
  }
  if (Array.isArray(value)) return `[${value.map(formatValue).join(", ")}]`;
  if (isStyled(value)) return value.text;
  if (isUser(value)) return value.name;
  if (isPage(value)) return value.title;
  return String(value);
}

export const calculateTool: AgentTool = {
  name: "calculate",
  description:
    'Evaluates a formula expression exactly: arithmetic (+ - * / % ^), percentages, round(x, 2), sum/mean/median/min/max, dates with dateAdd(d, 5, "days"), dateBetween(a, b, "days"), parseDate("2026-03-01"), today(), formatDate. Dates are UTC. No page properties. Use it for any figure that matters instead of working it out yourself.',
  parameters: {
    type: "object",
    properties: {
      expression: {
        type: "string",
        description:
          'e.g. round(1249.5 * 1.2, 2) or dateBetween(parseDate("2026-12-25"), today(), "days")',
      },
    },
    required: ["expression"],
    additionalProperties: false,
  },
  kind: "read",
  label: (args) => {
    const e =
      typeof args.expression === "string" ? args.expression.replace(/\s+/g, " ").trim() : "";
    return e ? `Calculating ${e.length > 50 ? `${e.slice(0, 49)}…` : e}` : "Calculating";
  },
  async run(args) {
    const expression = typeof args.expression === "string" ? args.expression.trim() : "";
    if (!expression) throw new ToolError("Give an expression to calculate.");
    if (expression.length > MAX_EXPRESSION)
      throw new ToolError(`That expression is too long (limit ${MAX_EXPRESSION} characters).`);
    const compiled = compileFormula(expression, new Map());
    if (!compiled.ok) {
      const { message, position, length } = compiled.error;
      const near = expression.slice(position, position + Math.max(1, length)).slice(0, 40);
      throw new ToolError(
        `Not a valid expression: ${message}${near ? ` (at “${near}”)` : ""}. It can use numbers, text, dates and the functions listed in the tool description; there are no properties.`,
      );
    }
    const out = runFormula(compiled.compiled, { props: new Map(), pageId: "", now: new Date() });
    if (!out.ok) throw new ToolError(`It can’t be calculated: ${out.error.message}.`);
    const { value } = out;
    if (typeof value === "number" && !Number.isFinite(value))
      throw new ToolError(
        "The result isn’t a finite number (check for division by zero or overflow).",
      );
    const text = formatValue(value).slice(0, MAX_OUTPUT);
    const type = resultTypeName(compiled.compiled.resultType);
    return {
      content: `${expression} = ${text}${type === "list" || type === "null" ? "" : ` (${type})`}`,
      detail: text.length > 60 ? `${text.slice(0, 59)}…` : text,
    };
  },
};
