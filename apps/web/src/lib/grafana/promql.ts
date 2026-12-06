/**
 * The visual query builder's model, and the two-way bridge between it and PromQL text.
 *
 * A builder query is a metric selector followed by a chain of operations, each wrapping the
 * expression before it, the way Grafana's builder works. `renderPromQL` turns that chain into
 * text; `parsePromQL` reads back the subset of PromQL the chain can express, so switching from
 * code to builder keeps a query whenever it can be shown as one.
 */

export type LabelOp = "=" | "!=" | "=~" | "!~";
export const LABEL_OPS: LabelOp[] = ["=", "!=", "=~", "!~"];

export type LabelFilter = { label: string; op: LabelOp; value: string };

export type OpKind = "range" | "agg" | "aggParam" | "histogram" | "fn" | "fnParam" | "binary";

export type OpDef = {
  id: string;
  label: string;
  kind: OpKind;
  group: "Range functions" | "Aggregations" | "Functions" | "Binary operations";
  description: string;
  /** Default for the number parameter (k, φ, a scalar), when the operation takes one. */
  param?: number;
  paramLabel?: string;
  /** The PromQL operator, for binary operations. */
  symbol?: string;
  /** Range functions whose first argument is a number (quantile_over_time). */
  leadingParam?: boolean;
};

const range = (id: string, description: string, extra: Partial<OpDef> = {}): OpDef => ({
  id,
  label: id,
  kind: "range",
  group: "Range functions",
  description,
  ...extra,
});
const agg = (id: string, description: string): OpDef => ({
  id,
  label: id === "group" ? "Group" : id[0]!.toUpperCase() + id.slice(1),
  kind: "agg",
  group: "Aggregations",
  description,
});
const fn = (id: string, description: string, extra: Partial<OpDef> = {}): OpDef => ({
  id,
  label: id,
  kind: "fn",
  group: "Functions",
  description,
  ...extra,
});
const binary = (id: string, symbol: string, label: string): OpDef => ({
  id,
  label,
  kind: "binary",
  group: "Binary operations",
  description: `Apply ${symbol} with a number to every value.`,
  symbol,
  param: id === "mul" || id === "div" ? 100 : 0,
  paramLabel: "Value",
});

export const OPERATIONS: OpDef[] = [
  range("rate", "Per-second average rate of increase of a counter."),
  range("irate", "Per-second instant rate, from the last two samples."),
  range("increase", "How much a counter grew over the range."),
  range("delta", "Difference between the first and last value of a gauge."),
  range("deriv", "Per-second derivative of a gauge, by linear regression."),
  range("idelta", "Difference between the last two samples."),
  range("changes", "How many times the value changed."),
  range("resets", "How many times a counter reset."),
  range("avg_over_time", "Average over the range."),
  range("min_over_time", "Minimum over the range."),
  range("max_over_time", "Maximum over the range."),
  range("sum_over_time", "Sum over the range."),
  range("count_over_time", "Number of samples over the range."),
  range("last_over_time", "Most recent sample in the range."),
  range("stddev_over_time", "Standard deviation over the range."),
  range("quantile_over_time", "φ-quantile of the values over the range.", {
    leadingParam: true,
    param: 0.95,
    paramLabel: "Quantile",
  }),
  agg("sum", "Add series together."),
  agg("avg", "Average series."),
  agg("min", "Smallest value across series."),
  agg("max", "Largest value across series."),
  agg("count", "Count series."),
  agg("stddev", "Standard deviation across series."),
  agg("group", "1 for each group, to list label combinations."),
  {
    id: "topk",
    label: "Top K",
    kind: "aggParam",
    group: "Aggregations",
    description: "The K largest series.",
    param: 5,
    paramLabel: "K",
  },
  {
    id: "bottomk",
    label: "Bottom K",
    kind: "aggParam",
    group: "Aggregations",
    description: "The K smallest series.",
    param: 5,
    paramLabel: "K",
  },
  {
    id: "quantile",
    label: "Quantile",
    kind: "aggParam",
    group: "Aggregations",
    description: "φ-quantile across series.",
    param: 0.95,
    paramLabel: "Quantile",
  },
  {
    id: "histogram_quantile",
    label: "Histogram quantile",
    kind: "histogram",
    group: "Functions",
    description: "φ-quantile from histogram buckets. Usually after sum by (le) of a rate.",
    param: 0.95,
    paramLabel: "Quantile",
  },
  fn("abs", "Absolute value."),
  fn("ceil", "Round up to the nearest integer."),
  fn("floor", "Round down to the nearest integer."),
  fn("round", "Round to the nearest integer."),
  fn("sqrt", "Square root."),
  fn("ln", "Natural logarithm."),
  fn("log2", "Binary logarithm."),
  fn("log10", "Decimal logarithm."),
  fn("exp", "Exponential."),
  fn("clamp_min", "Raise values below a minimum to it.", {
    kind: "fnParam",
    param: 0,
    paramLabel: "Minimum",
  }),
  fn("clamp_max", "Lower values above a maximum to it.", {
    kind: "fnParam",
    param: 100,
    paramLabel: "Maximum",
  }),
  binary("add", "+", "Add"),
  binary("sub", "-", "Subtract"),
  binary("mul", "*", "Multiply by"),
  binary("div", "/", "Divide by"),
  binary("mod", "%", "Modulo"),
  binary("pow", "^", "Power of"),
  binary("gt", ">", "Greater than"),
  binary("gte", ">=", "Greater or equal"),
  binary("lt", "<", "Less than"),
  binary("lte", "<=", "Less or equal"),
  binary("eq", "==", "Equal to"),
  binary("neq", "!=", "Not equal to"),
];

