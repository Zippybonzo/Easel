import type { AggregationId, PropertyDTO, SelectOptionDTO } from "../types";

export const propertyTypeIds = [
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "files",
  "checkbox",
  "url",
  "email",
  "phone",
  "formula",
  "relation",
  "rollup",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "unique_id",
  "button",
  "place",
  "verification",
] as const;

export type PropertyTypeId = (typeof propertyTypeIds)[number];

export type FilterOperator =
  | "is"
  | "is_not"
  | "contains"
  | "does_not_contain"
  | "starts_with"
  | "ends_with"
  | "is_empty"
  | "is_not_empty"
  | "equals"
  | "not_equals"
  | "greater_than"
  | "less_than"
  | "greater_than_or_equal"
  | "less_than_or_equal"
  | "is_before"
  | "is_after"
  | "is_on_or_before"
  | "is_on_or_after"
  | "is_within"
  | "group_is"
  | "group_is_not";

export const filterOperatorLabels: Record<FilterOperator, string> = {
  is: "Is",
  is_not: "Is not",
  contains: "Contains",
  does_not_contain: "Does not contain",
  starts_with: "Starts with",
  ends_with: "Ends with",
  is_empty: "Is empty",
  is_not_empty: "Is not empty",
  equals: "=",
  not_equals: "≠",
  greater_than: ">",
  less_than: "<",
  greater_than_or_equal: "≥",
  less_than_or_equal: "≤",
  is_before: "Is before",
  is_after: "Is after",
  is_on_or_before: "Is on or before",
  is_on_or_after: "Is on or after",
  is_within: "Is within",
  group_is: "Group is",
  group_is_not: "Group is not",
};

export const unaryOperators: FilterOperator[] = ["is_empty", "is_not_empty"];

export type SqlFragment = { sql: string; params: unknown[] };

export type CompileCtx = {
  alias: string;
  operator: FilterOperator;
  operand: any;
  config: any;
  options?: SelectOptionDTO[];
  now: Date;
  userId?: string | null;
  timezone?: string;
  weekStart?: 0 | 1;
};

export type EvalCtx = {
  operator: FilterOperator;
  operand: any;
  config: any;
  options?: SelectOptionDTO[];
  now: Date;
  userId?: string | null;
  timezone?: string;
  weekStart?: 0 | 1;
};

export type SerialisedValue = {
  json: unknown;
  text: string | null;
  number: number | null;
  date: string | null;
  dateEnd: string | null;
};

export type PropertyCore<Config = any, Value = any> = {
  id: PropertyTypeId;
  label: string;
  icon: string;
  group: "basic" | "advanced" | "computed";
  isComputed?: boolean;
  hasOptions?: boolean;
  defaultConfig(): Config;
  empty(): Value;
  isEmpty(value: Value, config: Config): boolean;
  toText(value: Value, config: Config, ctx?: LookupCtx): string;
  toNumber?(value: Value, config: Config): number | null;
  toDate?(value: Value, config: Config): { start: string; end?: string } | null;
  parse(input: string, config: Config, ctx?: LookupCtx): Value | undefined;
  validate(
    value: unknown,
    config: Config,
  ): { ok: true; value: Value } | { ok: false; error: string };
  serialise(value: Value, config: Config, ctx?: LookupCtx): SerialisedValue;
  filterOperators: FilterOperator[];
  compile(ctx: CompileCtx): SqlFragment | null;
  matches(value: Value, ctx: EvalCtx): boolean;
  sortKey(value: Value, config: Config, ctx?: LookupCtx): string | number | null;
  aggregations: AggregationId[];
  groupKeys?(value: Value, config: Config): { key: string; label: string; color?: string }[];
  formSupported?: boolean;
};

export type LookupCtx = {
  users?: Map<string, { id: string; name: string; avatarUrl?: string | null }>;
  pages?: Map<string, { id: string; title: string; icon?: any; archived?: true }>;
  files?: Map<string, { id: string; name: string; mime: string }>;
  options?: SelectOptionDTO[];
  property?: PropertyDTO;
};
