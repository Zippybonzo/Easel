import type { PropertyCore } from "./registry.types";

export type CheckboxConfig = Record<string, never>;
export type CheckboxValue = boolean;

export const checkboxProperty: PropertyCore<CheckboxConfig, CheckboxValue> = {
  id: "checkbox",
  label: "Checkbox",
  icon: "SquareCheck",
  group: "basic",
  defaultConfig: () => ({}) as CheckboxConfig,
  empty: () => false,
  isEmpty: (v) => !v,
  toText: (v) => (v ? "Yes" : "No"),
  toNumber: (v) => (v ? 1 : 0),
  parse: (input) => {
    const s = input.trim().toLowerCase();
    if (["true", "yes", "y", "1", "checked", "✓"].includes(s)) return true;
    if (["false", "no", "n", "0", "", "unchecked"].includes(s)) return false;
    return undefined;
  },
  validate: (v) => ({ ok: true, value: v === true || v === "true" || v === 1 }),
  serialise: (v) => ({
    json: !!v,
    text: v ? "Yes" : "No",
    number: v ? 1 : 0,
    date: null,
    dateEnd: null,
  }),
  filterOperators: ["is"],
  compile: (ctx) => {
    const a = `${ctx.alias}.value_number`;
    const want = ctx.operand === true || ctx.operand === "true" || ctx.operand === 1;
    return want
      ? { sql: `${a} = 1`, params: [] }
      : { sql: `(${a} IS NULL OR ${a} = 0)`, params: [] };
  },
  matches: (v, ctx) => {
    const want = ctx.operand === true || ctx.operand === "true" || ctx.operand === 1;
    return !!v === want;
  },
  sortKey: (v) => (v ? 1 : 0),
  aggregations: [
    "none",
    "count_all",
    "checked",
    "unchecked",
    "percent_checked",
    "percent_unchecked",
  ],
  groupKeys: (v) => [{ key: v ? "true" : "false", label: v ? "Checked" : "Unchecked" }],
  formSupported: true,
};
