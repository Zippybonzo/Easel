import { MAX_DEPTH, nestedDelay, zAutomationInput } from "@/bases/automations";
import {
  detectDelimiter,
  headerNames,
  jsonToRows,
  parseDelimited,
  parseTsv,
  toCsv,
  toTsv,
} from "@/bases/csv";
import { evaluateFilter } from "@/bases/filter-eval";
import { type FormConfig, prefillFromQuery, toPublicForm, validateAnswers } from "@/bases/forms";
import { inferType } from "@/bases/infer";
import { resolveDateRange } from "@/bases/operators";
import { cronField, nextRunAt, parseCron } from "@/bases/schedule";
import {
  evaluateConditions,
  renderTemplate,
  resolvePath,
  resolveTemplate,
  tokensIn,
} from "@/bases/template";
import type { BaseField, BaseTable, FieldType } from "@/bases/types";
import {
  ValueError,
  coerceForStorage,
  fromStorage,
  normaliseDate,
  parseNumberText,
  parseText,
  valueToText,
} from "@/bases/values";
import { dateStyles, parseSharedStrings, parseSheet, readXlsx } from "@/bases/xlsx";
import { matchTriggers } from "@/server/bases/automations/trigger";
import { googleSheetCsvUrl } from "@/server/bases/connectors/sources";
import {
  IdentifierError,
  assertId,
  columnName,
  prefixFor,
  quoteColumn,
  quoteTable,
  tableName,
} from "@/server/bases/ident";
import {
  type CompileContext,
  aggregateSql,
  filterSql,
  orderSql,
  searchSql,
  valueExpr,
} from "@/server/bases/sql";
import { describe, expect, it } from "vitest";

const T1 = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const T2 = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
const id = (n: number) =>
  `01ARZ3NDEKTSV4RRFFQ69G5F${String(n).padStart(2, "0")}`.replace(/[ILOU]/g, "A");
const field = (
  n: number,
  type: FieldType,
  config: BaseField["config"] = {},
  tableId = T1,
  name = `F${n}`,
): BaseField => ({
  id: id(n),
  tableId,
  name,
  type,
  config,
  position: n,
});

const fields = [
  field(1, "text", {}, T1, "Name"),
  field(2, "number", {}, T1, "Amount"),
  field(
    3,
    "single_select",
    {
      options: [
        { id: "a", name: "Open", color: "blue" },
        { id: "b", name: "Done", color: "green" },
      ],
    },
    T1,
    "Status",
  ),
  field(
    4,
    "multi_select",
    {
      options: [
        { id: "x", name: "Red", color: "red" },
        { id: "y", name: "Blue", color: "blue" },
      ],
    },
    T1,
    "Tags",
  ),
  field(5, "date", {}, T1, "Due"),
  field(6, "checkbox", {}, T1, "Done"),
  field(7, "link", { tableId: T2, junction: id(7), side: "a" }, T1, "Company"),
  field(8, "text", {}, T2, "Company name"),
  field(9, "rollup", { linkFieldId: id(7), fieldId: id(10), fn: "sum" }, T1, "Total"),
  field(10, "number", {}, T2, "Size"),
  field(11, "email", {}, T1, "Email"),
  field(12, "user", { multiple: true }, T1, "Owner"),
];
const tables: BaseTable[] = [
  { id: T1, name: "Deals", position: 1, primaryFieldId: id(1) },
  { id: T2, name: "Companies", position: 2, primaryFieldId: id(8) },
];
const ctx: CompileContext = {
  prefix: prefixFor(T1, true),
  tables: new Map(tables.map((t) => [t.id, t])),
  fields: new Map(fields.map((f) => [f.id, f])),
  me: "user-1",
  now: new Date("2026-03-10T12:00:00Z"),
};
const byId = new Map(fields.map((f) => [f.id, f]));
const HOSTILE = `x"; DROP TABLE users; --`;

