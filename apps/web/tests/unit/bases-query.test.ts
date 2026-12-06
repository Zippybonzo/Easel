import { checkFillSpec, checkQuerySpec, queryText } from "@/bases/query";
import type { BaseFillSpec, BaseQuerySpec } from "@/bases/query";
import type { BaseField } from "@/bases/types";
import { FILL_CHUNK, runBaseQuery, stepBaseFill, undoBaseFill } from "@/server/bases/query";
import { createRecords, getRecords, queryRecords } from "@/server/bases/records";
import { type OpenBase, createBaseRecord, openBase } from "@/server/bases/registry";
import { createField, createTable } from "@/server/bases/structure";
import { beforeEach, describe, expect, it } from "vitest";
import { installTestEnv, seedUser } from "./support/harness";

let open: OpenBase;
let deals: string;
let dealName: string;
let companies: string;
let companyName: string;
let dealCompany: BaseField;
let dealIndustry: BaseField;
let dealAmount: BaseField;
let dealLink: BaseField;
let industry: BaseField;
let size: BaseField;

const write = { actorId: "u1" };

beforeEach(async () => {
  const env = installTestEnv();
  await seedUser(env, "u1", "owner");
  const base = await createBaseRecord({
    workspaceId: "ws-default",
    name: "CRM",
    createdBy: "u1",
    parentType: "workspace_private",
    parentId: null,
  });
  open = await openBase(base, "manage", "u1");
  const d = await createTable(open, { name: "Deals" });
  deals = d.tableId;
  dealName = d.primaryFieldId;
  const c = await createTable(open, { name: "Companies" });
  companies = c.tableId;
  companyName = c.primaryFieldId;

  dealCompany = await createField(open, deals, { name: "Company name", type: "text" });
  dealAmount = await createField(open, deals, { name: "Amount", type: "number" });
  dealIndustry = await createField(open, deals, {
    name: "Industry",
    type: "single_select",
    config: { options: [{ id: "retail", name: "Retail", color: "blue" }] },
  });
  dealLink = await createField(open, deals, {
    name: "Company",
    type: "link",
    config: { tableId: companies },
  });
  industry = await createField(open, companies, {
    name: "Industry",
    type: "single_select",
    config: {
      options: [
        { id: "r", name: "Retail", color: "blue" },
        { id: "s", name: "Software", color: "green" },
      ],
    },
  });
  size = await createField(open, companies, { name: "Size", type: "number" });

  await createRecords(
    open,
    companies,
    [
      { [companyName]: "Northwind", [industry.id]: "r", [size.id]: 120 },
      { [companyName]: "Contoso", [industry.id]: "s", [size.id]: 40 },
      { [companyName]: "contoso ", [industry.id]: "r", [size.id]: 5 },
      { [companyName]: "Fabrikam", [size.id]: 900 },
    ],
    write,
  );
  await createRecords(
    open,
    deals,
    [
      { [dealName]: "Renewal", [dealCompany.id]: "northwind", [dealAmount.id]: 10 },
      { [dealName]: "Expansion", [dealCompany.id]: "CONTOSO", [dealAmount.id]: 20 },
      { [dealName]: "Pilot", [dealCompany.id]: "Tailspin", [dealAmount.id]: 30 },
      { [dealName]: "Orphan", [dealAmount.id]: 40 },
      { [dealName]: "Trial", [dealCompany.id]: "Fabrikam", [dealIndustry.id]: "retail" },
    ],
    write,
  );
  open = await openBase(base, "manage", "u1");
});

const matchSpec = (extra: Partial<BaseQuerySpec> = {}): BaseQuerySpec => ({
  tableId: deals,
  match: {
    tableId: companies,
    on: [{ left: dealCompany.id, right: companyName, mode: "ignore_case" }],
  },
  ...extra,
});

