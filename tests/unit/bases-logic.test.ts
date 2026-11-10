import { deflateRawSync } from "node:zlib";
import { headerNames, jsonToRows, parseDelimited, parseTsv, toCsv, toTsv } from "@/bases/csv";
import { evaluateFilter } from "@/bases/filter-eval";
import { type PublicForm, prefillFromQuery, validateAnswers } from "@/bases/forms";
import { inferType } from "@/bases/infer";
import { resolveDateRange } from "@/bases/operators";
import { nextRunAt, parseCron } from "@/bases/schedule";
import { evaluateConditions, renderTemplate, resolveTemplate } from "@/bases/template";
import type { BaseField, BaseTable, RecordDTO } from "@/bases/types";
import {
  ValueError,
  coerceForStorage,
  normaliseDate,
  parseNumberText,
  parseText,
  valueToText,
} from "@/bases/values";
import { readXlsx } from "@/bases/xlsx";
import { matchTriggers } from "@/server/bases/automations/trigger";
import {
  IdentifierError,
  assertId,
  columnName,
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
} from "@/server/bases/sql";
import { describe, expect, it } from "vitest";

const ID = (n: number) =>
  `01ARZ3NDEKTSV4RRFFQ69G5F${String(n)
    .padStart(2, "0")
    .replace(/[ILOU]/g, "0")}`;
const field = (type: BaseField["type"], config: BaseField["config"] = {}, n = 1): BaseField => ({
  id: ID(n),
  tableId: ID(99),
  name: `F${n}`,
  type,
  config,
  position: n,
});

describe("identifiers", () => {
  it("only accepts server-generated ids", () => {
    expect(() => assertId("x'; DROP TABLE pages; --")).toThrow(IdentifierError);
    expect(() => tableName("t1")).toThrow(IdentifierError);
    expect(() => quoteTable("", "t_abc")).toThrow(IdentifierError);
    expect(() => quoteColumn('c_x" OR 1=1')).toThrow(IdentifierError);
    expect(tableName(ID(1))).toBe(`t_${ID(1).toLowerCase()}`);
    expect(quoteTable("bx_01arz3ndektsv4rrffq69g5f01_", tableName(ID(1)))).toMatch(
      /^"bx_[0-9a-z]+_t_[0-9a-z]+"$/,
    );
    expect(quoteColumn(columnName(ID(1)))).toBe(`"c_${ID(1).toLowerCase()}"`);
  });
});

describe("SQL compilation", () => {
  const text = field("text", {}, 1);
  const num = field("number", {}, 2);
  const select = field("single_select", { options: [{ id: "a", name: "A", color: "blue" }] }, 3);
  const tags = field("multi_select", { options: [{ id: "x", name: "X", color: "red" }] }, 4);
  const date = field("date", {}, 5);
  const table: BaseTable = { id: ID(99), name: "T", position: 0, primaryFieldId: text.id };
  const ctx: CompileContext = {
    prefix: "",
    tables: new Map([[table.id, table]]),
    fields: new Map([text, num, select, tags, date].map((f) => [f.id, f])),
    now: new Date("2026-03-10T12:00:00Z"),
  };
  const placeholders = (sql: string) => (sql.match(/\?/g) ?? []).length;

  it("binds every value and never puts user text in the SQL", () => {
    const evil = `'); DROP TABLE pages; --`;
    const f = filterSql(ctx, {
      op: "or",
      conditions: [
        { fieldId: text.id, operator: "contains", value: evil },
        {
          op: "and",
          conditions: [
            { fieldId: num.id, operator: "gte", value: 5 },
            { fieldId: select.id, operator: "is_any_of", value: ["a", evil] },
          ],
        },
        { fieldId: tags.id, operator: "has_all_of", value: ["x"] },
        { fieldId: date.id, operator: "is_within", value: { mode: "past_week" } },
      ],
    })!;
    expect(f.text).not.toContain("DROP");
    expect(f.params).toContain(evil);
    expect(placeholders(f.text)).toBe(f.params.length);
    expect(f.text).toContain(" OR ");
    expect(f.params).toContain("2026-03-03");
  });

  it("skips incomplete conditions and unknown fields", () => {
    expect(
      filterSql(ctx, {
        op: "and",
        conditions: [{ fieldId: text.id, operator: "contains", value: "" }],
      }),
    ).toBeNull();
    expect(
      filterSql(ctx, { op: "and", conditions: [{ fieldId: ID(50), operator: "is", value: 1 }] }),
    ).toBeNull();
  });

  it("compiles sorts, search and aggregates with matching parameters", () => {
    const o = orderSql(ctx, [
      { fieldId: select.id, dir: "desc" },
      { fieldId: num.id, dir: "asc" },
    ]);
    expect(o.text).toMatch(/DESC/);
    expect(placeholders(o.text)).toBe(o.params.length);
    const s = searchSql(ctx, [text, num, select], "acme")!;
    expect(placeholders(s.text)).toBe(s.params.length);
    expect(s.params).toContain("acme");
    const a = aggregateSql(ctx, num, "sum")!;
    expect(a.text).toContain("TOTAL(");
    expect(aggregateSql(ctx, text, "sum")).toBeNull();
  });
});