describe("identifiers", () => {
  it("only accepts server-generated ids", () => {
    expect(assertId(T1)).toBe(T1);
    for (const bad of ["", "abc", `${T1}"`, HOSTILE, "01arz3ndektsv4rrffq69g5fav", null, 5])
      expect(() => assertId(bad)).toThrow(IdentifierError);
    expect(() => tableName(HOSTILE)).toThrow(IdentifierError);
    expect(() => columnName("c_1; --")).toThrow(IdentifierError);
  });
  it("quotes only well-formed table and column names", () => {
    expect(quoteTable("", tableName(T1))).toBe(`"t_${T1.toLowerCase()}"`);
    expect(quoteTable(prefixFor(T1, true), "_fields")).toBe(`"bx_${T1.toLowerCase()}__fields"`);
    expect(quoteColumn(columnName(T1))).toBe(`"c_${T1.toLowerCase()}"`);
    for (const bad of ["users", "t_x", `t_${T1.toLowerCase()}"; --`, "_Fields", "sqlite_master"])
      expect(() => quoteTable("", bad)).toThrow(IdentifierError);
    expect(() => quoteTable("bx_evil_", "_fields")).toThrow(IdentifierError);
    for (const bad of ["name", "c_abc", `id"`, "rowid; --"])
      expect(() => quoteColumn(bad)).toThrow(IdentifierError);
  });
});

