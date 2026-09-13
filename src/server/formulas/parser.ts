import type { Node } from "./ast";
import { FormulaSyntaxError, type Token, tokenize } from "./tokenizer";

const BINARY_PRECEDENCE: Record<string, number> = {
  "||": 1,
  or: 1,
  "&&": 2,
  and: 2,
  "==": 3,
  "=": 3,
  "!=": 3,
  "<>": 3,
  "<": 4,
  ">": 4,
  "<=": 4,
  ">=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
  "^": 7,
};

const RIGHT_ASSOC = new Set(["^"]);

export class Parser {
  private tokens: Token[];
  private pos = 0;

  constructor(src: string) {
    this.tokens = tokenize(src);
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private next(): Token {
    return this.tokens[this.pos++]!;
  }

  private expect(value: string): Token {
    const t = this.peek();
    if (t.value !== value)
      throw new FormulaSyntaxError(
        `Expected "${value}" but found ${t.type === "eof" ? "end of formula" : `"${t.value}"`}`,
        t.start,
        Math.max(1, t.end - t.start),
      );
    return this.next();
  }

  parse(): Node {
    if (this.peek().type === "eof") throw new FormulaSyntaxError("Formula is empty", 0, 1);
    const node = this.parseExpression(0);
    const t = this.peek();
    if (t.type !== "eof")
      throw new FormulaSyntaxError(
        `Unexpected "${t.value}"`,
        t.start,
        Math.max(1, t.end - t.start),
      );
    return node;
  }

  private parseExpression(minPrecedence: number): Node {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t.value === "?" && minPrecedence <= 0) {
        this.next();
        const consequent = this.parseExpression(0);
        this.expect(":");
        const alternate = this.parseExpression(0);
        left = {
          kind: "ternary",
          test: left,
          consequent,
          alternate,
          start: left.start,
          end: alternate.end,
        };
        continue;
      }
      const opValue = t.type === "ident" ? t.value.toLowerCase() : t.value;
      const prec = BINARY_PRECEDENCE[opValue];
      if ((t.type !== "op" && t.type !== "ident") || prec === undefined || prec < minPrecedence)
        break;
      if (t.type === "ident" && !["and", "or"].includes(opValue)) break;
      this.next();
      const nextMin = RIGHT_ASSOC.has(opValue) ? prec : prec + 1;
      const right = this.parseExpression(nextMin);
      left = {
        kind: "binary",
        op: normaliseOp(opValue),
        left,
        right,
        start: left.start,
        end: right.end,
      };
    }
    return left;
  }

  private parseUnary(): Node {
    const t = this.peek();
    if (t.value === "-" && t.type === "op") {
      this.next();
      const operand = this.parseUnary();
      return { kind: "unary", op: "-", operand, start: t.start, end: operand.end };
    }
    if (
      (t.value === "!" && t.type === "op") ||
      (t.type === "ident" && t.value.toLowerCase() === "not")
    ) {
      if (t.type === "ident" && this.peek(1).value === "(") {
        return this.parsePostfix(this.parsePrimary());
      }
      this.next();
      const operand = this.parseUnary();
      return { kind: "unary", op: "not", operand, start: t.start, end: operand.end };
    }
    return this.parsePostfix(this.parsePrimary());
  }

  private parsePostfix(node: Node): Node {
    for (;;) {
      const t = this.peek();
      if (t.value === "." && t.type === "punct") {
        this.next();
        const name = this.next();
        if (name.type !== "ident")
          throw new FormulaSyntaxError('Expected a method name after "."', name.start, 1);
        let args: Node[] = [];
        let end = name.end;
        if (this.peek().value === "(") {
          const parsed = this.parseArgs();
          args = parsed.args;
          end = parsed.end;
        }
        node = { kind: "method", object: node, name: name.value, args, start: node.start, end };
        continue;
      }
      if (t.value === "[" && t.type === "punct") {
        this.next();
        const index = this.parseExpression(0);
        const close = this.expect("]");
        node = { kind: "index", object: node, index, start: node.start, end: close.end };
        continue;
      }
      break;
    }
    return node;
  }

  private parseArgs(): { args: Node[]; end: number } {
    this.expect("(");
    const args: Node[] = [];
    if (this.peek().value === ")") {
      const close = this.next();
      return { args, end: close.end };
    }
    for (;;) {
      args.push(this.parseExpression(0));
      if (this.peek().value === ",") {
        this.next();
        continue;
      }
      break;
    }
    const close = this.expect(")");
    return { args, end: close.end };
  }

  private parsePrimary(): Node {
    const t = this.next();
    if (t.type === "number")
      return { kind: "number", value: Number(t.value), start: t.start, end: t.end };
    if (t.type === "string") return { kind: "string", value: t.value, start: t.start, end: t.end };
    if (t.value === "(" && t.type === "punct") {
      const inner = this.parseExpression(0);
      this.expect(")");
      return inner;
    }
    if (t.value === "[" && t.type === "punct") {
      const items: Node[] = [];
      if (this.peek().value !== "]") {
        for (;;) {
          items.push(this.parseExpression(0));
          if (this.peek().value === ",") {
            this.next();
            continue;
          }
          break;
        }
      }
      const close = this.expect("]");
      return { kind: "list", items, start: t.start, end: close.end };
    }
    if (t.type === "ident") {
      const lower = t.value.toLowerCase();
      if (lower === "true" || lower === "false") {
        if (this.peek().value !== "(")
          return { kind: "boolean", value: lower === "true", start: t.start, end: t.end };
      }
      if (this.peek().value === "(") {
        this.pos--;
        const nameTok = this.next();
        const { args, end } = this.parseArgs();
        return { kind: "call", callee: nameTok.value, args, start: nameTok.start, end };
      }
      return { kind: "ident", name: t.value, start: t.start, end: t.end };
    }
    throw new FormulaSyntaxError(
      `Unexpected ${t.type === "eof" ? "end of formula" : `"${t.value}"`}`,
      t.start,
      Math.max(1, t.end - t.start),
    );
  }
}

function normaliseOp(op: string): string {
  if (op === "=") return "==";
  if (op === "<>") return "!=";
  if (op === "&&") return "and";
  if (op === "||") return "or";
  return op;
}

export function parseFormula(src: string): Node {
  return new Parser(src).parse();
}