const OPS_BY_ID = new Map(OPERATIONS.map((op) => [op.id, op]));
const BINARY_BY_SYMBOL = new Map(
  OPERATIONS.filter((op) => op.kind === "binary").map((op) => [op.symbol!, op]),
);

export const opDef = (id: string): OpDef | undefined => OPS_BY_ID.get(id);

export type QueryOp = {
  id: string;
  /** Range functions: the lookback, such as 5m or $__rate_interval. */
  range?: string;
  /** Aggregations: the labels to keep (by) or drop (without). */
  by?: string[];
  without?: boolean;
  param?: number;
};

export type BuilderQuery = { metric: string; labels: LabelFilter[]; ops: QueryOp[] };

export const DEFAULT_RANGE = "$__rate_interval";

export function newOp(id: string): QueryOp {
  const def = opDef(id);
  if (!def) return { id };
  if (def.kind === "range")
    return def.leadingParam
      ? { id, range: DEFAULT_RANGE, param: def.param }
      : { id, range: DEFAULT_RANGE };
  if (def.kind === "agg") return { id, by: [] };
  if (def.kind === "aggParam") return { id, by: [], param: def.param };
  return def.param !== undefined ? { id, param: def.param } : { id };
}

const NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const DURATION = /^(\d+(ms|[smhdwy]))+$|^\$__\w+$/;

