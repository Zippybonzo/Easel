import { evaluateFilter } from "@/bases/filter-eval";
import type { FilterGroup } from "@/bases/types";
import type { SessionUser } from "@/server/auth/session";
import { ingestRows } from "@/server/bases/connectors/ingest";
import { createAndEmit, updateAndEmit } from "@/server/bases/mutations";
import {
  aggregateRecords,
  createRecords,
  deleteWhere,
  getRecords,
  groupAggregate,
  queryRecords,
  reorderRecords,
  updateRecords,
  updateWhere,
} from "@/server/bases/records";
import {
  type OpenBase,
  baseAccessFor,
  bumpBaseRevision,
  createBaseRecord,
  getBaseById,
  openBase,
} from "@/server/bases/registry";
import { createField, createTable, deleteField, updateField } from "@/server/bases/structure";
import { beforeEach, describe, expect, it } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

let env: TestEnv;
let open: OpenBase;
let tableId: string;
let nameId: string;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "u1", "owner");
  const base = await createBaseRecord({
    workspaceId: "ws-default",
    name: "CRM",
    createdBy: "u1",
    parentType: "workspace_private",
    parentId: null,
  });
  open = await openBase(base, "manage", "u1");
  const t = await createTable(open, { name: "Deals" });
  tableId = t.tableId;
  nameId = t.primaryFieldId;
});

const write = { actorId: "u1" };

