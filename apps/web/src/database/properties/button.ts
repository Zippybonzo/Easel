import type { PropertyCore } from "./registry.types";

export type ButtonAction =
  | { type: "insert_blocks"; blocks: any[]; position: "after" | "inside" }
  | {
      type: "add_page";
      databaseId: string;
      values: Record<string, any>;
      open: "none" | "side" | "center" | "full";
    }
  | { type: "open_page"; pageId: string; openAs: "side" | "center" | "full" }
  | {
      type: "edit_property";
      databaseId: string;
      filter?: any;
      values: Record<string, any>;
      target: "self" | "filtered";
    };

export type ButtonConfig = {
  label: string;
  actions: ButtonAction[];
  style?: "default" | "primary";
};
export type ButtonValue = null;

export const buttonProperty: PropertyCore<ButtonConfig, ButtonValue> = {
  id: "button",
  label: "Button",
  icon: "MousePointerClick",
  group: "advanced",
  isComputed: true,
  defaultConfig: () => ({ label: "Click", actions: [], style: "default" }),
  empty: () => null,
  isEmpty: () => true,
  toText: (_v, cfg) => cfg.label ?? "",
  parse: () => undefined,
  validate: () => ({ ok: true, value: null }),
  serialise: () => ({ json: null, text: null, number: null, date: null, dateEnd: null }),
  filterOperators: [],
  compile: () => null,
  matches: () => true,
  sortKey: () => null,
  aggregations: ["none", "count_all"],
};
