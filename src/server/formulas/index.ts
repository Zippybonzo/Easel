import type { Node } from "./ast";
import { evaluate } from "./evaluate";
import { FUNCTIONS, functionNames } from "./functions";
import { parseFormula } from "./parser";
import { FormulaSyntaxError } from "./tokenizer";
import { referencedProps, typecheck, usesTime } from "./typecheck";
import { type FType, type FValue, FormulaRuntimeError, FormulaTypeError, T } from "./types";

export type CompiledFormula = {
  ast: Node;
  resultType: FType;
  dependencies: string[];
  timeDependent: boolean;
};

export type FormulaError = {
  message: string;
  position: number;
  length: number;
  kind: "syntax" | "type" | "runtime";
};

export function compileFormula(
  expression: string,
  propTypes: Map<string, FType>,
): { ok: true; compiled: CompiledFormula } | { ok: false; error: FormulaError } {
  if (!expression.trim())
    return {
      ok: true,
      compiled: {
        ast: { kind: "string", value: "", start: 0, end: 0 },
        resultType: T.null,
        dependencies: [],
        timeDependent: false,
      },
    };
  try {
    const ast = parseFormula(expression);
    const resultType = typecheck(ast, propTypes);
    return {
      ok: true,
      compiled: {
        ast,
        resultType,
        dependencies: referencedProps(ast),
        timeDependent: usesTime(ast),
      },
    };
  } catch (e) {
    if (e instanceof FormulaSyntaxError)
      return {
        ok: false,
        error: { message: e.message, position: e.position, length: e.length, kind: "syntax" },
      };
    if (e instanceof FormulaTypeError)
      return {
        ok: false,
        error: { message: e.message, position: e.position, length: e.length, kind: "type" },
      };
    return {
      ok: false,
      error: {
        message: (e as Error).message,
        position: 0,
        length: expression.length,
        kind: "syntax",
      },
    };
  }
}

export function runFormula(
  compiled: CompiledFormula,
  env: { props: Map<string, FValue>; pageId: string; now?: Date; timezone?: string },
): { ok: true; value: FValue } | { ok: false; error: FormulaError } {
  try {
    const value = evaluate(compiled.ast, {
      props: env.props,
      pageId: env.pageId,
      now: env.now ?? new Date(),
      timezone: env.timezone,
    });
    return { ok: true, value };
  } catch (e) {
    if (e instanceof FormulaRuntimeError)
      return { ok: false, error: { message: e.message, position: 0, length: 0, kind: "runtime" } };
    return {
      ok: false,
      error: { message: (e as Error).message, position: 0, length: 0, kind: "runtime" },
    };
  }
}

export function resultTypeName(
  t: FType,
): "number" | "string" | "boolean" | "date" | "list" | "null" {
  if (t.k === "list") return "list";
  if (["number", "string", "boolean", "date"].includes(t.k)) return t.k as any;
  if (t.k === "any") return "string";
  return "null";
}

export { FUNCTIONS, functionNames, parseFormula, typecheck, evaluate, T };
export type { FType, FValue, Node };
export * from "./types";
