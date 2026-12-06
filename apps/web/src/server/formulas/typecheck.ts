import type { Node } from "./ast";
import { FUNCTIONS } from "./functions";
import { type FType, FormulaTypeError, T, assignable, typeName, unify } from "./types";

export type PropTypes = Map<string, FType>;

export type TypeEnv = {
  props: PropTypes;
  vars: Map<string, FType>;
};

export function typecheck(node: Node, props: PropTypes): FType {
  return check(node, { props, vars: new Map() });
}

function check(node: Node, env: TypeEnv): FType {
  switch (node.kind) {
    case "number":
      return T.number;
    case "string":
      return T.string;
    case "boolean":
      return T.boolean;
    case "list": {
      const types = node.items.map((i) => check(i, env));
      return T.list(types.reduce((a, b) => unify(a, b), T.null as FType));
    }
    case "ident": {
      const v = env.vars.get(node.name);
      if (v) return v;
      const fn = FUNCTIONS[node.name];
      if (fn && fn.params.length === 0)
        return typeof fn.returns === "function" ? fn.returns([]) : fn.returns;
      throw new FormulaTypeError(
        `Unknown name "${node.name}". Use prop("${node.name}") to read a property.`,
        node.start,
        node.end - node.start,
      );
    }
    case "unary": {
      const t = check(node.operand, env);
      if (node.op === "-") {
        requireType(t, T.number, node.operand);
        return T.number;
      }
      return T.boolean;
    }
    case "binary": {
      const lt = check(node.left, env);
      const rt = check(node.right, env);
      switch (node.op) {
        case "+": {
          if (lt.k === "string" || rt.k === "string") return T.string;
          if (lt.k === "list" || rt.k === "list") return T.list(T.any);
          requireType(lt, T.number, node.left);
          requireType(rt, T.number, node.right);
          return T.number;
        }
        case "-":
        case "*":
        case "/":
        case "%":
        case "^":
          requireType(lt, T.number, node.left);
          requireType(rt, T.number, node.right);
          return T.number;
        case "and":
        case "or":
          return T.boolean;
        case "==":
        case "!=":
        case "<":
        case ">":
        case "<=":
        case ">=":
          return T.boolean;
        default:
          return T.any;
      }
    }
    case "ternary": {
      check(node.test, env);
      return unify(check(node.consequent, env), check(node.alternate, env));
    }
    case "index": {
      const ot = check(node.object, env);
      check(node.index, env);
      return ot.k === "list" ? ot.of : T.any;
    }
    case "method": {
      const fn = FUNCTIONS[node.name];
      if (!fn)
        throw new FormulaTypeError(
          `Unknown function "${node.name}"`,
          node.start,
          node.end - node.start,
        );
      return checkCall(fn.name, [node.object, ...node.args], env, node);
    }
    case "call": {
      const fn = FUNCTIONS[node.callee];
      if (!fn)
        throw new FormulaTypeError(
          `Unknown function "${node.callee}"`,
          node.start,
          node.end - node.start,
        );
      return checkCall(node.callee, node.args, env, node);
    }
  }
}