describe("base queries", () => {
  it("matches a second table on a key, ignoring case and spaces, and counts the scope", async () => {
    const page = await runBaseQuery(open, matchSpec());
    expect(page.counts).toEqual({ total: 5, matched: 3, several: 1 });
    const byName = new Map(page.rows.map((r) => [r.cells[dealName], r]));
    expect(byName.get("Renewal")!.match!.cells[companyName]).toBe("Northwind");
    // Two companies are called Contoso once case and spaces are ignored: the first wins.
    expect(byName.get("Expansion")!.matches).toBe(2);
    expect(byName.get("Expansion")!.match!.cells[companyName]).toBe("Contoso");
    expect(byName.get("Pilot")!.match).toBeNull();
    // An empty key never matches.
    expect(byName.get("Orphan")!.match).toBeNull();
  });

  it("keeps only matched, unmatched or ambiguous records", async () => {
    const names = async (keep: BaseQuerySpec["keep"]) =>
      (await runBaseQuery(open, matchSpec({ keep }))).rows.map((r) => r.cells[dealName]);
    expect(await names("matched")).toEqual(["Renewal", "Expansion", "Trial"]);
    expect(await names("unmatched")).toEqual(["Pilot", "Orphan"]);
    expect(await names("several")).toEqual(["Expansion"]);
  });

  it("filters either side, sorts, and pages", async () => {
    const page = await runBaseQuery(
      open,
      matchSpec({
        filter: {
          op: "and",
          conditions: [{ fieldId: dealAmount.id, operator: "gt", value: 5 }],
        },
        match: {
          tableId: companies,
          filter: { op: "and", conditions: [{ fieldId: industry.id, operator: "is", value: "s" }] },
          on: [{ left: dealCompany.id, right: companyName, mode: "ignore_case" }],
        },
        sorts: [{ fieldId: dealAmount.id, dir: "desc" }],
      }),
      { limit: 2 },
    );
    expect(page.counts).toEqual({ total: 4, matched: 1, several: 0 });
    expect(page.rows.map((r) => r.cells[dealName])).toEqual(["Orphan", "Pilot"]);
    const next = await runBaseQuery(
      open,
      matchSpec({ sorts: [{ fieldId: dealAmount.id, dir: "desc" }] }),
      { limit: 2, offset: 2 },
    );
    expect(next.rows.map((r) => r.cells[dealName])).toEqual(["Expansion", "Renewal"]);
  });

  it("queries one table with no match, and matches numbers and substrings", async () => {
    const plain = await runBaseQuery(open, { tableId: companies });
    expect(plain.counts).toEqual({ total: 4, matched: 0, several: 0 });
    const numeric = await runBaseQuery(open, {
      tableId: deals,
      match: { tableId: companies, on: [{ left: dealAmount.id, right: size.id, mode: "number" }] },
      keep: "matched",
    });
    expect(numeric.rows.map((r) => r.cells[dealName])).toEqual(["Orphan"]);
    const contains = await runBaseQuery(open, {
      tableId: companies,
      match: {
        tableId: deals,
        on: [{ left: companyName, right: dealCompany.id, mode: "contains" }],
      },
      keep: "matched",
    });
    expect(contains.rows.map((r) => r.cells[companyName])).toEqual([
      "Northwind",
      "Contoso",
      "contoso ",
      "Fabrikam",
    ]);
  });

  it("refuses specs that do not fit the base", () => {
    const { tables, fields } = open.schema;
    expect(checkQuerySpec({ tableId: "nope" }, tables, fields)).toMatch(/Choose a table/);
    expect(checkQuerySpec({ tableId: deals, keep: "matched" }, tables, fields)).toMatch(
      /match with/,
    );
    expect(
      checkFillSpec(
        {
          ...matchSpec(),
          multiple: "first",
          assignments: [
            {
              fieldId: dealLink.id,
              write: "overwrite",
              value: { kind: "match", fieldId: size.id },
            },
          ],
        },
        tables,
        fields,
      ),
    ).toMatch(/is a link/);
  });
});