describe("filter evaluation", () => {
  const status = field("single_select", { options: [{ id: "o", name: "Open", color: "blue" }] }, 1);
  const amount = field("number", {}, 2);
  const fields = new Map([status, amount].map((f) => [f.id, f]));
  it("matches nested and/or groups like SQL does", () => {
    const filter = {
      op: "or" as const,
      conditions: [
        { fieldId: status.id, operator: "is", value: "o" },
        {
          op: "and" as const,
          conditions: [
            { fieldId: amount.id, operator: "gt", value: 10 },
            { fieldId: amount.id, operator: "lt", value: 20 },
          ],
        },
      ],
    };
    expect(evaluateFilter(filter, { [status.id]: "o", [amount.id]: 1 }, fields)).toBe(true);
    expect(evaluateFilter(filter, { [status.id]: null, [amount.id]: 15 }, fields)).toBe(true);
    expect(evaluateFilter(filter, { [status.id]: null, [amount.id]: 25 }, fields)).toBe(false);
    expect(evaluateFilter(filter, { [amount.id]: null }, fields)).toBe(false);
    expect(
      evaluateFilter(
        { op: "and", conditions: [{ fieldId: amount.id, operator: "neq", value: 3 }] },
        { [amount.id]: null },
        fields,
      ),
    ).toBe(true);
  });
  it("resolves relative dates in UTC days", () => {
    expect(resolveDateRange({ mode: "this_month" }, new Date("2026-02-15T10:00:00Z"))).toEqual({
      start: "2026-02-01",
      end: "2026-02-28",
    });
    expect(
      resolveDateRange({ mode: "days_ago", days: 2 }, new Date("2026-02-15T10:00:00Z")),
    ).toEqual({ start: "2026-02-13", end: "2026-02-13" });
  });
});

describe("values", () => {
  it("coerces and validates per field type", () => {
    expect(coerceForStorage(field("number"), "1,234.5")).toBe(1234.5);
    expect(coerceForStorage(field("rating", { max: 5 }), 9)).toBe(5);
    expect(coerceForStorage(field("checkbox"), "yes")).toBe(1);
    expect(coerceForStorage(field("url"), "example.com")).toBe("https://example.com");
    expect(coerceForStorage(field("date"), "2026-03-04T10:00:00Z")).toBe("2026-03-04");
    expect(coerceForStorage(field("date", { includeTime: true }), "2026-03-04")).toBe(
      "2026-03-04T00:00:00.000Z",
    );
    expect(
      coerceForStorage(field("multi_select", { options: [{ id: "a", name: "A", color: "red" }] }), [
        "a",
        "a",
      ]),
    ).toBe('["a"]');
    expect(() => coerceForStorage(field("email"), "nope")).toThrow(ValueError);
    expect(() => coerceForStorage(field("url"), "javascript:alert(1)")).toThrow(ValueError);
    expect(() => coerceForStorage(field("single_select", { options: [] }), "zz")).toThrow(
      ValueError,
    );
    expect(() => coerceForStorage(field("formula"), 1)).toThrow(ValueError);
    expect(() => coerceForStorage(field("attachment"), [{ id: "../../etc" }])).toThrow(ValueError);
  });
  it("parses pasted text and prints values back", () => {
    const tags = field("multi_select", { options: [{ id: "a", name: "Alpha", color: "red" }] });
    const added: string[] = [];
    const ids = parseText(tags, 'alpha, "B, c"', {
      addOption: (_f, name) => {
        added.push(name);
        return { id: name, name, color: "blue" };
      },
    });
    expect(ids).toEqual(["a", "B, c"]);
    expect(added).toEqual(["B, c"]);
    expect(parseNumberText("(1,000)")).toBe(-1000);
    expect(parseNumberText("12%", true)).toBe(0.12);
    expect(normaliseDate("31/01/2026", false)).toBe("2026-01-31");
    expect(normaliseDate("45000", false)).toBe("2023-03-15");
    expect(valueToText(tags, ["a"])).toBe("Alpha");
  });
});