describe("sql compiler", () => {
  it("binds every value and never interpolates user text", () => {
    const sql = filterSql(ctx, {
      op: "and",
      conditions: [
        { fieldId: id(1), operator: "contains", value: HOSTILE },
        { fieldId: id(3), operator: "is_any_of", value: [HOSTILE, "a"] },
        { fieldId: id(4), operator: "has_any_of", value: [HOSTILE] },
        { fieldId: id(2), operator: "gte", value: 10 },
      ],
    })!;
    expect(sql.text).not.toContain("DROP");
    expect(sql.params).toContain(HOSTILE);
    expect(sql.params).toContain(10);
    expect(sql.text.split("?").length - 1).toBe(sql.params.length);
    const search = searchSql(
      ctx,
      fields.filter((f) => f.tableId === T1),
      HOSTILE,
    )!;
    expect(search.text).not.toContain("DROP");
    expect(search.params.at(-1)).toBe(HOSTILE);
  });
  it("ignores unknown fields, unknown operators and incomplete conditions", () => {
    expect(
      filterSql(ctx, { op: "and", conditions: [{ fieldId: HOSTILE, operator: "is", value: 1 }] }),
    ).toBeNull();
    expect(
      filterSql(ctx, {
        op: "and",
        conditions: [{ fieldId: id(1), operator: HOSTILE, value: "x" }],
      }),
    ).toBeNull();
    expect(
      filterSql(ctx, { op: "and", conditions: [{ fieldId: id(1), operator: "contains" }] }),
    ).toBeNull();
    expect(
      filterSql(ctx, { op: "and", conditions: [{ fieldId: id(2), operator: "gt", value: "abc" }] }),
    ).toBeNull();
    expect(filterSql(ctx, null)).toBeNull();
  });
  it("nests and/or groups", () => {
    const sql = filterSql(ctx, {
      op: "or",
      conditions: [
        { fieldId: id(6), operator: "checked" },
        {
          op: "and",
          conditions: [
            { fieldId: id(2), operator: "lt", value: 5 },
            { fieldId: id(5), operator: "is_before", value: { mode: "today" } },
          ],
        },
      ],
    })!;
    expect(sql.text).toMatch(/\) OR \(\(/);
    expect(sql.text).toContain(" AND ");
    expect(sql.params).toEqual([5, "2026-03-10"]);
  });
  it("resolves 'me' and compiles links and rollups through the junction table", () => {
    const me = filterSql(ctx, {
      op: "and",
      conditions: [{ fieldId: id(12), operator: "has_any_of", value: ["me"] }],
    })!;
    expect(me.params).toEqual([JSON.stringify(["user-1"])]);
    const rollup = valueExpr(ctx, byId.get(id(9))!);
    expect(rollup.text).toContain("TOTAL(");
    expect(rollup.text).toContain(`"bx_${T1.toLowerCase()}_l_${id(7).toLowerCase()}"`);
    expect(rollup.text).toContain(`"bx_${T1.toLowerCase()}_t_${T2.toLowerCase()}"`);
    expect(
      valueExpr(ctx, { ...byId.get(id(7))!, config: { tableId: HOSTILE, junction: id(7) } }).text,
    ).toBe("NULL");
  });
  it("orders with empties last and a stable id tiebreak, and skips unsortable fields", () => {
    const order = orderSql(ctx, [
      { fieldId: id(2), dir: "desc" },
      { fieldId: "nope", dir: "asc" },
    ]);
    // Ties fall back to the table's own row order (a dragged position, else the id).
    expect(order.text).toMatch(
      /IS NULL\) ASC, .* DESC, coalesce\(r\."_pos", r\."id"\) ASC, r\."id" ASC$/,
    );
    expect(orderSql(ctx, [], null, "id").text).toBe('r."id" ASC');
  });
  it("compiles aggregates per field kind", () => {
    expect(aggregateSql(ctx, byId.get(id(2))!, "sum")!.text).toMatch(/^TOTAL\(/);
    expect(aggregateSql(ctx, byId.get(id(1))!, "sum")).toBeNull();
    expect(aggregateSql(ctx, byId.get(id(5))!, "max")!.text).toMatch(/^MAX\(/);
    expect(aggregateSql(ctx, byId.get(id(6))!, "checked")!.text).toContain("= 1");
    expect(aggregateSql(ctx, byId.get(id(4))!, "empty")!.text).toContain("'[]'");
    expect(aggregateSql(ctx, byId.get(id(1))!, "none")).toBeNull();
  });
});

describe("filter evaluation matches the compiler's semantics", () => {
  const cells = {
    [id(1)]: "Acme renewal",
    [id(2)]: 12,
    [id(3)]: "a",
    [id(4)]: ["x"],
    [id(5)]: "2026-03-09",
    [id(6)]: false,
  };
  const run = (c: object) =>
    evaluateFilter({ op: "and", conditions: [c as never] }, cells, byId, {
      me: "user-1",
      now: ctx.now,
    });
  it("evaluates each operator family", () => {
    expect(run({ fieldId: id(1), operator: "contains", value: "ACME" })).toBe(true);
    expect(run({ fieldId: id(1), operator: "ends_with", value: "renewal" })).toBe(true);
    expect(run({ fieldId: id(2), operator: "gt", value: 12 })).toBe(false);
    expect(run({ fieldId: id(3), operator: "is_none_of", value: ["b"] })).toBe(true);
    expect(run({ fieldId: id(4), operator: "has_all_of", value: ["x", "y"] })).toBe(false);
    expect(run({ fieldId: id(5), operator: "is", value: { mode: "yesterday" } })).toBe(true);
    expect(run({ fieldId: id(6), operator: "unchecked" })).toBe(true);
    expect(run({ fieldId: id(1), operator: "contains" })).toBe(true);
  });
  it("combines groups", () => {
    expect(
      evaluateFilter(
        {
          op: "or",
          conditions: [
            { fieldId: id(2), operator: "gt", value: 100 },
            {
              op: "and",
              conditions: [
                { fieldId: id(3), operator: "is", value: "a" },
                { fieldId: id(6), operator: "unchecked" },
              ],
            },
          ],
        },
        cells,
        byId,
      ),
    ).toBe(true);
  });
  it("resolves relative dates in UTC days", () => {
    expect(resolveDateRange({ mode: "past_week" }, ctx.now)).toEqual({
      start: "2026-03-03",
      end: "2026-03-10",
    });
    expect(resolveDateRange({ mode: "this_month" }, ctx.now)).toEqual({
      start: "2026-03-01",
      end: "2026-03-31",
    });
    expect(resolveDateRange({ mode: "exact", date: "nope" }, ctx.now)).toBeNull();
  });
});

describe("values", () => {
  it("coerces per field type and rejects what does not fit", () => {
    expect(coerceForStorage(byId.get(id(2))!, "1,234.5")).toBe(1234.5);
    expect(coerceForStorage(byId.get(id(6))!, "yes")).toBe(1);
    expect(coerceForStorage(byId.get(id(3))!, "a")).toBe("a");
    expect(coerceForStorage(byId.get(id(4))!, ["x", "x", "y"])).toBe('["x","y"]');
    expect(coerceForStorage(byId.get(id(5))!, "3/9/2026")).toBe("2026-03-09");
    expect(coerceForStorage(field(20, "url"), "example.com")).toBe("https://example.com");
    expect(coerceForStorage(field(21, "rating", { max: 5 }), 9)).toBe(5);
    expect(coerceForStorage(byId.get(id(1))!, "")).toBeNull();
    expect(() => coerceForStorage(byId.get(id(2))!, "abc")).toThrow(ValueError);
    expect(() => coerceForStorage(byId.get(id(3))!, "zzz")).toThrow(/unknown option/);
    expect(() => coerceForStorage(byId.get(id(11))!, "not-an-email")).toThrow(/email/);
    expect(() => coerceForStorage(field(22, "url"), "javascript:alert(1)")).toThrow(ValueError);
    expect(() => coerceForStorage(field(23, "attachment"), [{ id: "nope" }])).toThrow(ValueError);
    expect(() => coerceForStorage(byId.get(id(9))!, 1)).toThrow(/computed/);
  });
  it("reads stored values back and renders text", () => {
    expect(fromStorage(byId.get(id(6))!, 1)).toBe(true);
    expect(fromStorage(byId.get(id(4))!, '["x"]')).toEqual(["x"]);
    expect(fromStorage(byId.get(id(4))!, "garbage")).toEqual([]);
    expect(valueToText(byId.get(id(3))!, "b")).toBe("Done");
    expect(valueToText(byId.get(id(4))!, ["x", "y"])).toBe("Red, Blue");
  });
  it("parses pasted and imported text", () => {
    expect(parseNumberText("(1,200)")).toBe(-1200);
    expect(parseNumberText("12%", true)).toBeCloseTo(0.12);
    expect(parseNumberText("12abc")).toBeNull();
    expect(normaliseDate("2026-02-30x", false)).toBeNull();
    expect(normaliseDate("31/01/2026", false)).toBe("2026-01-31");
    expect(normaliseDate("45000", false)).toBe("2023-03-15");
    expect(parseText(byId.get(id(3))!, "done")).toBe("b");
    expect(parseText(byId.get(id(3))!, "Nope")).toBeNull();
    expect(parseText(byId.get(id(4))!, 'Red, "Blue"')).toEqual(["x", "y"]);
  });
});

describe("csv, tsv and type inference", () => {
  it("parses quoted fields, embedded newlines and BOMs", () => {
    expect(parseDelimited('﻿a,b\r\n"x, y","line\nbreak"\n"he said ""hi""",3\n')).toEqual([
      ["a", "b"],
      ["x, y", "line\nbreak"],
      ['he said "hi"', "3"],
    ]);
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(parseDelimited("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(headerNames(["Name", "", "name"])).toEqual(["Name", "Column 2", "name 2"]);
  });
  it("round-trips the clipboard format and defuses formulas in CSV", () => {
    const rows = [
      ["a\tb", 'q"r'],
      ["plain", "two\nlines"],
    ];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
    expect(toCsv([["=SUM(A1)", "x,y"]])).toBe(`'=SUM(A1),"x,y"`);
    expect(
      jsonToRows({
        data: [
          { a: 1, b: [1, 2] },
          { a: 2, c: { d: 1 } },
        ],
      }),
    ).toEqual([
      ["a", "b", "c"],
      ["1", "1, 2", ""],
      ["2", "", '{"d":1}'],
    ]);
  });
  it("infers field types conservatively", () => {
    expect(inferType(["1", "2.50", "-3"])).toMatchObject({ type: "number", precision: 2 });
    expect(inferType(["1", "two"]).type).toBe("text");
    expect(inferType(["007", "012"]).type).toBe("text");
    expect(inferType(["$1,200.00", "$5"]).type).toBe("currency");
    expect(inferType(["12%", "5 %"]).type).toBe("percent");
    expect(inferType(["2026-01-02", "2026-03-04 10:30"])).toMatchObject({
      type: "date",
      includeTime: true,
    });
    expect(inferType(["a@b.co", "c@d.org"]).type).toBe("email");
    expect(inferType(["https://a.example", "www.b.example"]).type).toBe("url");
    expect(inferType(["true", "false", "yes"]).type).toBe("checkbox");
    expect(inferType(Array.from({ length: 12 }, (_, i) => ["Open", "Done"][i % 2]!))).toMatchObject(
      { type: "single_select", options: ["Open", "Done"] },
    );
    expect(inferType(["x".repeat(300)]).type).toBe("long_text");
    expect(inferType([]).type).toBe("text");
  });
});

function zip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name);
    const d = enc.encode(text);
    const local = new Uint8Array(30 + n.length + d.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint32(18, d.length, true);
    lv.setUint32(22, d.length, true);
    lv.setUint16(26, n.length, true);
    local.set(n, 30);
    local.set(d, 30 + n.length);
    const c = new Uint8Array(46 + n.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, d.length, true);
    cv.setUint32(24, d.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    c.set(n, 46);
    parts.push(local);
    central.push(c);
    offset += local.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let p = 0;
  for (const part of [...parts, ...central, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

describe("xlsx reader", () => {
  const styles = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
  it("reads shared strings, rich text, dates, booleans and sparse cells", () => {
    const strings = parseSharedStrings(
      "<sst><si><t>Name</t></si><si><r><t>Tom &amp; </t></r><r><t>Co</t></r></si></sst>",
    );
    expect(strings).toEqual(["Name", "Tom & Co"]);
    expect([...dateStyles(styles)]).toEqual([1, 2]);
    const rows = parseSheet(
      `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>When</t></is></c></row><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>4.5</v></c><c r="C3" s="1"><v>45000</v></c><c r="D3" t="b"><v>1</v></c></row></sheetData></worksheet>`,
      strings,
      dateStyles(styles),
    );
    expect(rows).toEqual([["Name", "", "When"], [], ["Tom & Co", "4.5", "2023-03-15", "true"]]);
  });
  it("opens a workbook with several sheets", async () => {
    const book = zip({
      "xl/workbook.xml": `<workbook xmlns:r="x"><sheets><sheet name="People" sheetId="1" r:id="rId1"/><sheet name="Orders &amp; more" sheetId="2" r:id="rId2"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
      "xl/sharedStrings.xml": "<sst><si><t>Ada</t></si></sst>",
      "xl/styles.xml": styles,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>36</v></c></row></sheetData></worksheet>`,
      "xl/worksheets/sheet2.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>x</v></c></row></sheetData></worksheet>`,
    });
    expect(await readXlsx(book)).toEqual([
      { name: "People", rows: [["Ada", "36"]] },
      { name: "Orders & more", rows: [["x"]] },
    ]);
    await expect(readXlsx(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });
});

describe("connectors", () => {
  it("only builds export URLs for Google Sheets links", () => {
    expect(
      googleSheetCsvUrl(
        "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=42",
      ),
    ).toBe(
      "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/export?format=csv&gid=42",
    );
    for (const bad of [
      "http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      "https://docs.google.com.evil.example/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      "https://169.254.169.254/spreadsheets/d/x",
      "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      "nonsense",
    ])
      expect(() => googleSheetCsvUrl(bad)).toThrow();
  });
});

describe("automation templating and conditions", () => {
  const scope = {
    trigger: {
      record: { id: 7, Name: "Acme", Amount: 120, Tags: ["a", "b"], "Due date": "2026-03-01" },
    },
    steps: { find: { records: [{ Name: "x" }, { Name: "y" }], count: 2 } },
    vars: {},
  };
  it("renders tokens, keeps types for single tokens and hides unknowns", () => {
    expect(
      renderTemplate(
        "Deal {{ trigger.record.Name }} is {{trigger.record.Amount}} ({{nope.x}})",
        scope,
      ),
    ).toBe("Deal Acme is 120 ()");
    expect(resolveTemplate("{{trigger.record.Amount}}", scope)).toBe(120);
    expect(resolveTemplate("{{steps.find.records}}", scope)).toHaveLength(2);
    expect(resolvePath(scope, "steps.find.records.Name")).toEqual(["x", "y"]);
    expect(resolvePath(scope, "steps.find.records.first.Name")).toBe("x");
    expect(resolvePath(scope, "trigger.record.Due date")).toBe("2026-03-01");
    expect(tokensIn("{{a.b}} and {{ c }}")).toEqual(["a.b", "c"]);
  });
  it("cannot reach prototypes", () => {
    expect(resolvePath(scope, "trigger.__proto__.polluted")).toBeUndefined();
    expect(resolvePath(scope, "trigger.constructor.name")).toBeUndefined();
    expect(renderTemplate("{{constructor.constructor}}", scope)).toBe("");
  });
  it("evaluates if / else conditions", () => {
    const c = (left: string, operator: string, right?: string) => ({ left, operator, right });
    expect(
      evaluateConditions(
        {
          op: "and",
          conditions: [
            c("{{trigger.record.Amount}}", "gt", "100"),
            c("{{trigger.record.Name}}", "is", "acme"),
          ],
        },
        scope,
      ),
    ).toBe(true);
    expect(
      evaluateConditions(
        {
          op: "or",
          conditions: [
            c("{{trigger.record.Amount}}", "lt", "100"),
            c("{{trigger.record.Tags}}", "contains", "b"),
          ],
        },
        scope,
      ),
    ).toBe(true);
    expect(
      evaluateConditions(
        { op: "and", conditions: [c("{{trigger.record.Missing}}", "is_empty")] },
        scope,
      ),
    ).toBe(true);
    expect(
      evaluateConditions(
        { op: "and", conditions: [c("{{trigger.record.Due date}}", "gte", "2026-04-01")] },
        scope,
      ),
    ).toBe(false);
    expect(
      evaluateConditions(
        {
          op: "and",
          conditions: [
            c("{{steps.find.count}}", "is", "2"),
            { op: "or", conditions: [c("a", "is", "b"), c("a", "is", "A")] },
          ],
        },
        scope,
      ),
    ).toBe(true);
    expect(evaluateConditions(null, scope)).toBe(true);
  });
  it("validates automation definitions", () => {
    const base = { name: "A", trigger: { type: "record_created", tableId: T1 } };
    expect(
      zAutomationInput.safeParse({ ...base, steps: [{ id: "s1", type: "delay", seconds: 60 }] })
        .success,
    ).toBe(true);
    expect(
      zAutomationInput.safeParse({ ...base, steps: [{ id: "S 1", type: "delay", seconds: 60 }] })
        .success,
    ).toBe(false);
    expect(
      zAutomationInput.safeParse({
        ...base,
        steps: [{ id: "s1", type: "delay", seconds: 999_999 }],
      }).success,
    ).toBe(false);
    expect(
      zAutomationInput.safeParse({
        ...base,
        steps: [{ id: "s1", type: "http", method: "TRACE", url: "https://x", headers: [] }],
      }).success,
    ).toBe(false);
    expect(
      nestedDelay([
        { id: "r", type: "repeat", items: "", steps: [{ id: "d", type: "delay", seconds: 60 }] },
      ]),
    ).toBe(true);
    expect(nestedDelay([{ id: "d", type: "delay", seconds: 60 }])).toBe(false);
  });
});

describe("automation triggers and loop guard", () => {
  const rec = (rid: number, amount: number) => ({
    id: rid,
    createdAt: "",
    updatedAt: "",
    createdBy: null,
    updatedBy: null,
    cells: { [id(2)]: amount },
  });
  const filter = {
    op: "and" as const,
    conditions: [{ fieldId: id(2), operator: "gt", value: 100 }],
  };
  const automations = [
    { id: "created", trigger: { type: "record_created" as const, tableId: T1 } },
    { id: "updated", trigger: { type: "record_updated" as const, tableId: T1, fieldIds: [id(2)] } },
    { id: "matches", trigger: { type: "record_matches" as const, tableId: T1, filter } },
  ];
  const run = (
    kind: "created" | "updated",
    before: number | null,
    after: number,
    extra: { depth?: number; fieldIds?: string[] } = {},
  ) =>
    matchTriggers({
      automations,
      event: { kind, ids: [1], fieldIds: extra.fieldIds ?? [id(2)], depth: extra.depth },
      before: new Map(before === null ? [] : [[1, rec(1, before)]]),
      after: new Map([[1, rec(1, after)]]),
      fields: byId,
      views: [],
    }).map((f) => f.automationId);
  it("fires condition triggers only on the transition into matching", () => {
    expect(run("updated", 50, 150)).toEqual(["updated", "matches"]);
    expect(run("updated", 150, 200)).toEqual(["updated"]);
    expect(run("updated", 150, 50)).toEqual(["updated"]);
    expect(run("created", null, 150)).toEqual(["created", "matches"]);
    expect(run("created", null, 5)).toEqual(["created"]);
  });
  it("only fires 'updated' for watched fields", () => {
    expect(run("updated", 50, 50, { fieldIds: [id(1)] })).toEqual([]);
  });
  it("stops automation-caused writes from cascading past the depth cap", () => {
    expect(run("updated", 50, 150, { depth: MAX_DEPTH - 1 })).toEqual(["updated", "matches"]);
    expect(run("updated", 50, 150, { depth: MAX_DEPTH })).toEqual([]);
  });
});

describe("schedules", () => {
  it("parses cron fields", () => {
    expect([...cronField("1-5/2", 0, 6)!]).toEqual([1, 3, 5]);
    expect(cronField("9-2", 0, 23)).toBeNull();
    expect(parseCron("0 9 * * 1-5")).not.toBeNull();
    expect(parseCron("0 25 * * *")).toBeNull();
    expect(parseCron("nonsense")).toBeNull();
  });
  it("finds the next run", () => {
    const after = new Date("2026-03-10T08:30:00Z"); // a Tuesday
    expect(nextRunAt({ kind: "daily", hour: 9, tz: "UTC" }, after)!.toISOString()).toBe(
      "2026-03-10T09:00:00.000Z",
    );
    expect(nextRunAt({ kind: "daily", hour: 8, tz: "UTC" }, after)!.toISOString()).toBe(
      "2026-03-11T08:00:00.000Z",
    );
    expect(
      nextRunAt({ kind: "weekly", weekdays: [1], hour: 9, tz: "UTC" }, after)!.toISOString(),
    ).toBe("2026-03-16T09:00:00.000Z");
    expect(nextRunAt({ kind: "interval", hours: 6 }, after)!.toISOString()).toBe(
      "2026-03-10T14:30:00.000Z",
    );
    expect(nextRunAt({ kind: "cron", expr: "0 12 * * 6", tz: "UTC" }, after)!.toISOString()).toBe(
      "2026-03-14T12:00:00.000Z",
    );
    expect(
      nextRunAt({ kind: "daily", hour: 9, tz: "America/New_York" }, after)!.toISOString(),
    ).toBe("2026-03-10T13:00:00.000Z");
    expect(nextRunAt({ kind: "cron", expr: "bad", tz: "UTC" }, after)).toBeNull();
  });
});

describe("form validation", () => {
  const tableFields = fields.filter((f) => f.tableId === T1);
  const config: FormConfig = {
    title: "Contact",
    accepting: true,
    allowPrefill: true,
    requireLogin: false,
    fields: [
      { fieldId: id(1), required: true, label: "Your name" },
      { fieldId: id(3) },
      {
        fieldId: id(11),
        required: true,
        showIf: { op: "and", conditions: [{ fieldId: id(3), operator: "is", value: "a" }] },
      },
      { fieldId: id(9) },
      { fieldId: id(12) },
    ],
  };
  const form = toPublicForm(config, tableFields);
  it("only exposes field types a public form may write", () => {
    expect(form.fields.map((q) => q.label)).toEqual(["Your name", "Status", "Email"]);
  });
  it("requires visible required questions and validates per type", () => {
    expect(validateAnswers(form, tableFields, {}).errors).toEqual({
      [id(1)]: "This question is required",
    });
    expect(validateAnswers(form, tableFields, { [id(1)]: "Ada", [id(3)]: "a" }).errors).toEqual({
      [id(11)]: "This question is required",
    });
    expect(
      validateAnswers(form, tableFields, { [id(1)]: "Ada", [id(3)]: "a", [id(11)]: "nope" }).errors[
        id(11)
      ],
    ).toMatch(/email/);
    expect(
      validateAnswers(form, tableFields, { [id(1)]: "Ada", [id(3)]: "zzz" }).errors[id(3)],
    ).toMatch(/unknown option/);
  });
  it("drops hidden questions and fields that are not on the form", () => {
    const res = validateAnswers(form, tableFields, {
      [id(1)]: "Ada",
      [id(3)]: "b",
      [id(11)]: "a@b.co",
      [id(2)]: 999,
      [id(9)]: 1,
    });
    expect(res.errors).toEqual({});
    expect(res.cells).toEqual({ [id(1)]: "Ada", [id(3)]: "b" });
  });
  it("prefills from the query only when allowed", () => {
    expect(prefillFromQuery(form, { "prefill_Your name": "Ada", prefill_Other: "x" })).toEqual({
      [id(1)]: "Ada",
    });
    expect(
      prefillFromQuery({ ...form, allowPrefill: false }, { "prefill_Your name": "Ada" }),
    ).toEqual({});
  });
});
