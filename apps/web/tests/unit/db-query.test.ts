import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedTeamspace, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { queryRows } = await import("@/server/db/queries/rows");
const { setPropertyValues } = await import("@/server/db/queries/values");
const { propertyMap } = await import("@/server/db/queries/database");

let env: TestEnv;
let databaseId: string;
let numberId: string;
let dateId: string;
let statusId: string;
let selectId: string;
let createdById: string;
let statusOptions: string[];

async function addRow(title: string, values: Record<string, unknown> = {}) {
  const row = await createRow({ databaseId, actorId: "alice", title });
  if (Object.keys(values).length)
    await setPropertyValues(row.id, databaseId, values, "alice", { skipRecompute: true });
  return row.id;
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
  databaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Tasks",
      actorId: "alice",
    })
  ).databaseId;
  const number = await createProperty({
    databaseId,
    name: "Effort",
    type: "number",
    actorId: "alice",
  });
  numberId = number.id;
  const date = await createProperty({ databaseId, name: "Due", type: "date", actorId: "alice" });
  dateId = date.id;
  const select = await createProperty({
    databaseId,
    name: "Size",
    type: "select",
    actorId: "alice",
    options: [{ name: "Zebra" }, { name: "Apple" }, { name: "Mango" }],
  });
  selectId = select.id;
  const createdBy = await createProperty({
    databaseId,
    name: "Made by",
    type: "created_by",
    actorId: "alice",
  });
  createdById = createdBy.id;
  const props = await propertyMap(databaseId);
  const status = [...props.values()].find((p) => p.type === "status")!;
  statusId = status.id;
  statusOptions = status.options!.map((o) => o.id);
});

describe("query pagination", () => {
  it("pages through every row with a cursor and reports the full total", async () => {
    for (let i = 0; i < 7; i++) await addRow(`Row ${i}`);
    const seen: string[] = [];
    let cursor: string | null = null;
    let total = 0;
    for (let guard = 0; guard < 10; guard++) {
      const page: Awaited<ReturnType<typeof queryRows>> = await queryRows({
        databaseId,
        limit: 3,
        cursor,
      });
      total = page.total;
      seen.push(...page.rows.map((r) => r.id));
      cursor = page.nextCursor ?? null;
      if (!cursor) break;
    }
    expect(total).toBe(7);
    expect(new Set(seen).size).toBe(7);
  });

  it("pages within each group and continues a single group by key", async () => {
    for (let i = 0; i < 5; i++) await addRow(`A${i}`, { [statusId]: statusOptions[0] });
    for (let i = 0; i < 2; i++) await addRow(`B${i}`, { [statusId]: statusOptions[1] });
    const first = await queryRows({
      databaseId,
      limit: 2,
      groupBy: { propertyId: statusId },
    });
    const groupA = first.groups!.find((g) => g.key === statusOptions[0])!;
    const groupB = first.groups!.find((g) => g.key === statusOptions[1])!;
    expect(groupA.count).toBe(5);
    expect(groupA.rows).toHaveLength(2);
    expect(groupA.nextCursor).toBeTruthy();
    expect(groupB.rows).toHaveLength(2);
    expect(groupB.nextCursor).toBeNull();
    expect(first.rows).toHaveLength(4);

    const more = await queryRows({
      databaseId,
      limit: 2,
      groupBy: { propertyId: statusId },
      groupKey: statusOptions[0],
      cursor: groupA.nextCursor,
    });
    expect(more.groups).toHaveLength(1);
    expect(more.groups![0]!.rows).toHaveLength(2);
    const firstIds = new Set(groupA.rows!.map((r) => r.id));
    for (const r of more.groups![0]!.rows!) expect(firstIds.has(r.id)).toBe(false);
  });
});

describe("hidden groups", () => {
  it("reports hidden groups separately without loading their rows", async () => {
    await addRow("a", { [statusId]: statusOptions[0] });
    await addRow("b", { [statusId]: statusOptions[1] });
    const result = await queryRows({
      databaseId,
      groupBy: { propertyId: statusId, hidden: [statusOptions[1]!] },
    });
    expect(result.groups!.some((g) => g.key === statusOptions[1])).toBe(false);
    expect(result.hiddenGroups!.find((g) => g.key === statusOptions[1])?.count).toBe(1);
    expect(result.rows.map((r) => r.title)).toEqual(["a"]);
  });
});

