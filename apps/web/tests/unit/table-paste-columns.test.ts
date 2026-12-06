import type { PropertyDTO } from "@/database/types";
import {
  MAX_NEW_COLUMNS,
  inferColumn,
  isNewColumn,
  looksLikeHeader,
  planColumns,
} from "@/database/views/table/paste-columns";
import { describe, expect, it } from "vitest";

const prop = (id: string, name: string, type: string): PropertyDTO =>
  ({ id, name, type, config: {}, options: [] }) as unknown as PropertyDTO;
const name = prop("t", "Name", "title");
const status = prop("s", "Status", "status");
const fresh = [name, status];
const ctx = { members: [{ id: "u1", name: "Ada Lovelace", username: "ada" }] };

const sheet = [
  ["Company", "Contact", "Email", "Deal size", "Stage", "Close date"],
  ["Acme", "Ada Lovelace", "ada@acme.com", "$12,000", "Lead", "2026-12-01"],
  ["Globex", "Kit Ng", "kit@globex.io", "$4,500", "Won", "2026-11-20"],
  ["Initech", "Nova P", "nova@initech.com", "$9,900", "Lead", "2027-01-15"],
];

describe("inferColumn", () => {
  it("reads the type from the values", () => {
    expect(inferColumn("Email", ["ada@acme.com", "kit@globex.io"])).toEqual({
      name: "Email",
      type: "email",
    });
    expect(inferColumn("Close date", ["2026-12-01", "2026-11-20"]).type).toBe("date");
    expect(inferColumn("Deal size", ["$12,000", "$4,500"])).toEqual({
      name: "Deal size",
      type: "number",
      config: { format: "currency_usd" },
    });
    expect(inferColumn("Done", ["yes", "no"]).type).toBe("checkbox");
  });

  it("lets the name say what plain values don't", () => {
    expect(inferColumn("Budget", ["1200", "300"], []).config?.format).toMatch(/^currency_/);
    expect(inferColumn("Phone", ["5551234567", "5559876543"]).type).toBe("phone");
    expect(inferColumn("Priority", ["High", "Low"])).toEqual({
      name: "Priority",
      type: "select",
      options: [{ name: "High" }, { name: "Low" }],
    });
    expect(inferColumn("Tags", ["a, b", "b; c"]).options).toEqual([
      { name: "a" },
      { name: "b" },
      { name: "c" },
    ]);
  });

  it("only makes a person column when every value is a member", () => {
    expect(inferColumn("Owner", ["Ada Lovelace", "@ada"], ctx.members).type).toBe("person");
    expect(inferColumn("Owner", ["Ada Lovelace", "Someone else"], ctx.members).type).toBe("text");
  });

  it("turns a few repeating words into a select, and anything else into text", () => {
    expect(inferColumn("Stage", ["Lead", "Won", "Lead"]).type).toBe("select");
    expect(inferColumn("Phase", ["Lead", "Won", "Lead"]).options).toHaveLength(2);
    expect(inferColumn("Contact", ["Ada", "Kit", "Nova"]).type).toBe("text");
    expect(inferColumn("Notes", ["one", "two", "one"], []).type).toBe("select");
    expect(inferColumn("", ["one", "two", "three"])).toEqual({ name: "", type: "text" });
  });

  it("never loses a value to a type it doesn't fit", () => {
    expect(inferColumn("Due date", ["soon", "2026-01-02"]).type).toBe("text");
    expect(inferColumn("Website", ["acme", "globex"]).type).toBe("text");
  });

  it("keeps an empty column's type from its name", () => {
    expect(inferColumn("Due date", ["", " "]).type).toBe("date");
    expect(inferColumn("Created", []).type).toBe("text");
  });
});

describe("looksLikeHeader", () => {
  it("sees a header that names a property", () => {
    expect(looksLikeHeader([["Name"], ["Buy milk"]], fresh)).toBe(true);
  });

  it("sees a header over typed values", () => {
    expect(looksLikeHeader(sheet, fresh)).toBe(true);
    expect(
      looksLikeHeader(
        [
          ["Item", "Cost"],
          ["a", "3"],
        ],
        fresh,
      ),
    ).toBe(true);
  });

  it("sees a wide header of type words", () => {
    expect(
      looksLikeHeader(
        [
          ["Owner", "Priority", "Tags"],
          ["Ada", "High", "x"],
        ],
        fresh,
      ),
    ).toBe(true);
  });

  it("leaves rows alone", () => {
    expect(looksLikeHeader([["Buy milk"], ["Update status"]], fresh)).toBe(false);
    expect(
      looksLikeHeader(
        [
          ["Review budget", "Ada"],
          ["Ship", "Kit"],
        ],
        fresh,
      ),
    ).toBe(false);
    expect(
      looksLikeHeader(
        [
          ["Review budget", "2026-01-02"],
          ["Ship", "2026-02-03"],
        ],
        fresh,
      ),
    ).toBe(false);
    expect(looksLikeHeader([["Only one line"]], fresh)).toBe(false);
    expect(
      looksLikeHeader(
        [
          ["a", "a"],
          ["1", "2"],
        ],
        fresh,
      ),
    ).toBe(false);
  });
});