function checkCall(name: string, args: Node[], env: TypeEnv, node: Node): FType {
  const fn = FUNCTIONS[name]!;

  if (name === "prop") {
    const arg = args[0];
    if (!arg || arg.kind !== "string")
      throw new FormulaTypeError(
        'prop() takes a property name in quotes, e.g. prop("Status")',
        node.start,
        node.end - node.start,
      );
    const t = env.props.get(arg.value);
    if (!t)
      throw new FormulaTypeError(
        `No property named "${arg.value}"`,
        arg.start,
        arg.end - arg.start,
      );
    return t;
  }

  if (name === "let") {
    const [nameNode, valueNode, body] = args;
    if (!nameNode || !valueNode || !body)
      throw new FormulaTypeError(
        "let(name, value, expression) needs three arguments",
        node.start,
        1,
      );
    const varName =
      nameNode.kind === "ident"
        ? nameNode.name
        : nameNode.kind === "string"
          ? nameNode.value
          : null;
    if (!varName) throw new FormulaTypeError("let() needs a variable name", nameNode.start, 1);
    const vt = check(valueNode, env);
    const inner: TypeEnv = { props: env.props, vars: new Map(env.vars).set(varName, vt) };
    return check(body, inner);
  }

  if (name === "lets") {
    if (args.length < 3 || args.length % 2 === 0)
      throw new FormulaTypeError(
        "lets() needs pairs of name and value, then an expression",
        node.start,
        1,
      );
    const vars = new Map(env.vars);
    for (let i = 0; i + 1 < args.length - 1; i += 2) {
      const nameNode = args[i]!;
      const varName =
        nameNode.kind === "ident"
          ? nameNode.name
          : nameNode.kind === "string"
            ? nameNode.value
            : null;
      if (!varName) throw new FormulaTypeError("lets() needs variable names", nameNode.start, 1);
      vars.set(varName, check(args[i + 1]!, { props: env.props, vars }));
    }
    return check(args[args.length - 1]!, { props: env.props, vars });
  }

  if (["map", "filter", "find", "findIndex", "some", "every", "sort"].includes(name)) {
    const listT = check(args[0]!, env);
    const itemT = listT.k === "list" ? listT.of : T.any;
    const inner: TypeEnv = {
      props: env.props,
      vars: new Map(env.vars).set("current", itemT).set("index", T.number),
    };
    const bodyT = args[1] ? check(args[1], inner) : itemT;
    switch (name) {
      case "map":
        return T.list(bodyT);
      case "filter":
      case "sort":
        return listT.k === "list" ? listT : T.list(itemT);
      case "find":
        return itemT;
      case "findIndex":
        return T.number;
      default:
        return T.boolean;
    }
  }

  if (name === "if" || name === "ifs") {
    const types = args.filter((_, i) =>
      name === "if" ? i > 0 : i % 2 === 1 || i === args.length - 1,
    );
    args.forEach((a) => check(a, env));
    return types.map((a) => check(a, env)).reduce((x, y) => unify(x, y), T.null as FType);
  }

  const argTypes = args.map((a) => check(a, env));
  const required = fn.params.length - (fn.optional ?? 0);
  if (argTypes.length < required)
    throw new FormulaTypeError(
      `${name}() needs at least ${required} argument${required === 1 ? "" : "s"}`,
      node.start,
      node.end - node.start,
    );
  if (!fn.variadic && argTypes.length > fn.params.length)
    throw new FormulaTypeError(
      `${name}() takes at most ${fn.params.length} argument${fn.params.length === 1 ? "" : "s"}`,
      node.start,
      node.end - node.start,
    );
  argTypes.forEach((t, i) => {
    const expected = fn.params[i] ?? fn.variadic;
    if (expected && !assignable(t, expected))
      throw new FormulaTypeError(
        `${name}() expects ${typeName(expected)} for argument ${i + 1} but got ${typeName(t)}`,
        args[i]!.start,
        args[i]!.end - args[i]!.start,
      );
  });
  return typeof fn.returns === "function" ? fn.returns(argTypes) : fn.returns;
}

function requireType(actual: FType, expected: FType, node: Node): void {
  if (!assignable(actual, expected))
    throw new FormulaTypeError(
      `Expected ${typeName(expected)} but got ${typeName(actual)}`,
      node.start,
      node.end - node.start,
    );
}

export function referencedProps(node: Node): string[] {
  const out = new Set<string>();
  const visit = (n: Node) => {
    if (n.kind === "call" && n.callee === "prop" && n.args[0]?.kind === "string")
      out.add(n.args[0].value);
    if (n.kind === "method" && n.name === "prop" && n.args[0]?.kind === "string")
      out.add(n.args[0].value);
  };
  const walkAll = (n: Node) => {
    visit(n);
    switch (n.kind) {
      case "unary":
        walkAll(n.operand);
        break;
      case "binary":
        walkAll(n.left);
        walkAll(n.right);
        break;
      case "ternary":
        walkAll(n.test);
        walkAll(n.consequent);
        walkAll(n.alternate);
        break;
      case "call":
        n.args.forEach(walkAll);
        break;
      case "method":
        walkAll(n.object);
        n.args.forEach(walkAll);
        break;
      case "index":
        walkAll(n.object);
        walkAll(n.index);
        break;
      case "list":
        n.items.forEach(walkAll);
        break;
    }
  };
  walkAll(node);
  return [...out];
}

export function usesTime(node: Node): boolean {
  let found = false;
  const walkAll = (n: Node) => {
    if (found) return;
    if (
      (n.kind === "call" && ["now", "today"].includes(n.callee)) ||
      (n.kind === "ident" && ["now", "today"].includes(n.name))
    )
      found = true;
    switch (n.kind) {
      case "unary":
        walkAll(n.operand);
        break;
      case "binary":
        walkAll(n.left);
        walkAll(n.right);
        break;
      case "ternary":
        walkAll(n.test);
        walkAll(n.consequent);
        walkAll(n.alternate);
        break;
      case "call":
        n.args.forEach(walkAll);
        break;
      case "method":
        walkAll(n.object);
        n.args.forEach(walkAll);
        break;
      case "index":
        walkAll(n.object);
        walkAll(n.index);
        break;
      case "list":
        n.items.forEach(walkAll);
        break;
    }
  };
  walkAll(node);
  return found;
}