describe("filters", () => {
  it("keeps OR semantics when a child needs JS evaluation", async () => {
    await addRow("Small", { [numberId]: 1 });
    await addRow("Big", { [numberId]: 100 });
    await addRow("Other", { [numberId]: 50 });
    const result = await queryRows({
      databaseId,
      filter: {
        op: "or",
        conditions: [
          { property: numberId, operator: "greater_than", value: 90 },
          { property: numberId, operator: "less_than", value: 5 },
        ],
      },
    });
    expect(result.rows.map((r) => r.title).sort()).toEqual(["Big", "Small"]);
  });

  it("matches created-by against @me", async () => {
    await addRow("Mine");
    const result = await queryRows({
      databaseId,
      userId: "alice",
      filter: {
        op: "and",
        conditions: [{ property: createdById, operator: "contains", value: "@me" }],
      },
    });
    expect(result.rows.map((r) => r.title)).toEqual(["Mine"]);
    const none = await queryRows({
      databaseId,
      userId: "bob",
      filter: {
        op: "and",
        conditions: [{ property: createdById, operator: "contains", value: "@me" }],
      },
    });
    expect(none.rows).toHaveLength(0);
  });
});

describe("sorting", () => {
  it("orders text case-insensitively and naturally", async () => {
    await addRow("item 10");
    await addRow("Item 2");
    await addRow("apple");
    const props = await propertyMap(databaseId);
    const title = [...props.values()].find((p) => p.type === "title")!;
    const result = await queryRows({
      databaseId,
      sorts: [{ property: title.id, direction: "asc" }],
    });
    expect(result.rows.map((r) => r.title)).toEqual(["apple", "Item 2", "item 10"]);
  });

  it("orders select values by option order, empties last in both directions", async () => {
    const props = await propertyMap(databaseId);
    const options = props.get(selectId)!.options!;
    const byName = (n: string) => options.find((o) => o.name === n)!.id;
    await addRow("m", { [selectId]: byName("Mango") });
    await addRow("z", { [selectId]: byName("Zebra") });
    await addRow("none");
    await addRow("a", { [selectId]: byName("Apple") });
    const asc = await queryRows({
      databaseId,
      sorts: [{ property: selectId, direction: "asc" }],
    });
    expect(asc.rows.map((r) => r.title)).toEqual(["z", "a", "m", "none"]);
    const desc = await queryRows({
      databaseId,
      sorts: [{ property: selectId, direction: "desc" }],
    });
    expect(desc.rows.map((r) => r.title)).toEqual(["m", "a", "z", "none"]);
  });

  it("puts empty numbers last when descending", async () => {
    await addRow("one", { [numberId]: 1 });
    await addRow("blank");
    await addRow("three", { [numberId]: 3 });
    const desc = await queryRows({
      databaseId,
      sorts: [{ property: numberId, direction: "desc" }],
    });
    expect(desc.rows.map((r) => r.title)).toEqual(["three", "one", "blank"]);
  });
});

describe("date window", () => {
  it("returns only rows overlapping the requested window", async () => {
    await addRow("in", { [dateId]: { start: "2026-03-10T00:00:00.000Z" } });
    await addRow("spans", {
      [dateId]: { start: "2026-02-25T00:00:00.000Z", end: "2026-03-05T00:00:00.000Z" },
    });
    await addRow("out", { [dateId]: { start: "2026-05-01T00:00:00.000Z" } });
    await addRow("undated");
    const result = await queryRows({
      databaseId,
      dateWindow: {
        propertyId: dateId,
        from: "2026-03-01T00:00:00.000Z",
        to: "2026-04-01T00:00:00.000Z",
      },
    });
    expect(result.rows.map((r) => r.title).sort()).toEqual(["in", "spans"]);
  });
});

describe("creating a row with the client's id", () => {
  it("uses the id the client made, so the row it drew is the row that exists", async () => {
    const { newId } = await import("@/lib/ids");
    const id = newId();
    const row = await createRow({ databaseId, actorId: "alice", id, values: { [numberId]: 4 } });
    expect(row.id).toBe(id);
    expect(row.values[numberId]).toBe(4);
  });
});