describe("csv, tsv, json and type inference", () => {
  it("parses quoted fields, newlines and detects delimiters", () => {
    expect(parseDelimited('a,b\n"x, y","multi\nline"\n')).toEqual([
      ["a", "b"],
      ["x, y", "multi\nline"],
    ]);
    expect(parseDelimited("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseTsv("a\tb\nc\td\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(toCsv([["=SUM(A1)", 'he said "hi"']])).toBe(`'=SUM(A1),"he said ""hi"""`);
    expect(parseTsv(toTsv([["a\tb", "c"]]))).toEqual([["a\tb", "c"]]);
    expect(headerNames(["Name", "", "Name"])).toEqual(["Name", "Column 2", "Name 2"]);
    expect(
      jsonToRows({
        data: [
          { a: 1, b: [1, 2] },
          { a: 2, c: { x: 1 } },
        ],
      }),
    ).toEqual([
      ["a", "b", "c"],
      ["1", "1, 2", ""],
      ["2", "", '{"x":1}'],
    ]);
  });
  it("infers field types only when every sample agrees", () => {
    expect(inferType(["1", "2.50", "3"]).type).toBe("number");
    expect(inferType(["$1.00", "$20"]).type).toBe("currency");
    expect(inferType(["10%", "5%"]).type).toBe("percent");
    expect(inferType(["yes", "no", "yes"]).type).toBe("checkbox");
    expect(inferType(["2026-01-01", "2026-02-03 10:00"]).type).toBe("date");
    expect(inferType(["a@b.co", "c@d.io"]).type).toBe("email");
    expect(inferType(["1", "two"]).type).toBe("text");
    expect(inferType(["00123", "00456"]).type).not.toBe("number");
    expect(
      inferType(Array.from({ length: 20 }, (_, i) => ["Red", "Green", "Blue"][i % 3]!)).type,
    ).toBe("single_select");
  });
});

/** A minimal .xlsx: a zip of the four parts the reader needs. */
function buildXlsx(): Uint8Array {
  const files: Record<string, string> = {
    "xl/workbook.xml":
      '<workbook><sheets><sheet name="People" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/sharedStrings.xml":
      "<sst><si><t>Name</t></si><si><t>Born</t></si><si><r><t>Ada</t></r><r><t> L</t></r></si></sst>",
    "xl/styles.xml":
      '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml":
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Note &amp; more</t></is></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"><v>45000</v></c><c r="C2" t="b"><v>1</v></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet2.xml": "<worksheet><sheetData/></worksheet>",
  };
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, body] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = deflateRawSync(enc.encode(body));
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

describe("xlsx", () => {
  it("reads sheets, shared and inline strings, booleans and dates", async () => {
    const sheets = await readXlsx(buildXlsx());
    expect(sheets.map((s) => s.name)).toEqual(["People", "Empty"]);
    expect(sheets[0]!.rows).toEqual([
      ["Name", "Born", "", "Note & more"],
      ["Ada L", "2023-03-15", "true"],
    ]);
    expect(sheets[1]!.rows).toEqual([]);
  });
  it("rejects files that are not workbooks", async () => {
    await expect(readXlsx(new TextEncoder().encode("not a zip"))).rejects.toThrow();
  });
});

describe("templates and conditions", () => {
  const scope = {
    trigger: { record: { Name: "Acme", Amount: 1200, Tags: ["a", "b"] } },
    steps: { find: { records: [{ Name: "X" }, { Name: "Y" }], count: 2 } },
    vars: {},
  };
  it("renders tokens and keeps types for single tokens", () => {
    expect(
      renderTemplate("Deal {{trigger.record.Name}} worth {{ trigger.record.Amount }}", scope),
    ).toBe("Deal Acme worth 1200");
    expect(resolveTemplate("{{steps.find.records}}", scope)).toHaveLength(2);
    expect(resolveTemplate("{{steps.find.records.Name}}", scope)).toEqual(["X", "Y"]);
    expect(resolveTemplate("{{steps.find.records.first.Name}}", scope)).toBe("X");
    expect(renderTemplate("{{missing.path}}!", scope)).toBe("!");
    expect(resolveTemplate("{{trigger.__proto__}}", scope)).toBeUndefined();
  });
  it("evaluates and/or condition groups with numeric and text comparison", () => {
    expect(
      evaluateConditions(
        {
          op: "and",
          conditions: [
            { left: "{{trigger.record.Amount}}", operator: "gt", right: "1000" },
            { left: "{{trigger.record.Tags}}", operator: "contains", right: "b" },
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
            { left: "{{trigger.record.Name}}", operator: "is", right: "acme" },
            { left: "x", operator: "is_empty" },
          ],
        },
        scope,
      ),
    ).toBe(true);
    expect(
      evaluateConditions(
        { op: "and", conditions: [{ left: "{{steps.find.count}}", operator: "lt", right: "2" }] },
        scope,
      ),
    ).toBe(false);
  });
});

describe("automation triggers", () => {
  const box = field("checkbox", {}, 1);
  const fields = new Map([[box.id, box]]);
  const rec = (id: number, checked: boolean): RecordDTO => ({
    id,
    createdAt: "",
    updatedAt: "",
    createdBy: null,
    updatedBy: null,
    cells: { [box.id]: checked },
  });
  const automations = [
    {
      id: "matches",
      trigger: {
        type: "record_matches" as const,
        tableId: ID(99),
        filter: { op: "and" as const, conditions: [{ fieldId: box.id, operator: "checked" }] },
      },
    },
    {
      id: "updated",
      trigger: { type: "record_updated" as const, tableId: ID(99), fieldIds: [ID(7)] },
    },
  ];
  it("fires condition triggers only on the transition into matching", () => {
    const fire = (before: boolean, after: boolean) =>
      matchTriggers({
        automations,
        event: { kind: "updated", ids: [1], fieldIds: [box.id] },
        before: new Map([[1, rec(1, before)]]),
        after: new Map([[1, rec(1, after)]]),
        fields,
        views: [],
      });
    expect(fire(false, true).map((f) => f.automationId)).toEqual(["matches"]);
    expect(fire(true, true)).toEqual([]);
    expect(fire(true, false)).toEqual([]);
  });
  it("respects watched fields and stops automation loops at the depth cap", () => {
    expect(
      matchTriggers({
        automations,
        event: { kind: "updated", ids: [1], fieldIds: [ID(7)] },
        before: new Map(),
        after: new Map(),
        fields,
        views: [],
      }).map((f) => f.automationId),
    ).toEqual(["updated"]);
    expect(
      matchTriggers({
        automations,
        event: { kind: "updated", ids: [1], fieldIds: [ID(7)], depth: 3 },
        before: new Map(),
        after: new Map(),
        fields,
        views: [],
      }),
    ).toEqual([]);
  });
});

describe("schedules", () => {
  it("finds the next daily, weekly, interval and cron times", () => {
    const from = new Date("2026-03-10T08:30:00Z");
    expect(nextRunAt({ kind: "daily", hour: 9, tz: "UTC" }, from)?.toISOString()).toBe(
      "2026-03-10T09:00:00.000Z",
    );
    expect(
      nextRunAt({ kind: "weekly", weekdays: [1], hour: 9, tz: "UTC" }, from)?.toISOString(),
    ).toBe("2026-03-16T09:00:00.000Z");
    expect(nextRunAt({ kind: "interval", hours: 6 }, from)?.toISOString()).toBe(
      "2026-03-10T14:30:00.000Z",
    );
    expect(nextRunAt({ kind: "cron", expr: "0 18 * * 1-5", tz: "UTC" }, from)?.toISOString()).toBe(
      "2026-03-10T18:00:00.000Z",
    );
    expect(nextRunAt({ kind: "daily", hour: 9, tz: "America/New_York" }, from)?.toISOString()).toBe(
      "2026-03-10T13:00:00.000Z",
    );
    expect(parseCron("61 * * * *")).toBeNull();
    expect(parseCron("* * *")).toBeNull();
  });
});

describe("forms", () => {
  const kind = field(
    "single_select",
    {
      options: [
        { id: "bug", name: "Bug", color: "red" },
        { id: "idea", name: "Idea", color: "blue" },
      ],
    },
    1,
  );
  const steps = field("long_text", {}, 2);
  const email = field("email", {}, 3);
  const form: PublicForm = {
    title: "Feedback",
    description: "",
    cover: null,
    submitLabel: "Send",
    thankYou: "Thanks",
    redirectUrl: null,
    allowPrefill: true,
    fields: [
      {
        fieldId: kind.id,
        type: kind.type,
        label: "Kind",
        help: "",
        required: true,
        defaultValue: null,
        showIf: null,
        config: kind.config,
      },
      {
        fieldId: steps.id,
        type: steps.type,
        label: "Steps",
        help: "",
        required: true,
        defaultValue: null,
        showIf: { op: "and", conditions: [{ fieldId: kind.id, operator: "is", value: "bug" }] },
        config: {},
      },
      {
        fieldId: email.id,
        type: email.type,
        label: "Email",
        help: "",
        required: false,
        defaultValue: null,
        showIf: null,
        config: {},
      },
    ],
  };
  const fields = [kind, steps, email];
  it("requires visible questions only and validates types", () => {
    expect(validateAnswers(form, fields, {}).errors).toEqual({
      [kind.id]: "This question is required",
    });
    expect(
      validateAnswers(form, fields, { [kind.id]: "idea", [steps.id]: "ignored" }).cells,
    ).toEqual({ [kind.id]: "idea" });
    expect(Object.keys(validateAnswers(form, fields, { [kind.id]: "bug" }).errors)).toEqual([
      steps.id,
    ]);
    expect(
      validateAnswers(form, fields, { [kind.id]: "idea", [email.id]: "bad" }).errors[email.id],
    ).toMatch(/email/);
    expect(validateAnswers(form, fields, { [kind.id]: "nope" }).errors[kind.id]).toMatch(
      /unknown option/,
    );
  });
  it("prefills from the link only when allowed", () => {
    expect(prefillFromQuery(form, { prefill_Email: "a@b.co" })).toEqual({ [email.id]: "a@b.co" });
    expect(prefillFromQuery({ ...form, allowPrefill: false }, { prefill_Email: "a@b.co" })).toEqual(
      {},
    );
  });
});

describe("digit-run timestamps", () => {
  it("reads YYYYMMDDHHMMSS, YYYYMMDDHHMM and YYYYMMDD", async () => {
    const { compactTimestamp, normaliseDate } = await import("@/bases/values");
    expect(compactTimestamp("20241103110933")).toBe("2024-11-03T11:09:33.000Z");
    expect(compactTimestamp("202411031109")).toBe("2024-11-03T11:09:00.000Z");
    expect(compactTimestamp("20241103")).toBe("2024-11-03T00:00:00.000Z");
    expect(compactTimestamp("20241103110933.0")).toBe("2024-11-03T11:09:33.000Z");
    expect(normaliseDate("20241103110933", true)).toBe("2024-11-03T11:09:33.000Z");
    expect(normaliseDate("20241103110933", false)).toBe("2024-11-03");
  });

  it("rejects digits that are not a real date or time", async () => {
    const { compactTimestamp } = await import("@/bases/values");
    expect(compactTimestamp("20240231000000")).toBeNull();
    expect(compactTimestamp("20241303110933")).toBeNull();
    expect(compactTimestamp("20241103250000")).toBeNull();
    expect(compactTimestamp("12345678")).toBeNull();
    expect(compactTimestamp("2024110311093")).toBeNull();
  });

  it("infers a date-time column from fourteen-digit timestamps, and a number otherwise", async () => {
    const { inferType } = await import("@/bases/infer");
    expect(inferType(["20241103110933", "20250101000000"])).toEqual({
      type: "date",
      includeTime: true,
    });
    expect(inferType(["20241103110933", "99999999999999"]).type).toBe("number");
  });
});

describe("dedicated storage configuration", () => {
  const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void>) => {
    const { installTestEnv } = await import("./support/harness");
    const env = installTestEnv() as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(vars)) env[k] = v;
    const realFetch = globalThis.fetch;
    try {
      await fn();
    } finally {
      globalThis.fetch = realFetch;
    }
  };

  it("uses shared storage only when no token is set", async () => {
    await withEnv({ CLOUDFLARE_D1_API_TOKEN: undefined }, async () => {
      const { preferredStorage } = await import("@/server/bases/store");
      expect(await preferredStorage()).toBe("shared");
    });
  });

  it("finds the account from the token when none is configured", async () => {
    await withEnv(
      {
        CLOUDFLARE_D1_API_TOKEN: "tok-a",
        CLOUDFLARE_ACCOUNT_ID: undefined,
        R2_ACCOUNT_ID: undefined,
      },
      async () => {
        globalThis.fetch = (async () =>
          Response.json({ success: true, result: [{ id: "a".repeat(32) }] })) as typeof fetch;
        const { preferredStorage } = await import("@/server/bases/store");
        const { d1HttpConfig } = await import("@/server/bases/store/d1-http");
        expect(await preferredStorage()).toBe("d1");
        expect((await d1HttpConfig())?.accountId).toBe("a".repeat(32));
      },
    );
  });

  it("refuses, rather than falling back, when a token has no account to go with it", async () => {
    await withEnv(
      {
        CLOUDFLARE_D1_API_TOKEN: "tok-b",
        CLOUDFLARE_ACCOUNT_ID: undefined,
        R2_ACCOUNT_ID: undefined,
      },
      async () => {
        globalThis.fetch = (async () =>
          Response.json({ success: true, result: [] })) as typeof fetch;
        const { preferredStorage } = await import("@/server/bases/store");
        await expect(preferredStorage()).rejects.toThrow(/CLOUDFLARE_ACCOUNT_ID/);
      },
    );
  });
});

