import type { Node } from "./ast";
import { compareValues, equals, toBool, toDate, toList, toNum, toStr } from "./coerce";
import { FUNCTIONS, type FnCtx } from "./functions";
import { type FValue, FormulaRuntimeError } from "./types";

export type EvalEnv = {
  props: Map<string, FValue>;
  pageId: string;
  now: Date;
  timezone?: string;
  vars: Map<string, FValue>;
  steps: { count: number };
};

const MAX_STEPS = 200_000;

export function evaluate(node: Node, env: Omit<EvalEnv, "vars" | "steps">): FValue {
  return run(node, { ...env, vars: new Map(), steps: { count: 0 } });
}

function run(node: Node, env: EvalEnv): FValue {
  if (++env.steps.count > MAX_STEPS)
    throw new FormulaRuntimeError("Formula is too expensive to evaluate");
  const ctx: FnCtx = { now: env.now, timezone: env.timezone };

  switch (node.kind) {
    case "number":
      return node.value;
    case "string":
      return node.value;
    case "boolean":
      return node.value;
    case "list":
      return node.items.map((i) => run(i, env));
    case "ident": {
      if (env.vars.has(node.name)) return env.vars.get(node.name)!;
      const fn = FUNCTIONS[node.name];
      if (fn?.impl && fn.params.length === 0) return fn.impl([], ctx);
      throw new FormulaRuntimeError(`Unknown name "${node.name}"`);
    }
    case "unary": {
      const v = run(node.operand, env);
      return node.op === "-" ? -toNum(v) : !toBool(v);
    }
    case "binary":
      return binary(node, env);
    case "ternary":
      return toBool(run(node.test, env)) ? run(node.consequent, env) : run(node.alternate, env);
    case "index": {
      const obj = run(node.object, env);
      const list = toList(obj);
      const i = Math.trunc(toNum(run(node.index, env)));
      return list[i < 0 ? list.length + i : i] ?? null;
    }
    case "method":
      return call(node.name, [node.object, ...node.args], env, ctx);
    case "call":
      return call(node.callee, node.args, env, ctx);
  }
}

function binary(node: Extract<Node, { kind: "binary" }>, env: EvalEnv): FValue {
  if (node.op === "and") return toBool(run(node.left, env)) ? toBool(run(node.right, env)) : false;
  if (node.op === "or") return toBool(run(node.left, env)) ? true : toBool(run(node.right, env));

  const l = run(node.left, env);
  const r = run(node.right, env);
  switch (node.op) {
    case "+":
      if (Array.isArray(l) || Array.isArray(r)) return [...toList(l), ...toList(r)];
      if (typeof l === "string" || typeof r === "string") return toStr(l) + toStr(r);
      if (l instanceof Date) return new Date(l.getTime() + toNum(r));
      return toNum(l) + toNum(r);
    case "-":
      if (l instanceof Date && r instanceof Date) return l.getTime() - r.getTime();
      if (l instanceof Date) return new Date(l.getTime() - toNum(r));
      return toNum(l) - toNum(r);
    case "*":
      return toNum(l) * toNum(r);
    case "/": {
      const d = toNum(r);
      if (d === 0) throw new FormulaRuntimeError("Cannot divide by zero");
      return toNum(l) / d;
    }
    case "%": {
      const d = toNum(r);
      if (d === 0) throw new FormulaRuntimeError("Cannot divide by zero");
      return toNum(l) % d;
    }
    case "^":
      return toNum(l) ** toNum(r);
    case "==":
      return equals(l, r);
    case "!=":
      return !equals(l, r);
    case "<":
      return compareValues(l, r) < 0;
    case ">":
      return compareValues(l, r) > 0;
    case "<=":
      return compareValues(l, r) <= 0;
    case ">=":
      return compareValues(l, r) >= 0;
    default:
      throw new FormulaRuntimeError(`Unknown operator "${node.op}"`);
  }
}

function call(name: string, args: Node[], env: EvalEnv, ctx: FnCtx): FValue {
  const fn = FUNCTIONS[name];
  if (!fn) throw new FormulaRuntimeError(`Unknown function "${name}"`);

  switch (name) {
    case "prop": {
      const arg = args[0];
      const key = arg?.kind === "string" ? arg.value : toStr(run(arg!, env));
      if (!env.props.has(key)) throw new FormulaRuntimeError(`No property named "${key}"`);
      return env.props.get(key) ?? null;
    }
    case "id":
      if (!args.length) return env.pageId;
      {
        const v = run(args[0]!, env);
        if (v && typeof v === "object" && "id" in v) return (v as any).id;
        return toStr(v);
      }
    case "if":
      return toBool(run(args[0]!, env)) ? run(args[1]!, env) : args[2] ? run(args[2], env) : null;
    case "ifs": {
      for (let i = 0; i + 1 < args.length; i += 2)
        if (toBool(run(args[i]!, env))) return run(args[i + 1]!, env);
      return args.length % 2 === 1 ? run(args[args.length - 1]!, env) : null;
    }
    case "and":
      return args.every((a) => toBool(run(a, env)));
    case "or":
      return args.some((a) => toBool(run(a, env)));
    case "let": {
      const nameNode = args[0]!;
      const varName = nameNode.kind === "ident" ? nameNode.name : toStr(run(nameNode, env));
      const value = run(args[1]!, env);
      const inner: EvalEnv = { ...env, vars: new Map(env.vars).set(varName, value) };
      return run(args[2]!, inner);
    }
    case "lets": {
      const vars = new Map(env.vars);
      for (let i = 0; i + 1 < args.length - 1; i += 2) {
        const nameNode = args[i]!;
        const varName = nameNode.kind === "ident" ? nameNode.name : toStr(run(nameNode, env));
        vars.set(varName, run(args[i + 1]!, { ...env, vars }));
      }
      return run(args[args.length - 1]!, { ...env, vars });
    }
    case "map":
    case "filter":
    case "find":
    case "findIndex":
    case "some":
    case "every":
    case "sort": {
      const list = toList(run(args[0]!, env));
      const body = args[1];
      const withItem = (item: FValue, index: number) => ({
        ...env,
        vars: new Map(env.vars).set("current", item).set("index", index),
      });
      if (name === "sort") {
        if (!body) return [...list].sort(compareValues);
        return [...list]
          .map((item, i) => ({ item, key: run(body, withItem(item, i)) }))
          .sort((a, b) => compareValues(a.key, b.key))
          .map((x) => x.item);
      }
      if (!body) throw new FormulaRuntimeError(`${name}() needs an expression`);
      switch (name) {
        case "map":
          return list.map((item, i) => run(body, withItem(item, i)));
        case "filter":
          return list.filter((item, i) => toBool(run(body, withItem(item, i))));
        case "find":
          return list.find((item, i) => toBool(run(body, withItem(item, i)))) ?? null;
        case "findIndex":
          return list.findIndex((item, i) => toBool(run(body, withItem(item, i))));
        case "some":
          return list.some((item, i) => toBool(run(body, withItem(item, i))));
        default:
          return list.every((item, i) => toBool(run(body, withItem(item, i))));
      }
    }
  }

  if (!fn.impl) throw new FormulaRuntimeError(`Function "${name}" is not implemented`);
  const values = args.map((a) => run(a, env));
  const result = fn.impl(values, ctx);
  return result === undefined ? null : result;
}

export { toDate };