describe("base fills", () => {
  const fill = (extra: Partial<BaseFillSpec> = {}): BaseFillSpec => ({
    ...matchSpec(),
    multiple: "first",
    assignments: [
      {
        fieldId: dealIndustry.id,
        write: "overwrite",
        value: { kind: "match", fieldId: industry.id },
      },
      { fieldId: dealLink.id, write: "overwrite", value: { kind: "link" } },
    ],
    ...extra,
  });

  const dealsByName = async () =>
    new Map(
      (await queryRecords(open, { tableId: deals })).records.map((r) => [r.cells[dealName], r]),
    );

  it("previews without writing, then fills by meaning and links the match", async () => {
    const preview = await stepBaseFill(open, fill(), { dryRun: true });
    expect(preview).toMatchObject({ scanned: 5, changed: 3, unmatched: 2, done: true });
    expect(preview.newOptions).toEqual(["Software"]);
    expect(preview.sample[0]).toMatchObject({ label: "Renewal" });
    expect((await dealsByName()).get("Renewal")!.cells[dealIndustry.id]).toBeNull();

    const run = await stepBaseFill(open, fill());
    expect(run.changed).toBe(3);
    const after = await dealsByName();
    // Options map by name across fields; the missing one was created on the target.
    const options = open.schema.fields.find((f) => f.id === dealIndustry.id)!.config.options!;
    expect(options.map((o) => o.name)).toEqual(["Retail", "Software"]);
    expect(after.get("Renewal")!.cells[dealIndustry.id]).toBe("retail");
    expect(after.get("Expansion")!.cells[dealIndustry.id]).toBe(
      options.find((o) => o.name === "Software")!.id,
    );
    expect(after.get("Renewal")!.cells[dealLink.id]).toEqual([{ id: 1, label: "Northwind" }]);
    // Unmatched records are left alone, as UPDATE … FROM would.
    expect(after.get("Pilot")!.cells[dealLink.id]).toEqual([]);

    const restored = await undoBaseFill(open, deals, run.undo);
    expect(restored).toBe(3);
    const back = await dealsByName();
    expect(back.get("Renewal")!.cells[dealIndustry.id]).toBeNull();
    expect(back.get("Renewal")!.cells[dealLink.id]).toEqual([]);
    expect(back.get("Trial")!.cells[dealIndustry.id]).toBe("retail");
  });

  it("only fills empty cells, skips ambiguous matches, and reports what it could not convert", async () => {
    const run = await stepBaseFill(
      open,
      fill({
        multiple: "skip",
        assignments: [
          {
            fieldId: dealIndustry.id,
            write: "fill_empty",
            value: { kind: "match", fieldId: industry.id },
          },
          {
            fieldId: dealAmount.id,
            write: "overwrite",
            value: { kind: "match", fieldId: companyName },
          },
        ],
      }),
    );
    expect(run).toMatchObject({ skippedSeveral: 1, unmatched: 2, unconverted: 2, changed: 1 });
    const after = await dealsByName();
    expect(after.get("Renewal")!.cells[dealIndustry.id]).toBe("retail");
    // Trial already had an industry and its company has none: nothing to fill.
    expect(after.get("Trial")!.cells[dealIndustry.id]).toBe("retail");
    expect(after.get("Expansion")!.cells[dealIndustry.id]).toBeNull();
    expect(after.get("Renewal")!.cells[dealAmount.id]).toBe(10);
  });

  it("sets constants and other fields on one table, in chunks", async () => {
    const rows = Array.from({ length: FILL_CHUNK + 20 }, (_, i) => ({ [dealName]: `Bulk ${i}` }));
    await createRecords(open, deals, rows, write);
    const spec: BaseFillSpec = {
      tableId: deals,
      filter: {
        op: "and",
        conditions: [{ fieldId: dealName, operator: "contains", value: "Bulk" }],
      },
      multiple: "first",
      assignments: [
        { fieldId: dealAmount.id, write: "overwrite", value: { kind: "constant", text: "7" } },
        {
          fieldId: dealCompany.id,
          write: "overwrite",
          value: { kind: "field", fieldId: dealName },
        },
      ],
    };
    const first = await stepBaseFill(open, spec);
    expect(first).toMatchObject({ scanned: FILL_CHUNK, changed: FILL_CHUNK, done: false });
    const second = await stepBaseFill(open, spec, { cursor: first.cursor });
    expect(second).toMatchObject({ scanned: 20, changed: 20, done: true });
    const done = await stepBaseFill(open, spec, { dryRun: true });
    expect(done.changed).toBe(0);
    const [sample] = await getRecords(open, deals, [first.cursor!]);
    expect(sample!.cells[dealAmount.id]).toBe(7);
    expect(sample!.cells[dealCompany.id]).toBe(sample!.cells[dealName]);
  });
});

describe("query text", () => {
  it("reads as SQL without being SQL", () => {
    const { tables, fields } = open.schema;
    expect(queryText(matchSpec({ keep: "unmatched" }), tables, fields, [industry.id])).toBe(
      [
        "SELECT Deals.*, Companies.Industry",
        "FROM Deals",
        'LEFT JOIN Companies ON lower(Deals."Company name") = lower(Companies.Name)',
        "WHERE Companies IS MISSING",
      ].join("\n"),
    );
    expect(
      queryText(
        {
          ...matchSpec(),
          multiple: "skip",
          assignments: [
            {
              fieldId: dealIndustry.id,
              write: "fill_empty",
              value: { kind: "match", fieldId: industry.id },
            },
            { fieldId: dealLink.id, write: "overwrite", value: { kind: "link" } },
          ],
        },
        tables,
        fields,
      ),
    ).toBe(
      [
        "UPDATE Deals",
        "SET Industry = Companies.Industry IF EMPTY,",
        "    Company = LINK(Companies)",
        "FROM Companies",
        'WHERE lower(Deals."Company name") = lower(Companies.Name)',
        "ON MANY MATCHES TAKE FIRST".replace("TAKE FIRST", "SKIP"),
      ].join("\n"),
    );
  });
});
