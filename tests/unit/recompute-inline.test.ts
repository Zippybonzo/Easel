import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow, updateRowValues } = await import("@/server/db/queries/row-writes");
const { bulkWriteRows } = await import("@/server/db/queries/row-bulk");
const { loadRow } = await import("@/server/db/queries/rows");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
});

const make = async (title: string) =>
  (
    await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title,
      actorId: "alice",
    })
  ).databaseId;

const recomputeJobs = () =>
  env.jobs.filter((j) => (j.body as { type?: string })?.type === "recompute");

describe("formulas and rollups follow a person's edit in the same request", () => {
  it("returns a row's own formula with the edit that changed its input", async () => {
    const db = await make("Orders");
    const qty = await createProperty({
      databaseId: db,
      name: "Qty",
      type: "number",
      actorId: "alice",
    });
    const total = await createProperty({
      databaseId: db,
      name: "Total",
      type: "formula",
      config: { expression: 'prop("Qty") * 2' },
      actorId: "alice",
    });
    const row = await createRow({ databaseId: db, actorId: "alice", values: { [qty.id]: 3 } });
    expect((await loadRow(row.id, db))!.values[total.id]).toBe(6);
    const edited = await updateRowValues(row.id, { [qty.id]: 5 }, "alice");
    expect(edited!.values[total.id]).toBe(10);
    expect(recomputeJobs()).toHaveLength(0);
  });

  it("updates rollups in another database that read the edited row", async () => {
    const projects = await make("Projects");
    const tasks = await make("Tasks");
    const points = await createProperty({
      databaseId: tasks,
      name: "Points",
      type: "number",
      actorId: "alice",
    });
    const link = await createProperty({
      databaseId: projects,
      name: "Tasks",
      type: "relation",
      config: { targetDatabaseId: tasks, twoWay: false, limit: "multiple" },
      actorId: "alice",
    });
    const sum = await createProperty({
      databaseId: projects,
      name: "Points total",
      type: "rollup",
      config: { relationPropertyId: link.id, targetPropertyId: points.id, function: "sum" },
      actorId: "alice",
    });
    const task = await createRow({
      databaseId: tasks,
      actorId: "alice",
      values: { [points.id]: 2 },
    });
    const project = await createRow({
      databaseId: projects,
      actorId: "alice",
      values: { [link.id]: [task.id] },
    });
    expect((await loadRow(project.id, projects))!.values[sum.id]).toBe(2);
    await updateRowValues(task.id, { [points.id]: 7 }, "alice");
    expect((await loadRow(project.id, projects))!.values[sum.id]).toBe(7);
  });

  it("counts a row linked from the other side of a two-way relation at once", async () => {
    const projects = await make("Projects");
    const tasks = await make("Tasks");
    const link = await createProperty({
      databaseId: projects,
      name: "Tasks",
      type: "relation",
      config: { targetDatabaseId: tasks, twoWay: true, limit: "multiple" },
      actorId: "alice",
    });
    const count = await createProperty({
      databaseId: projects,
      name: "Task count",
      type: "rollup",
      config: { relationPropertyId: link.id, function: "count_all" },
      actorId: "alice",
    });
    const project = await createRow({ databaseId: projects, actorId: "alice" });
    const { loadProperties } = await import("@/server/db/queries/database");
    const reverse = (await loadProperties(tasks)).find((p) => p.type === "relation")!;
    await createRow({
      databaseId: tasks,
      actorId: "alice",
      values: { [reverse.id]: [project.id] },
    });
    expect((await loadRow(project.id, projects))!.values[count.id]).toBe(1);
  });

  it("leaves a large paste to the queue", async () => {
    const db = await make("Many");
    const qty = await createProperty({
      databaseId: db,
      name: "Qty",
      type: "number",
      actorId: "alice",
    });
    await createProperty({
      databaseId: db,
      name: "Double",
      type: "formula",
      config: { expression: 'prop("Qty") * 2' },
      actorId: "alice",
    });
    env.jobs.length = 0;
    await bulkWriteRows({
      databaseId: db,
      cells: [],
      creates: Array.from({ length: 30 }, (_, i) => ({ [qty.id]: i })),
      actorId: "alice",
    });
    expect(recomputeJobs()).toHaveLength(1);
  });
});

describe("a new row starts with its constant formulas", () => {
  it("computes a formula that reads nothing, on a row created with no values", async () => {
    const db = await make("Constants");
    const two = await createProperty({
      databaseId: db,
      name: "Two",
      type: "formula",
      config: { expression: "1 + 1" },
      actorId: "alice",
    });
    const row = await createRow({ databaseId: db, actorId: "alice" });
    expect(row.values[two.id]).toBe(2);
    expect(recomputeJobs()).toHaveLength(0);
  });
});