describe("bases storage (shared driver)", () => {
  it("creates records in the order given even when their filled columns differ", async () => {
    const note = await createField(open, tableId, { name: "Note", type: "text" });
    const rows = [
      { [nameId]: "a", [note.id]: "x" },
      { [nameId]: "b" },
      { [nameId]: "c", [note.id]: "y" },
      { [nameId]: "d" },
    ];
    const ids = await createRecords(open, tableId, rows, write);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
    const page = await queryRecords(open, { tableId, limit: 10 });
    expect(page.records.map((r) => r.cells[nameId])).toEqual(["a", "b", "c", "d"]);
  });

  it("is a page of kind base, stored in prefixed tables in the main database", async () => {
    const page = env.DB.sqlite
      .prepare("SELECT kind, title FROM pages WHERE id = ?")
      .get(open.base.id) as { kind: string; title: string };
    expect(page).toEqual({ kind: "base", title: "CRM" });
    expect(open.store.driver).toBe("shared");
    const tables = env.DB.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'bx_%'")
      .all() as { name: string }[];
    expect(tables.some((t) => t.name.endsWith(`t_${tableId.toLowerCase()}`))).toBe(true);
    expect(tables.some((t) => t.name.endsWith("__fields"))).toBe(true);
  });

  it("inserts in parameter-limited chunks and pages, sorts, filters and searches in SQL", async () => {
    const amount = await createField(open, tableId, { name: "Amount", type: "number" });
    const stage = await createField(open, tableId, {
      name: "Stage",
      type: "single_select",
      config: {
        options: [
          { id: "lead", name: "Lead", color: "blue" },
          { id: "won", name: "Won", color: "green" },
        ],
      },
    });
    const rows = Array.from({ length: 450 }, (_, i) => ({
      [nameId]: `Deal ${i}`,
      [amount.id]: i,
      [stage.id]: i % 3 === 0 ? "won" : "lead",
    }));
    const ids = await createRecords(open, tableId, rows, write);
    expect(ids).toHaveLength(450);
    expect(new Set(ids).size).toBe(450);

    const page = await queryRecords(open, {
      tableId,
      sorts: [{ fieldId: amount.id, dir: "desc" }],
      filter: { op: "and", conditions: [{ fieldId: stage.id, operator: "is", value: "won" }] },
      limit: 10,
    });
    expect(page.total).toBe(150);
    expect(page.records[0]!.cells[amount.id]).toBe(447);
    expect(page.records[0]!.cells[stage.id]).toBe("won");

    const searched = await queryRecords(open, { tableId, search: "deal 44", limit: 50 });
    expect(searched.total).toBe(11);

    const grouped = await queryRecords(open, {
      tableId,
      groupBy: { fieldId: stage.id, dir: "asc" },
      limit: 5,
    });
    expect(grouped.groups).toEqual([
      { key: "lead", count: 300 },
      { key: "won", count: 150 },
    ]);
    expect(grouped.records[0]!.cells[stage.id]).toBe("lead");

    const agg = await aggregateRecords(open, {
      tableId,
      aggregates: { [amount.id]: "sum", [stage.id]: "unique" },
    });
    expect(agg.total).toBe(450);
    expect(agg.values[amount.id]).toBe((449 * 450) / 2);
    expect(agg.values[stage.id]).toBe(2);

    const chart = await groupAggregate(open, {
      tableId,
      groupFieldId: stage.id,
      fn: "sum",
      valueFieldId: amount.id,
    });
    expect(chart.map((c) => c.key)).toEqual(["lead", "won"]);
  });

  it("lets a field's precision and description be cleared again", async () => {
    const price = await createField(open, tableId, {
      name: "Price",
      type: "number",
      config: { precision: 2, description: "Net of tax" },
    });
    expect(price.config.precision).toBe(2);
    // An edit is merged over the stored config, so "Automatic" arrives as an explicit null.
    const cleared = await updateField(open, price.id, {
      config: { precision: null as never, description: "" },
    });
    expect(cleared.config.precision).toBeUndefined();
    expect(cleared.config.description).toBeUndefined();
    // A real zero is still a precision, and currency falls back to two places.
    const whole = await updateField(open, price.id, { config: { precision: 0 } });
    expect(whole.config.precision).toBe(0);
    const money = await updateField(open, price.id, {
      type: "currency",
      config: { precision: null as never },
    });
    expect(money.config.precision).toBe(2);
  });

  it("filters with nested OR groups and bulk-updates by filter", async () => {
    const amount = await createField(open, tableId, { name: "Amount", type: "number" });
    const done = await createField(open, tableId, { name: "Done", type: "checkbox" });
    await createRecords(
      open,
      tableId,
      Array.from({ length: 20 }, (_, i) => ({ [nameId]: `R${i}`, [amount.id]: i })),
      write,
    );
    const filter = {
      op: "or" as const,
      conditions: [
        { fieldId: amount.id, operator: "lt", value: 3 },
        {
          op: "and" as const,
          conditions: [
            { fieldId: amount.id, operator: "gte", value: 15 },
            { fieldId: nameId, operator: "ends_with", value: "9" },
          ],
        },
      ],
    };
    const res = await queryRecords(open, { tableId, filter, limit: 100 });
    expect(res.records.map((r) => r.cells[amount.id])).toEqual([0, 1, 2, 19]);
    const changed = await updateWhere(open, { tableId, filter }, { [done.id]: true }, write);
    expect(changed).toBe(4);
    const checked = await queryRecords(open, {
      tableId,
      filter: { op: "and", conditions: [{ fieldId: done.id, operator: "checked" }] },
    });
    expect(checked.total).toBe(4);
    const removed = await deleteWhere(open, { tableId, filter, exceptIds: [1] });
    expect(removed).toBe(3);
    expect((await queryRecords(open, { tableId })).total).toBe(17);
  });

  it("links tables both ways with lookups, rollups and counts", async () => {
    const people = await createTable(open, { name: "People" });
    const age = await createField(open, people.tableId, { name: "Age", type: "number" });
    const link = await createField(open, tableId, {
      name: "Owners",
      type: "link",
      config: { tableId: people.tableId },
    });
    expect(link.config.inverseFieldId).toBeTruthy();
    const lookup = await createField(open, tableId, {
      name: "Owner ages",
      type: "lookup",
      config: { linkFieldId: link.id, fieldId: age.id },
    });
    const rollup = await createField(open, tableId, {
      name: "Total age",
      type: "rollup",
      config: { linkFieldId: link.id, fieldId: age.id, fn: "sum" },
    });
    const count = await createField(open, tableId, {
      name: "Owner count",
      type: "count",
      config: { linkFieldId: link.id },
    });
    const [ada, bob] = await createRecords(
      open,
      people.tableId,
      [
        { [people.primaryFieldId]: "Ada", [age.id]: 36 },
        { [people.primaryFieldId]: "Bob", [age.id]: 40 },
      ],
      write,
    );
    const [deal] = await createRecords(
      open,
      tableId,
      [{ [nameId]: "Big", [link.id]: [ada, bob] }],
      write,
    );
    const [record] = await getRecords(open, tableId, [deal!]);
    expect((record!.cells[link.id] as { label: string }[]).map((l) => l.label).sort()).toEqual([
      "Ada",
      "Bob",
    ]);
    expect((record!.cells[lookup.id] as number[]).sort()).toEqual([36, 40]);
    expect(record!.cells[rollup.id]).toBe(76);
    expect(record!.cells[count.id]).toBe(2);

    const [adaRecord] = await getRecords(open, people.tableId, [ada!]);
    expect(adaRecord!.cells[link.config.inverseFieldId!]).toEqual([{ id: deal, label: "Big" }]);

    const byLink = await queryRecords(open, {
      tableId,
      filter: { op: "and", conditions: [{ fieldId: link.id, operator: "contains", value: "ada" }] },
    });
    expect(byLink.total).toBe(1);

    await updateRecords(open, tableId, [{ id: deal!, cells: { [link.id]: [bob] } }], write);
    const [after] = await getRecords(open, tableId, [deal!]);
    expect(after!.cells[count.id]).toBe(1);

    await deleteField(open, link.id);
    expect(open.schema.fields.some((f) => f.id === link.config.inverseFieldId)).toBe(false);
  });

  it("converts field types in place", async () => {
    const status = await createField(open, tableId, { name: "Status", type: "text" });
    await createRecords(
      open,
      tableId,
      [
        { [nameId]: "a", [status.id]: "Open" },
        { [nameId]: "b", [status.id]: "Closed" },
        { [nameId]: "c", [status.id]: "Open" },
      ],
      write,
    );
    const converted = await updateField(open, status.id, { type: "single_select" });
    expect(converted.config.options?.map((o) => o.name).sort()).toEqual(["Closed", "Open"]);
    const open1 = converted.config.options!.find((o) => o.name === "Open")!;
    const res = await queryRecords(open, {
      tableId,
      filter: { op: "and", conditions: [{ fieldId: status.id, operator: "is", value: open1.id }] },
    });
    expect(res.total).toBe(2);
    const back = await updateField(open, status.id, { type: "text" });
    const [first] = (await queryRecords(open, { tableId, limit: 1 })).records;
    expect(first!.cells[back.id]).toBe("Open");

    const n = await createField(open, tableId, { name: "N", type: "text" });
    await updateRecords(open, tableId, [{ id: first!.id, cells: { [n.id]: "1,234.5" } }], write);
    await updateField(open, n.id, { type: "number" });
    const [again] = await getRecords(open, tableId, [first!.id]);
    expect(again!.cells[n.id]).toBe(1234.5);
  });

  it("converts digit-run timestamps to dates in SQL, from numbers and from text", async () => {
    const stamp = await createField(open, tableId, { name: "Stamp", type: "number" });
    const text = await createField(open, tableId, { name: "Stamp text", type: "text" });
    await createRecords(
      open,
      tableId,
      [
        { [nameId]: "a", [stamp.id]: 20241103110933, [text.id]: "20241103110933" },
        { [nameId]: "b", [stamp.id]: 20240231000000, [text.id]: "3 Nov 2024" },
        { [nameId]: "c", [stamp.id]: 20250101, [text.id]: "not a date" },
      ],
      write,
    );
    await updateField(open, stamp.id, { type: "date", config: { includeTime: true } });
    await updateField(open, text.id, { type: "date", config: { includeTime: true } });
    const { records } = await queryRecords(open, { tableId });
    expect(records.map((r) => r.cells[stamp.id])).toEqual([
      "2024-11-03T11:09:33.000Z",
      null, // 31 February is not a date
      "2025-01-01T00:00:00.000Z",
    ]);
    expect(records.map((r) => r.cells[text.id])).toEqual([
      "2024-11-03T11:09:33.000Z",
      "2024-11-03T00:00:00.000Z",
      null,
    ]);
  });

  it("keeps a table's own row order: dragged records move, the rest stay put", async () => {
    const made = await createRecords(
      open,
      tableId,
      ["a", "b", "c", "d", "e"].map((n) => ({ [nameId]: n })),
      write,
    );
    const [a, b, c, d, e] = made as [number, number, number, number, number];
    const names = async () =>
      (await queryRecords(open, { tableId })).records.map((r) => r.cells[nameId]);
    expect(await names()).toEqual(["a", "b", "c", "d", "e"]);
    await reorderRecords(open, tableId, [d, e], b);
    expect(await names()).toEqual(["a", "d", "e", "b", "c"]);
    await reorderRecords(open, tableId, [a], null);
    expect(await names()).toEqual(["d", "e", "b", "c", "a"]);
    // Many moves into one gap exhaust the midpoints; the table renumbers and carries on.
    for (let i = 0; i < 70; i++) await reorderRecords(open, tableId, [i % 2 ? c : a], b);
    const order = await names();
    expect(order.slice(0, 2)).toEqual(["d", "e"]);
    expect(order[4]).toBe("b");
    expect(new Set(order).size).toBe(5);
    // A new record still lands at the end, and paging by id ignores the dragged order.
    await createRecords(open, tableId, [{ [nameId]: "f" }], write);
    expect((await names()).at(-1)).toBe("f");
    const byId = await queryRecords(open, { tableId, after: 0 });
    expect(byId.records.map((r) => r.id)).toEqual(
      [...byId.records.map((r) => r.id)].sort((x, y) => x - y),
    );
    void c;
  });

  it("computes formulas from other fields", async () => {
    const price = await createField(open, tableId, { name: "Price", type: "number" });
    const f = await createField(open, tableId, {
      name: "With tax",
      type: "formula",
      config: { expression: 'prop("Price") * 2' },
    });
    const [id] = await createRecords(open, tableId, [{ [nameId]: "x", [price.id]: 21 }], write);
    const [r] = await getRecords(open, tableId, [id!]);
    expect(r!.cells[f.id]).toBe(42);
  });

  it("filters, sorts, groups and totals by formula results, and keeps them current", async () => {
    const price = await createField(open, tableId, { name: "Price", type: "number" });
    const made = await createAndEmit(open, tableId, [
      { [nameId]: "a", [price.id]: 10 },
      { [nameId]: "b", [price.id]: 30 },
      { [nameId]: "c", [price.id]: 20 },
    ]);
    // Added after the records exist: creating the field backfills its stored results.
    const double = await createField(open, tableId, {
      name: "Double",
      type: "formula",
      config: { expression: 'prop("Price") * 2' },
    });
    const big = await createField(open, tableId, {
      name: "Big",
      type: "formula",
      config: { expression: 'prop("Price") > 15' },
    });
    const label = await createField(open, tableId, {
      name: "Label",
      type: "formula",
      config: { expression: 'prop("Name") + "!"' },
    });
    expect(double.config.resultKind).toBe("number");
    expect(big.config.resultKind).toBe("checkbox");
    expect(label.config.resultKind).toBe("text");

    const names = async (input: Partial<Parameters<typeof queryRecords>[1]>) =>
      (await queryRecords(open, { tableId, ...input })).records.map((r) => r.cells[nameId]);
    expect(await names({ sorts: [{ fieldId: double.id, dir: "desc" }] })).toEqual(["b", "c", "a"]);
    const over = (value: number): FilterGroup => ({
      op: "and",
      conditions: [{ fieldId: double.id, operator: "gt", value }],
    });
    expect(await names({ filter: over(30) })).toEqual(["b", "c"]);
    expect(
      await names({
        filter: { op: "and", conditions: [{ fieldId: big.id, operator: "checked" }] },
      }),
    ).toEqual(["b", "c"]);
    expect(
      await names({
        filter: {
          op: "and",
          conditions: [{ fieldId: label.id, operator: "contains", value: "A!" }],
        },
      }),
    ).toEqual(["a"]);
    const grouped = await queryRecords(open, {
      tableId,
      groupBy: { fieldId: big.id, dir: "asc" },
      groupAggregates: { [double.id]: "sum" },
    });
    expect(grouped.groups?.map((g) => [g.count, g.values?.[double.id]])).toEqual([
      [1, 20],
      [2, 100],
    ]);
    const totals = await aggregateRecords(open, { tableId, aggregates: { [double.id]: "sum" } });
    expect(totals.values[double.id]).toBe(120);

    // An edit moves the record through the filter and the sort.
    await updateAndEmit(open, tableId, [{ id: made[0]!.id, cells: { [price.id]: 100 } }]);
    expect(await names({ filter: over(30) })).toEqual(["a", "b", "c"]);
    expect(await names({ sorts: [{ fieldId: double.id, dir: "desc" }] })).toEqual(["a", "b", "c"]);
    // Changing the expression recomputes every record.
    await updateField(open, double.id, { config: { expression: 'prop("Price") * -1' } });
    expect(await names({ sorts: [{ fieldId: double.id, dir: "desc" }] })).toEqual(["c", "b", "a"]);
    // Turning the formula into a plain field leaves it empty rather than full of old results.
    await updateField(open, double.id, { type: "number" });
    expect((await queryRecords(open, { tableId })).records.map((r) => r.cells[double.id])).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("refreshes formulas that read another table through a link when that table changes", async () => {
    const projects = await createTable(open, { name: "Projects" });
    const budget = await createField(open, projects.tableId, { name: "Budget", type: "number" });
    const link = await createField(open, tableId, {
      name: "Project",
      type: "link",
      config: { tableId: projects.tableId },
    });
    const lookup = await createField(open, tableId, {
      name: "Budget",
      type: "rollup",
      config: { linkFieldId: link.id, fieldId: budget.id, fn: "sum" },
    });
    const rich = await createField(open, tableId, {
      name: "Rich",
      type: "formula",
      config: { expression: 'prop("Budget") > 50' },
    });
    const [project] = await createAndEmit(open, projects.tableId, [{ [budget.id]: 10 }]);
    await createAndEmit(open, tableId, [{ [nameId]: "task", [link.id]: [project!.id] }]);
    const richOnes = async () =>
      (
        await queryRecords(open, {
          tableId,
          filter: { op: "and", conditions: [{ fieldId: rich.id, operator: "checked" }] },
        })
      ).total;
    expect(await richOnes()).toBe(0);
    await updateAndEmit(open, projects.tableId, [{ id: project!.id, cells: { [budget.id]: 99 } }]);
    expect(await richOnes()).toBe(1);
    void lookup;
  });

  it("sees a structure change made by another isolate on the very next request", async () => {
    // What a second isolate does: it changes the base's own database and bumps the revision,
    // but cannot reach into this isolate's schema cache.
    const other = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    await open.store.batch([
      {
        sql: `ALTER TABLE ${open.store.table(`t_${tableId.toLowerCase()}`)} ADD COLUMN "c_${other.toLowerCase()}"`,
      },
      {
        sql: `INSERT INTO ${open.store.table("_fields")} (id, table_id, name, type, config, position, created_at) VALUES (?, ?, 'Imported', 'text', '{}', 99, ?)`,
        params: [other, tableId, new Date().toISOString()],
      },
    ]);
    const stale = await openBase((await getBaseById(open.base.id))!, "manage", "u1");
    expect(stale.schema.fields.some((f) => f.id === other)).toBe(false);
    await bumpBaseRevision(open.base);
    const fresh = await openBase((await getBaseById(open.base.id))!, "manage", "u1");
    expect(fresh.schema.fields.some((f) => f.id === other)).toBe(true);
    // An import mapped to the new field is accepted, which is what used to fail.
    const result = await ingestRows(fresh, tableId, [nameId, other], [["a", "b"]]);
    expect(result.created).toBe(1);
  });

  it("names the field when an import is mapped to one it cannot fill", async () => {
    const f = await createField(open, tableId, {
      name: "Sum",
      type: "formula",
      config: { expression: "1 + 1" },
    });
    await expect(ingestRows(open, tableId, [nameId, f.id], [["a", "2"]])).rejects.toThrow(
      /"Sum" is a computed field/,
    );
  });

  it("charts a date field per week and per month, and as a running total", async () => {
    const when = await createField(open, tableId, { name: "When", type: "date" });
    const amount = await createField(open, tableId, { name: "Amount", type: "number" });
    await createRecords(
      open,
      tableId,
      [
        { [when.id]: "2024-11-04", [amount.id]: 10 }, // a Monday
        { [when.id]: "2024-11-10", [amount.id]: 5 }, // the Sunday of the same week
        { [when.id]: "2024-11-11", [amount.id]: 1 }, // the next Monday
        { [when.id]: "2025-01-15", [amount.id]: 4 },
        { [nameId]: "undated" },
      ],
      write,
    );
    const series = (input: Partial<Parameters<typeof groupAggregate>[1]>) =>
      groupAggregate(open, { tableId, groupFieldId: when.id, fn: "count", ...input }).then((p) =>
        p.map((x) => [x.key, x.value]),
      );
    expect((await series({ bucket: "week" })).slice(0, 3)).toEqual([
      ["2024-11-04", 2],
      ["2024-11-11", 1],
      ["2024-11-18", 0],
    ]);
    expect(await series({ bucket: "month" })).toEqual([
      ["2024-11", 3],
      ["2024-12", 0],
      ["2025-01", 1],
    ]);
    expect(await series({ bucket: "month", cumulative: true })).toEqual([
      ["2024-11", 3],
      ["2024-12", 3],
      ["2025-01", 4],
    ]);
    expect(
      await series({ bucket: "month", cumulative: true, fn: "sum", valueFieldId: amount.id }),
    ).toEqual([
      ["2024-11", 16],
      ["2024-12", 16],
      ["2025-01", 20],
    ]);
    expect(await series({ bucket: "quarter" })).toEqual([
      ["2024-Q4", 3],
      ["2025-Q1", 1],
    ]);
  });

  it("rejects values that do not fit the field", async () => {
    const email = await createField(open, tableId, { name: "Email", type: "email" });
    await expect(
      createRecords(open, tableId, [{ [email.id]: "not an email" }], write),
    ).rejects.toThrow(/email/);
    await expect(
      createRecords(open, tableId, [{ "01ARZ3NDEKTSV4RRFFQ69G5FAV": 1 }], write),
    ).rejects.toThrow(/Unknown field/);
  });

  it("gives the same answer in SQL as the in-memory evaluator", async () => {
    const n = await createField(open, tableId, { name: "N", type: "number" });
    const tags = await createField(open, tableId, {
      name: "Tags",
      type: "multi_select",
      config: {
        options: [
          { id: "a", name: "A", color: "red" },
          { id: "b", name: "B", color: "blue" },
        ],
      },
    });
    const when = await createField(open, tableId, { name: "When", type: "date" });
    const rows = Array.from({ length: 60 }, (_, i) => ({
      [nameId]: i % 7 === 0 ? null : `Row ${i}`,
      [n.id]: i % 5 === 0 ? null : i,
      [tags.id]: i % 3 === 0 ? [] : i % 3 === 1 ? ["a"] : ["a", "b"],
      [when.id]: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
    }));
    await createRecords(open, tableId, rows, write);
    const filters: FilterGroup[] = [
      { op: "and", conditions: [{ fieldId: n.id, operator: "neq", value: 10 }] },
      {
        op: "or",
        conditions: [
          { fieldId: nameId, operator: "is_empty" },
          { fieldId: tags.id, operator: "has_all_of", value: ["a", "b"] },
        ],
      },
      {
        op: "and",
        conditions: [
          { fieldId: tags.id, operator: "has_none_of", value: ["b"] },
          { fieldId: n.id, operator: "lte", value: 30 },
        ],
      },
      {
        op: "and",
        conditions: [
          {
            fieldId: when.id,
            operator: "is_on_or_after",
            value: { mode: "exact", date: "2026-01-20" },
          },
          { fieldId: nameId, operator: "ends_with", value: "1" },
        ],
      },
      {
        op: "or",
        conditions: [
          { fieldId: nameId, operator: "starts_with", value: "row 1" },
          { op: "and", conditions: [{ fieldId: n.id, operator: "is_empty" }] },
        ],
      },
    ];
    const all = (await queryRecords(open, { tableId, limit: 1000 })).records;
    const fields = new Map(open.schema.fields.map((f) => [f.id, f]));
    for (const filter of filters) {
      const sqlIds = (await queryRecords(open, { tableId, filter, limit: 1000 })).records.map(
        (r) => r.id,
      );
      const jsIds = all.filter((r) => evaluateFilter(filter, r.cells, fields)).map((r) => r.id);
      expect(sqlIds).toEqual(jsIds);
    }
  });

  it("maps page permissions to base access and closes trashed bases", async () => {
    await seedUser(env, "bob");
    const owner = { id: "u1" } as SessionUser;
    const bob = { id: "bob" } as SessionUser;
    expect(await baseAccessFor(owner, open.base)).toBe("manage");
    // A base in someone's Private section is theirs alone.
    expect(await baseAccessFor(bob, open.base)).toBe("none");
    env.DB.sqlite.prepare("UPDATE pages SET archived = 1 WHERE id = ?").run(open.base.id);
    const trashed = await getBaseById(open.base.id);
    expect(trashed?.deletedAt).toBeTruthy();
    expect(await baseAccessFor(owner, trashed!)).toBe("none");
  });
});