describe("time series buckets", () => {
  it("steps through days, weeks, months, quarters and years", async () => {
    const { nextBucket } = await import("@/bases/time-series");
    expect(nextBucket("2024-12-31", "day")).toBe("2025-01-01");
    expect(nextBucket("2024-12-30", "week")).toBe("2025-01-06");
    expect(nextBucket("2024-12", "month")).toBe("2025-01");
    expect(nextBucket("2024-Q4", "quarter")).toBe("2025-Q1");
    expect(nextBucket("2024", "year")).toBe("2025");
    expect(nextBucket("nonsense", "month")).toBeNull();
  });

  it("fills empty periods with zero and accumulates a running total", async () => {
    const { completeSeries, bucketLabel } = await import("@/bases/time-series");
    const sparse = [
      { key: "2024-11", value: 3, count: 3 },
      { key: "2025-02", value: 2, count: 2 },
    ];
    const filled = completeSeries(sparse, "month", { fill: true, cumulative: false });
    expect(filled.map((p) => [p.key, p.value])).toEqual([
      ["2024-11", 3],
      ["2024-12", 0],
      ["2025-01", 0],
      ["2025-02", 2],
    ]);
    const running = completeSeries(sparse, "month", { fill: true, cumulative: true });
    expect(running.map((p) => p.value)).toEqual([3, 3, 3, 5]);
    // Averages have no zero to fill with: only the periods that have records are kept.
    expect(completeSeries(sparse, "month", { fill: false, cumulative: false })).toHaveLength(2);
    expect(bucketLabel("2024-11", "month")).toBe("Nov 2024");
    expect(bucketLabel("2024-Q4", "quarter")).toBe("Q4 2024");
    expect(bucketLabel("2024-11-04", "week")).toBe("4 Nov 2024");
  });
});