const quote = (value: string) =>
  `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

const num = (value: number | undefined, fallback = 0) => {
  const n = Number.isFinite(value) ? (value as number) : fallback;
  return String(n);
};

export function renderSelector(metric: string, labels: LabelFilter[]): string {
  const name = metric.trim();
  const matchers = labels
    .filter((l) => LABEL.test(l.label))
    .map((l) => `${l.label}${l.op}${quote(l.value)}`);
  if (!name && !matchers.length) return "";
  if (!matchers.length) return name;
  return `${name}{${matchers.join(", ")}}`;
}

const grouping = (op: QueryOp) => {
  const labels = (op.by ?? []).filter((l) => LABEL.test(l));
  if (!labels.length) return "";
  return ` ${op.without ? "without" : "by"} (${labels.join(", ")})`;
};

/** Turns a builder query into PromQL. Returns "" when there is nothing to query yet. */
export function renderPromQL(query: BuilderQuery): string {
  let expr = renderSelector(query.metric, query.labels);
  if (!expr) return "";
  let selector = true;
  let binaryExpr = false;
  for (const op of query.ops) {
    const def = opDef(op.id);
    if (!def) continue;
    switch (def.kind) {
      case "range": {
        const window = op.range && DURATION.test(op.range.trim()) ? op.range.trim() : DEFAULT_RANGE;
        const matrix = selector ? `${expr}[${window}]` : `(${expr})[${window}:]`;
        expr = def.leadingParam
          ? `${def.id}(${num(op.param, def.param)}, ${matrix})`
          : `${def.id}(${matrix})`;
        break;
      }
      case "agg":
        expr = `${def.id}${grouping(op)} (${expr})`;
        break;
      case "aggParam":
        expr = `${def.id}${grouping(op)} (${num(op.param, def.param)}, ${expr})`;
        break;
      case "histogram":
        expr = `histogram_quantile(${num(op.param, def.param)}, ${expr})`;
        break;
      case "fn":
        expr = `${def.id}(${expr})`;
        break;
      case "fnParam":
        expr = `${def.id}(${expr}, ${num(op.param, def.param)})`;
        break;
      case "binary":
        expr = `${binaryExpr ? `(${expr})` : expr} ${def.symbol} ${num(op.param, def.param)}`;
        break;
    }
    selector = false;
    binaryExpr = def.kind === "binary";
  }
  return expr;
}

// ---------------------------------------------------------------------------------------------
// Parsing: a small recursive-descent reader for the PromQL the builder can express.

type Token =
  | { t: "ident"; v: string }
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "dur"; v: string }
  | { t: "op"; v: string }
  | { t: "punct"; v: string };

function tokenize(src: string): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  let bracket = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "#") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (bracket > 0 && /[0-9$]/.test(c)) {
      const m = /^(\d+(ms|[smhdwy]))+|^\$__\w+/.exec(src.slice(i));
      if (m) {
        out.push({ t: "dur", v: m[0] });
        i += m[0].length;
        continue;
      }
    }
    if (/[0-9.]/.test(c)) {
      const m = /^(0x[0-9a-fA-F]+|\d*\.?\d+([eE][+-]?\d+)?)/.exec(src.slice(i));
      if (!m) return null;
      out.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    // Inside [...] a colon separates a subquery's range from its step; elsewhere it can start
    // a recording rule's metric name.
    if (c === ":" && bracket > 0) {
      out.push({ t: "punct", v: c });
      i++;
      continue;
    }
    if (/[a-zA-Z_:]/.test(c)) {
      const m = /^[a-zA-Z_:][a-zA-Z0-9_:]*/.exec(src.slice(i))!;
      out.push({ t: "ident", v: m[0] });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let value = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\" && c !== "`" && j + 1 < src.length) {
          const next = src[j + 1]!;
          value += next === "n" ? "\n" : next === "t" ? "\t" : next;
          j += 2;
        } else value += src[j++];
      }
      if (j >= src.length) return null;
      out.push({ t: "str", v: value });
      i = j + 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["!=", "=~", "!~", ">=", "<=", "=="].includes(two)) {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%^<>=".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    if ("(){}[],:".includes(c)) {
      if (c === "[") bracket++;
      if (c === "]") bracket--;
      out.push({ t: "punct", v: c });
      i++;
      continue;
    }
    return null;
  }
  return out;
}

type Node =
  | { k: "sel"; metric: string; labels: LabelFilter[]; range?: string }
  | { k: "sub"; expr: Node; range: string }
  | { k: "num"; v: number }
  | { k: "call"; name: string; args: Node[] }
  | { k: "agg"; name: string; args: Node[]; by: string[]; without: boolean }
  | { k: "bin"; op: string; left: Node; right: Node };

const PRECEDENCE: Record<string, number> = {
  "==": 1,
  "!=": 1,
  "<": 1,
  ">": 1,
  "<=": 1,
  ">=": 1,
  "+": 2,
  "-": 2,
  "*": 3,
  "/": 3,
  "%": 3,
  "^": 4,
};

const AGGREGATORS = new Set([
  "sum",
  "avg",
  "min",
  "max",
  "count",
  "stddev",
  "group",
  "topk",
  "bottomk",
  "quantile",
]);

