import {
  gridFromFile,
  gridFromText,
  gridSummary,
  isBlankEditorDocument,
  tableBlockOf,
  textBlocksOf,
} from "@/editor/paste-table";
import { tableDraft } from "@/editor/to-database";
import { describe, expect, it } from "vitest";

describe("gridFromText", () => {
  it("reads a spreadsheet range (tabs) with its header", () => {
    const grid = gridFromText("Name\tPrice\tIn stock\nApples\t1.20\tyes\nPears\t0.90\tno\n");
    expect(grid).toEqual({
      rows: [
        ["Name", "Price", "In stock"],
        ["Apples", "1.20", "yes"],
        ["Pears", "0.90", "no"],
      ],
      header: true,
      source: "tab",
    });
  });

  it("takes two rows of tabs as a range, and Windows line ends", () => {
    expect(gridFromText("a\tb\r\nc\td")?.rows).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("keeps empty cells in the middle and drops columns empty all the way down", () => {
    expect(gridFromText("Name\t\tNote\t\nA\t\tx\t\nB\t\t\t")?.rows).toEqual([
      ["Name", "", "Note"],
      ["A", "", "x"],
      ["B", "", ""],
    ]);
  });

  it("reads CSV with quotes and commas inside cells", () => {
    const grid = gridFromText('City,Country\n"Paris, Texas",USA\nLyon,France\n');
    expect(grid?.rows).toEqual([
      ["City", "Country"],
      ["Paris, Texas", "USA"],
      ["Lyon", "France"],
    ]);
    expect(grid?.source).toBe("comma");
  });

  it.each<[string, string]>([
    ["a single line", "a\tb\tc"],
    ["one column of lines", "apples\npears\nplums"],
    ["prose with commas over two lines", "Hi Sam, thanks for the notes.\nSee you, Ada"],
    ["prose with commas that do not line up", "One, two\nthree\nfour, five, six"],
    [
      "CSV-looking lines of long sentences",
      `${"word ".repeat(30)}, more\n${"word ".repeat(30)}, more\n${"word ".repeat(30)}, more`,
    ],
    ["text where only one line has a tab", "Title\nsome\ttext\nmore text\nand more\nend"],
    ["nothing", ""],
  ])("does not take %s for a table", (_name, text) => {
    expect(gridFromText(text)).toBeNull();
  });

  it("leaves a range too big for one database alone", () => {
    const rows = Array.from({ length: 260 }, (_, i) => `row ${i}\t${i}`).join("\n");
    expect(gridFromText(rows)).toBeNull();
  });

  it("says when the first row is data, not names", () => {
    expect(gridFromText("1\t2\n3\t4")?.header).toBe(false);
  });
});

describe("gridFromFile", () => {
  it("detects the delimiter and keeps a one-column list with its header", () => {
    expect(gridFromFile("Task\nWrite\nShip\n")).toEqual({
      rows: [["Task"], ["Write"], ["Ship"]],
      header: true,
      source: "file",
    });
    expect(gridFromFile("a;b\n1;2\n3;4")?.rows[0]).toEqual(["a", "b"]);
  });
  it("refuses a header-only or empty file", () => {
    expect(gridFromFile("only,a,header\n")).toBeNull();
    expect(gridFromFile("")).toBeNull();
  });
});

describe("blocks", () => {
  const grid = gridFromText("Name\tPrice\nApples\t1.20\nPears\t0.90")!;

  it("shows the grid as a table the database conversion reads the same way", () => {
    const block = tableBlockOf(grid);
    expect(block.content.headerRows).toBe(1);
    const draft = tableDraft(
      {
        ...block,
        content: {
          ...block.content,
          rows: block.content.rows.map((r) => ({
            cells: r.cells.map((c) => [{ type: "text", text: c }]),
          })),
        },
      },
      "",
    );
    expect(draft?.columns.map((c) => c.name)).toEqual(["Name", "Price"]);
    expect(draft?.rows).toEqual([
      ["Apples", "1.20"],
      ["Pears", "0.90"],
    ]);
  });

  it("puts the lines back as text the way they were pasted", () => {
    expect(textBlocksOf(grid).map((b) => b.content[0]!.text)).toEqual([
      "Name\tPrice",
      "Apples\t1.20",
      "Pears\t0.90",
    ]);
  });

  it("summarises what the database would hold", () => {
    expect(gridSummary(grid)).toBe("2 rows · 2 columns");
  });
});

describe("isBlankEditorDocument", () => {
  it("is true for empty paragraphs only", () => {
    expect(isBlankEditorDocument([])).toBe(true);
    expect(isBlankEditorDocument([{ type: "paragraph", content: [] }])).toBe(true);
    expect(
      isBlankEditorDocument([{ type: "paragraph", content: [{ type: "text", text: "  " }] }]),
    ).toBe(true);
    expect(
      isBlankEditorDocument([{ type: "paragraph", content: [{ type: "text", text: "x" }] }]),
    ).toBe(false);
    expect(isBlankEditorDocument([{ type: "heading", content: [] }])).toBe(false);
    expect(
      isBlankEditorDocument([
        { type: "paragraph", content: [{ type: "mention", props: { kind: "user" } }] },
      ]),
    ).toBe(false);
  });
});
