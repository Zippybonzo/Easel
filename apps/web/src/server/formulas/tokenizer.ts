export type TokenType = "number" | "string" | "ident" | "op" | "punct" | "eof";

export type Token = {
  type: TokenType;
  value: string;
  start: number;
  end: number;
};

export class FormulaSyntaxError extends Error {
  position: number;
  length: number;
  constructor(message: string, position: number, length = 1) {
    super(message);
    this.name = "FormulaSyntaxError";
    this.position = position;
    this.length = length;
  }
}

const OPERATORS = [
  "==",
  "!=",
  "<>",
  "<=",
  ">=",
  "&&",
  "||",
  "+",
  "-",
  "*",
  "/",
  "%",
  "^",
  "<",
  ">",
  "=",
  "!",
];

const PUNCT = ["(", ")", "[", "]", ",", ".", "?", ":"];

const isIdentStart = (c: string) => /[A-Za-z_$]/.test(c);
const isIdentPart = (c: string) => /[A-Za-z0-9_$]/.test(c);

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const start = i;
      while (i < src.length && /[0-9]/.test(src[i]!)) i++;
      if (src[i] === ".") {
        i++;
        while (i < src.length && /[0-9]/.test(src[i]!)) i++;
      }
      if (src[i] === "e" || src[i] === "E") {
        i++;
        if (src[i] === "+" || src[i] === "-") i++;
        while (i < src.length && /[0-9]/.test(src[i]!)) i++;
      }
      tokens.push({ type: "number", value: src.slice(start, i), start, end: i });
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      const start = i;
      i++;
      let out = "";
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") {
          const next = src[i + 1];
          out += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : (next ?? "");
          i += 2;
        } else {
          out += src[i];
          i++;
        }
      }
      if (i >= src.length) throw new FormulaSyntaxError("Unterminated string", start, 1);
      i++;
      tokens.push({ type: "string", value: out, start, end: i });
      continue;
    }
    if (isIdentStart(c)) {
      const start = i;
      while (i < src.length && isIdentPart(src[i]!)) i++;
      tokens.push({ type: "ident", value: src.slice(start, i), start, end: i });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPERATORS.includes(two)) {
      tokens.push({ type: "op", value: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    if (OPERATORS.includes(c)) {
      tokens.push({ type: "op", value: c, start: i, end: i + 1 });
      i++;
      continue;
    }
    if (PUNCT.includes(c)) {
      tokens.push({ type: "punct", value: c, start: i, end: i + 1 });
      i++;
      continue;
    }
    throw new FormulaSyntaxError(`Unexpected character "${c}"`, i, 1);
  }
  tokens.push({ type: "eof", value: "", start: src.length, end: src.length });
  return tokens;
}
