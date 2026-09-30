import { FormulaSyntaxError, tokenize } from "./tokenizer";

const quoteLike = (value: string, quote: string): string => {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
    .replace(/\r/g, "\\r")
    .split(quote)
    .join(`\\${quote}`);
  return `${quote}${escaped}${quote}`;
};

export function renamePropReference(expression: string, oldName: string, newName: string): string {
  if (!expression || oldName === newName) return expression;
  let tokens: ReturnType<typeof tokenize>;
  try {
    tokens = tokenize(expression);
  } catch (e) {
    if (e instanceof FormulaSyntaxError) return expression;
    throw e;
  }
  let out = "";
  let cursor = 0;
  for (let i = 0; i < tokens.length - 3; i++) {
    const [fn, open, arg] = [tokens[i]!, tokens[i + 1]!, tokens[i + 2]!];
    if (
      fn.type === "ident" &&
      fn.value === "prop" &&
      open.value === "(" &&
      arg.type === "string" &&
      arg.value === oldName
    ) {
      out += expression.slice(cursor, arg.start) + quoteLike(newName, expression[arg.start]!);
      cursor = arg.end;
    }
  }
  return out + expression.slice(cursor);
}
