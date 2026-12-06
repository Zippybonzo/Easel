import { databaseDraft, linesDraft, tableDraft, titleAbove } from "@/editor/to-database";
import { describe, expect, it } from "vitest";

const text = (t: string) => [{ type: "text", text: t, styles: {} }];
const cell = (t: string) => ({ type: "tableCell", content: text(t) });
const table = (rows: string[][], headerRows?: number) => ({
  type: "table",
  content: {
    type: "tableContent",
    ...(headerRows !== undefined ? { headerRows } : {}),
    rows: rows.map((r) => ({ cells: r.map(cell) })),
  },
});
const line = (
  type: string,
  t: string,
  props: Record<string, unknown> = {},
  children: any[] = [],
) => ({
  type,
  props,
  content: text(t),
  children,
});

describe("tableDraft", () => {
  it("names columns from the header row and keeps the rest as rows", () => {
    const draft = tableDraft(
      table(
        [
          ["Vendor", "Status", "Amount"],
          ["Acme", "Paid", "1200"],
          ["Globex", "Pending", "450"],
        ],
        1,
      ),
      "Vendors",
    );
    expect(draft).toEqual({
      title: "Vendors",
      columns: [{ name: "Vendor" }, { name: "Status" }, { name: "Amount" }],
      rows: [
        ["Acme", "Paid", "1200"],
        ["Globex", "Pending", "450"],
      ],
    });
  });

  it("reads a first row of distinct labels as the header even without the header option", () => {
    const draft = tableDraft(
      table([
        ["Task", "Due"],
        ["Book room", "2026-11-20"],
      ]),
    );
    expect(draft?.columns.map((c) => c.name)).toEqual(["Task", "Due"]);
    expect(draft?.rows).toEqual([["Book room", "2026-11-20"]]);
  });

  it("keeps every row when the first one is data, naming columns itself", () => {
    const draft = tableDraft(
      table([
        ["Apples", "3"],
        ["Pears", "5"],
      ]),
    );
    expect(draft?.columns.map((c) => c.name)).toEqual(["Name", "Column 2"]);
    expect(draft?.rows).toHaveLength(2);
  });

  it("drops empty rows and trailing empty columns, and pads short rows", () => {
    const draft = tableDraft(
      table(
        [
          ["Name", "Note", ""],
          ["A", "", ""],
          ["", "", ""],
          ["B", "x", ""],
        ],
        1,
      ),
    );
    expect(draft?.columns.map((c) => c.name)).toEqual(["Name", "Note"]);
    expect(draft?.rows).toEqual([
      ["A", ""],
      ["B", "x"],
    ]);
  });

  it("gives repeated or blank header names their own", () => {
    const draft = tableDraft(
      table(
        [
          ["Name", "Name", ""],
          ["a", "b", "c"],
        ],
        1,
      ),
    );
    expect(draft?.columns.map((c) => c.name)).toEqual(["Name", "Name 2", "Column 3"]);
  });

  it("reads cells in the older bare-array shape", () => {
    const draft = tableDraft({
      type: "table",
      content: {
        type: "tableContent",
        headerRows: 1,
        rows: [{ cells: [text("A")] }, { cells: [text("x")] }],
      },
    });
    expect(draft?.rows).toEqual([["x"]]);
  });

  it("refuses anything that is not a table", () => {
    expect(tableDraft(line("paragraph", "hi"))).toBeNull();
    expect(tableDraft({ type: "table", content: { rows: [] } })).toBeNull();
  });
});

describe("linesDraft", () => {
  it("makes a row of each line", () => {
    const draft = linesDraft(
      [line("bulletListItem", "Apples"), line("bulletListItem", "Pears"), line("paragraph", "  ")],
      "Groceries",
    );
    expect(draft).toEqual({
      title: "Groceries",
      columns: [{ name: "Name" }],
      rows: [["Apples"], ["Pears"]],
    });
  });

  it("keeps whether each to-do is done", () => {
    const draft = linesDraft([
      line("checkListItem", "Call Sam", { checked: false }),
      line("checkListItem", "Send invoice", { checked: true }),
      line("paragraph", "Book room"),
    ]);
    expect(draft?.columns).toEqual([{ name: "Name" }, { name: "Done", type: "checkbox" }]);
    expect(draft?.rows).toEqual([
      ["Call Sam", "false"],
      ["Send invoice", "true"],
      ["Book room", "false"],
    ]);
  });

  it("leaves lines with nested blocks, other block types and single lines alone", () => {
    expect(
      linesDraft([
        line("bulletListItem", "A", {}, [line("paragraph", "x")]),
        line("bulletListItem", "B"),
      ]),
    ).toBeNull();
    expect(linesDraft([line("heading", "A"), line("paragraph", "B")])).toBeNull();
    expect(linesDraft([line("paragraph", "Only one")])).toBeNull();
  });
});

describe("databaseDraft", () => {
  it("takes one table, or lines", () => {
    expect(databaseDraft([table([["a"], ["b"]])])?.rows).toHaveLength(2);
    expect(databaseDraft([line("paragraph", "a"), line("paragraph", "b")])?.rows).toHaveLength(2);
    expect(databaseDraft([table([["a"]]), line("paragraph", "b")])).toBeNull();
  });
});

describe("titleAbove", () => {
  it("names the database after a heading right above it", () => {
    expect(titleAbove(line("heading", "Vendors"))).toBe("Vendors");
    expect(titleAbove(line("paragraph", "Some text"))).toBe("");
    expect(titleAbove(undefined)).toBe("");
  });
});