class Parser {
  i = 0;
  constructor(readonly tokens: Token[]) {}

  peek(offset = 0): Token | undefined {
    return this.tokens[this.i + offset];
  }
  is(t: Token["t"], v?: string | number): boolean {
    const tok = this.peek();
    return !!tok && tok.t === t && (v === undefined || tok.v === v);
  }
  take(t: Token["t"], v?: string): Token {
    if (!this.is(t, v)) throw new Error("unexpected");
    return this.tokens[this.i++]!;
  }

  /** Precedence climbing, with PromQL's binding strengths; ^ is right-associative. */
  expr(min = 1): Node {
    let left = this.unary();
    for (;;) {
      const tok = this.peek();
      const prec = tok?.t === "op" ? PRECEDENCE[tok.v as string] : undefined;
      if (prec === undefined || prec < min) return left;
      this.i++;
      const right = this.expr(tok!.v === "^" ? prec : prec + 1);
      left = { k: "bin", op: tok!.v as string, left, right };
    }
  }

  grouping(): { by: string[]; without: boolean } | null {
    const tok = this.peek();
    if (tok?.t !== "ident" || (tok.v !== "by" && tok.v !== "without")) return null;
    this.i++;
    this.take("punct", "(");
    const labels: string[] = [];
    while (!this.is("punct", ")")) {
      labels.push(this.take("ident").v as string);
      if (this.is("punct", ",")) this.i++;
    }
    this.take("punct", ")");
    return { by: labels, without: tok.v === "without" };
  }

  args(): Node[] {
    this.take("punct", "(");
    const args: Node[] = [];
    while (!this.is("punct", ")")) {
      args.push(this.expr());
      if (this.is("punct", ",")) this.i++;
      else break;
    }
    this.take("punct", ")");
    return args;
  }

  rangeSuffix(node: Node): Node {
    if (!this.is("punct", "[")) return node;
    this.i++;
    const window = this.take("dur").v as string;
    let subquery = false;
    if (this.is("punct", ":")) {
      this.i++;
      subquery = true;
      if (this.is("dur")) this.i++;
    }
    this.take("punct", "]");
    if (!subquery && node.k === "sel" && !node.range) return { ...node, range: window };
    return { k: "sub", expr: node, range: window };
  }

  labels(): LabelFilter[] {
    this.take("punct", "{");
    const out: LabelFilter[] = [];
    while (!this.is("punct", "}")) {
      const label = this.take("ident").v as string;
      const op = this.take("op").v as LabelOp;
      if (!LABEL_OPS.includes(op)) throw new Error("bad matcher");
      out.push({ label, op, value: this.take("str").v as string });
      if (this.is("punct", ",")) this.i++;
    }
    this.take("punct", "}");
    return out;
  }

  unary(): Node {
    if (this.is("op", "-") && this.peek(1)?.t === "num") {
      this.i++;
      return { k: "num", v: -(this.take("num").v as number) };
    }
    if (this.is("num")) return { k: "num", v: this.take("num").v as number };
    if (this.is("punct", "(")) {
      this.i++;
      const inner = this.expr();
      this.take("punct", ")");
      return this.rangeSuffix(inner);
    }
    if (this.is("punct", "{"))
      return this.rangeSuffix({ k: "sel", metric: "", labels: this.labels() });
    const name = this.take("ident").v as string;
    if (
      AGGREGATORS.has(name) &&
      (this.is("punct", "(") || this.is("ident", "by") || this.is("ident", "without"))
    ) {
      const before = this.grouping();
      const args = this.args();
      const after = before ? null : this.grouping();
      const g = before ?? after ?? { by: [], without: false };
      return { k: "agg", name, args, ...g };
    }
    if (this.is("punct", "(")) return this.rangeSuffix({ k: "call", name, args: this.args() });
    const labels = this.is("punct", "{") ? this.labels() : [];
    return this.rangeSuffix({ k: "sel", metric: name, labels });
  }
}

