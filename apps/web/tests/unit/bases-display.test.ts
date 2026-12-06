import type { BaseField, BaseTable, FieldType, ViewConfig } from "@/bases/types";
import { cardFieldState } from "@/bases/ui/grid/layout";
import { recordColor } from "@/bases/ui/record-color";
import { COMPUTED_DIGITS, formatNumberValue, lookupItemText, valueToText } from "@/bases/values";
import { describe, expect, it } from "vitest";

const field = (
  id: string,
  type: FieldType,
  config: BaseField["config"] = {},
  name = id,
): BaseField => ({ id, tableId: "t", name, type, config, position: 0 });

const status = field("status", "single_select", {
  options: [
    { id: "o1", name: "Todo", color: "gray" },
    { id: "o2", name: "Done", color: "green" },
  ],
});
const owner = field("owner", "user");
const done = field("done", "checkbox");
const files = field("files", "attachment");
const company = field("company", "link");
const budget = field("budget", "currency", { symbol: "£", precision: 0 });

describe("lookup values as text", () => {
  const byId = new Map([status, owner, done, files, company, budget].map((f) => [f.id, f]));
  const ctx = {
    fieldById: (id: string) => byId.get(id),
    userName: (id: string) => ({ u1: "Ada", u2: "Kit" })[id] ?? id,
  };
  const lookup = (target: string) => field("look", "lookup", { fieldId: target });

  it("reads select options by name, not by stored id", () => {
    expect(valueToText(lookup("status"), ["o2", "o1"], ctx)).toBe("Done, Todo");
  });

  it("reads people by name", () => {
    expect(valueToText(lookup("owner"), ["u1", "u2"], ctx)).toBe("Ada, Kit");
  });

  it("reads checkboxes, attachments and links", () => {
    expect(valueToText(lookup("done"), [true, false], ctx)).toBe("checked, unchecked");
    expect(
      valueToText(lookup("files"), [{ id: "f", name: "brief.pdf", mime: "", size: 1 }], ctx),
    ).toBe("brief.pdf");
    expect(valueToText(lookup("company"), [{ id: 7, label: "" }], ctx)).toBe("#7");
  });

  it("drops an option that no longer exists rather than printing its id", () => {
    expect(valueToText(lookup("status"), ["gone", "o1"], ctx)).toBe("Todo");
  });

  it("falls back to the raw value when the target field is unknown", () => {
    expect(valueToText(lookup("missing"), ["plain", 4], ctx)).toBe("plain, 4");
    expect(lookupItemText(undefined, { id: 1 })).toBe("");
  });
});

describe("number formatting", () => {
  const plain = field("n", "number");

  it("keeps the digits someone typed", () => {
    expect(formatNumberValue(plain, 1.23456789)).toBe("1.23456789");
  });

  it("rounds a computed number that has no precision of its own", () => {
    expect(formatNumberValue(plain, 31.4619662921, COMPUTED_DIGITS)).toBe("31.462");
    expect(formatNumberValue(plain, 12, COMPUTED_DIGITS)).toBe("12");
  });

  it("lets a set precision win over the automatic one", () => {
    expect(formatNumberValue(field("n", "number", { precision: 1 }), 31.46, COMPUTED_DIGITS)).toBe(
      "31.5",
    );
    expect(formatNumberValue(budget, 39039.4)).toBe("£39,039");
  });
});

describe("card fields", () => {
  const table: BaseTable = { id: "t", name: "T", position: 0, primaryFieldId: "name" };
  const fields = [
    field("name", "text"),
    status,
    field("a", "text"),
    field("b", "text"),
    field("c", "text"),
    field("d", "text"),
    field("e", "text"),
    field("run", "button"),
  ];
  const ids = (list: BaseField[]) => list.map((f) => f.id);

  it("shows the first few fields until someone chooses", () => {
    const state = cardFieldState(fields, table, { stackFieldId: "status" }, "kanban");
    expect(ids(state.shown)).toEqual(["a", "b", "c", "d"]);
    expect([...state.hidden]).toEqual(["e"]);
  });

  it("never offers the title, the stack field or a button", () => {
    const state = cardFieldState(fields, table, { stackFieldId: "status" }, "kanban");
    expect(ids(state.candidates)).toEqual(["a", "b", "c", "d", "e"]);
    // A gallery has no stack field, so the select is an ordinary card field there.
    expect(ids(cardFieldState(fields, table, {}, "gallery").candidates)).toContain("status");
  });

  it("follows the view exactly once it has been configured", () => {
    const config: ViewConfig = { stackFieldId: "status", hidden: ["a", "b"] };
    expect(ids(cardFieldState(fields, table, config, "kanban").shown)).toEqual(["c", "d", "e"]);
    expect(ids(cardFieldState(fields, table, { hidden: [] }, "gallery").shown)).toHaveLength(6);
  });
});

describe("record colour", () => {
  const fields = new Map([status, done].map((f) => [f.id, f]));

  it("takes the option's colour when colouring by a select field", () => {
    expect(recordColor({ colorBySelect: "status" }, fields, { cells: { status: "o2" } })).toBe(
      "green",
    );
    expect(
      recordColor({ colorBySelect: "status" }, fields, { cells: { status: null } }),
    ).toBeNull();
  });

  it("takes the first matching rule", () => {
    const rule = (color: string, value: string) => ({
      id: color,
      color,
      filter: { op: "and" as const, conditions: [{ fieldId: "status", operator: "is", value }] },
    });
    const config = { colorRules: [rule("red", "o1"), rule("blue", "o2")] };
    expect(recordColor(config, fields, { cells: { status: "o2" } })).toBe("blue");
    expect(recordColor(config, fields, { cells: { status: "o1" } })).toBe("red");
  });

  it("ignores a rule that has no conditions yet", () => {
    const config = {
      colorRules: [{ id: "r", color: "red", filter: { op: "and" as const, conditions: [] } }],
    };
    expect(recordColor(config, fields, { cells: { status: "o1" } })).toBeNull();
  });
});