describe("planColumns", () => {
  it("builds a fresh table from a sheet with a header", () => {
    const plan = planColumns({
      matrix: sheet,
      anchorCol: 0,
      visible: fresh,
      all: fresh,
      append: true,
      fresh: true,
      ctx,
    });
    expect(plan.byName).toBe(true);
    expect(plan.body).toHaveLength(3);
    expect(plan.titleName).toBe("Company");
    expect(plan.targets[0]).toBe(name);
    const added = plan.targets.slice(1);
    expect(added.every(isNewColumn)).toBe(true);
    expect(added.map((t) => (isNewColumn(t) ? [t.name, t.type] : null))).toEqual([
      ["Contact", "text"],
      ["Email", "email"],
      ["Deal size", "number"],
      ["Stage", "select"],
      ["Close date", "date"],
    ]);
  });

  it("lines columns up by name, in any order", () => {
    const due = prop("d", "Due", "date");
    const plan = planColumns({
      matrix: [
        ["Status", "Name", "Due"],
        ["Done", "Write intro", "2026-01-02"],
      ],
      anchorCol: 0,
      visible: [name, due, status],
      all: [name, status, due],
      append: true,
      ctx,
    });
    expect(plan.targets).toEqual([status, name, due]);
    expect(plan.titleName).toBeNull();
  });

  it("only renames a table's default title, and only when it's fresh", () => {
    const run = (title: PropertyDTO, isFresh: boolean) =>
      planColumns({
        matrix: sheet,
        anchorCol: 0,
        visible: [title],
        all: [title],
        append: true,
        fresh: isFresh,
        ctx,
      }).titleName;
    expect(run(name, false)).toBeNull();
    expect(run(prop("t", "Task", "title"), true)).toBeNull();
  });

  it("goes by position when it isn't adding rows, and adds columns past the end", () => {
    const amount = prop("a", "Amount", "number");
    const plan = planColumns({
      matrix: [
        ["Name", "Amount", "Email"],
        ["a", "1", "a@x.io"],
      ],
      anchorCol: 0,
      visible: [name, amount],
      all: [name, amount],
      append: false,
      ctx,
    });
    expect(plan.byName).toBe(false);
    expect(plan.body).toEqual([["a", "1", "a@x.io"]]);
    expect(plan.targets.slice(0, 2)).toEqual([name, amount]);
    expect(plan.targets[2]).toEqual({ name: "Email", type: "email" });
  });

  it("names a column past the end after its type when there's no header", () => {
    const plan = planColumns({
      matrix: [
        ["a", "x"],
        ["b", ""],
      ],
      anchorCol: 0,
      visible: [name],
      all: [name],
      append: false,
      ctx,
    });
    expect(plan.targets[1]).toEqual({ name: "", type: "text" });
  });

  it("skips empty columns past the end and caps how many it adds", () => {
    const blank = planColumns({
      matrix: [["a", ""]],
      anchorCol: 0,
      visible: [name],
      all: [name],
      append: false,
      ctx,
    });
    expect(blank.targets[1]).toBeNull();
    const wide = planColumns({
      matrix: [Array.from({ length: MAX_NEW_COLUMNS + 5 }, (_, i) => `v${i}`)],
      anchorCol: 0,
      visible: [name],
      all: [name],
      append: false,
      ctx,
    });
    expect(wide.targets.filter(isNewColumn)).toHaveLength(MAX_NEW_COLUMNS);
  });

  it("leaves out blank lines when adding rows", () => {
    const plan = planColumns({
      matrix: [["Buy milk"], [""], ["Call Ada"]],
      anchorCol: 0,
      visible: fresh,
      all: fresh,
      append: true,
      ctx,
    });
    expect(plan.body).toEqual([["Buy milk"], ["Call Ada"]]);
    expect(plan.targets).toEqual([name]);
  });
});

describe("importing a file", () => {
  it("always reads its first line as the header", () => {
    const plan = planColumns({
      matrix: [
        ["Task", "Notes"],
        ["Write intro", "short"],
      ],
      anchorCol: 0,
      visible: [name],
      all: fresh,
      append: true,
      header: true,
      ctx,
    });
    expect(plan.byName).toBe(true);
    expect(plan.body).toEqual([["Write intro", "short"]]);
    expect(plan.targets[1]).toEqual({ name: "Notes", type: "text" });
  });
});

describe("an untouched starter Status", () => {
  const starter = {
    ...status,
    options: [{ name: "Not started" }, { name: "In progress" }, { name: "Done" }],
  } as unknown as PropertyDTO;
  const plan = (matrix: string[][], isFresh = true) =>
    planColumns({
      matrix,
      anchorCol: 0,
      visible: [name, starter],
      all: [name, starter],
      append: true,
      fresh: isFresh,
      ctx,
    });

  it("doesn't take a column of other words as options", () => {
    const { targets } = plan([
      ["Acme", "Lead"],
      ["Globex", "Won"],
      ["Initech", "Lead"],
    ]);
    expect(isNewColumn(targets[1])).toBe(true);
  });

  it("still takes a column of its own statuses", () => {
    const { targets } = plan([
      ["a", "Done"],
      ["b", "In progress"],
    ]);
    expect(targets[1]).toBe(starter);
  });

  it("is left alone once the table has rows", () => {
    const { targets } = plan(
      [
        ["Acme", "Lead"],
        ["Globex", "Won"],
      ],
      false,
    );
    expect(targets[1]).toBe(starter);
  });
});