function toChain(node: Node): BuilderQuery | null {
  switch (node.k) {
    case "sel":
      return node.range ? null : { metric: node.metric, labels: node.labels, ops: [] };
    case "num":
    case "sub":
      return null;
    case "bin": {
      const def = BINARY_BY_SYMBOL.get(node.op);
      if (!def || node.right.k !== "num") return null;
      const chain = toChain(node.left);
      return chain && { ...chain, ops: [...chain.ops, { id: def.id, param: node.right.v }] };
    }
    case "agg": {
      const def = opDef(node.name);
      if (!def) return null;
      const by = node.by;
      if (def.kind === "agg") {
        if (node.args.length !== 1) return null;
        const chain = toChain(node.args[0]!);
        return (
          chain && {
            ...chain,
            ops: [...chain.ops, { id: def.id, by, without: node.without || undefined }],
          }
        );
      }
      const [p, inner] = node.args;
      if (node.args.length !== 2 || p?.k !== "num" || !inner) return null;
      const chain = toChain(inner);
      return (
        chain && {
          ...chain,
          ops: [...chain.ops, { id: def.id, by, without: node.without || undefined, param: p.v }],
        }
      );
    }
    case "call": {
      const def = opDef(node.name);
      if (!def) return null;
      if (def.kind === "range") {
        const args = def.leadingParam ? node.args.slice(1) : node.args;
        const lead = def.leadingParam ? node.args[0] : undefined;
        if (args.length !== 1 || (def.leadingParam && lead?.k !== "num")) return null;
        const matrix = args[0]!;
        let chain: BuilderQuery | null = null;
        let window: string;
        if (matrix.k === "sel" && matrix.range) {
          chain = { metric: matrix.metric, labels: matrix.labels, ops: [] };
          window = matrix.range;
        } else if (matrix.k === "sub") {
          chain = toChain(matrix.expr);
          // A subquery over a bare selector is not something the builder writes.
          if (chain && !chain.ops.length) return null;
          window = matrix.range;
        } else return null;
        if (!chain) return null;
        const op: QueryOp = { id: def.id, range: window };
        if (lead?.k === "num") op.param = lead.v;
        return { ...chain, ops: [...chain.ops, op] };
      }
      if (def.kind === "histogram") {
        const [p, inner] = node.args;
        if (node.args.length !== 2 || p?.k !== "num" || !inner) return null;
        const chain = toChain(inner);
        return chain && { ...chain, ops: [...chain.ops, { id: def.id, param: p.v }] };
      }
      if (def.kind === "fn") {
        if (node.args.length !== 1) return null;
        const chain = toChain(node.args[0]!);
        return chain && { ...chain, ops: [...chain.ops, { id: def.id }] };
      }
      if (def.kind === "fnParam") {
        const [inner, p] = node.args;
        if (node.args.length !== 2 || p?.k !== "num" || !inner) return null;
        const chain = toChain(inner);
        return chain && { ...chain, ops: [...chain.ops, { id: def.id, param: p.v }] };
      }
      return null;
    }
  }
}

/**
 * Reads PromQL back into the builder's shape. Returns null for anything the builder cannot
 * show (binary operations between two series, unknown functions, offsets, @ modifiers...).
 */
export function parsePromQL(src: string): BuilderQuery | null {
  const text = src.trim();
  if (!text) return { metric: "", labels: [], ops: [] };
  const tokens = tokenize(text);
  if (!tokens) return null;
  try {
    const parser = new Parser(tokens);
    const node = parser.expr();
    if (parser.i !== tokens.length) return null;
    const chain = toChain(node);
    if (!chain) return null;
    if (chain.metric && !NAME.test(chain.metric)) return null;
    // The selector a bare `{__name__="x"}` stands for.
    const nameMatcher = chain.labels.find((l) => l.label === "__name__" && l.op === "=");
    if (!chain.metric && nameMatcher) {
      chain.metric = nameMatcher.value;
      chain.labels = chain.labels.filter((l) => l !== nameMatcher);
    }
    return chain;
  } catch {
    return null;
  }
}

/** The metric a query reads, for suggesting labels in the builder. */
export function metricOf(expr: string): string {
  return parsePromQL(expr)?.metric ?? "";
}
