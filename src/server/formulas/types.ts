export type FType =
  | { k: "number" }
  | { k: "string" }
  | { k: "boolean" }
  | { k: "date" }
  | { k: "null" }
  | { k: "any" }
  | { k: "page" }
  | { k: "user" }
  | { k: "list"; of: FType };

export const T = {
  number: { k: "number" } as FType,
  string: { k: "string" } as FType,
  boolean: { k: "boolean" } as FType,
  date: { k: "date" } as FType,
  null: { k: "null" } as FType,
  any: { k: "any" } as FType,
  page: { k: "page" } as FType,
  user: { k: "user" } as FType,
  list: (of: FType = { k: "any" }): FType => ({ k: "list", of }),
};

export const typeName = (t: FType): string => (t.k === "list" ? `list<${typeName(t.of)}>` : t.k);

export function assignable(from: FType, to: FType): boolean {
  if (to.k === "any" || from.k === "any") return true;
  if (from.k === "null") return true;
  if (to.k === "list" && from.k === "list") return assignable(from.of, to.of);
  if (to.k === "list") return false;
  return from.k === to.k;
}

export function unify(a: FType, b: FType): FType {
  if (a.k === "null") return b;
  if (b.k === "null") return a;
  if (a.k === "any" || b.k === "any") return T.any;
  if (a.k === "list" && b.k === "list") return T.list(unify(a.of, b.of));
  return a.k === b.k ? a : T.any;
}

export type FUser = { __kind: "user"; id: string; name: string; email?: string | null };
export type FPage = { __kind: "page"; id: string; title: string };
export type FStyled = { __kind: "styled"; text: string; styles: string[]; href?: string };
export type FValue = number | string | boolean | Date | null | FValue[] | FUser | FPage | FStyled;

export const isUser = (v: unknown): v is FUser =>
  !!v && typeof v === "object" && (v as any).__kind === "user";
export const isPage = (v: unknown): v is FPage =>
  !!v && typeof v === "object" && (v as any).__kind === "page";
export const isStyled = (v: unknown): v is FStyled =>
  !!v && typeof v === "object" && (v as any).__kind === "styled";

export class FormulaRuntimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormulaRuntimeError";
  }
}

export class FormulaTypeError extends Error {
  position: number;
  length: number;
  constructor(message: string, position: number, length = 1) {
    super(message);
    this.name = "FormulaTypeError";
    this.position = position;
    this.length = length;
  }
}
