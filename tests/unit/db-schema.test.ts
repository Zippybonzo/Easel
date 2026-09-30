import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, rows, seedTeamspace, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty, duplicateProperty, updateProperty } = await import(
  "@/server/db/queries/properties"
);
const { createRow } = await import("@/server/db/queries/row-writes");
const { setPropertyValues } = await import("@/server/db/queries/values");
const { propertyMap, loadProperties } = await import("@/server/db/queries/database");
const { loadRow } = await import("@/server/db/queries/rows");
const { recomputeRows } = await import("@/server/db/queries/recompute");

let env: TestEnv;

const newDatabase = async (title: string) =>
  (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title,
      actorId: "alice",
    })
  ).databaseId;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedTeamspace(env, "ts-open");
});

describe("property rename", () => {
  it("rewrites prop() references in formulas and rebuilds the dependency graph", async () => {
    const databaseId = await newDatabase("Sales");
    const price = await createProperty({
      databaseId,
      name: "Price",
      type: "number",
      actorId: "alice",
    });
    const formula = await createProperty({
      databaseId,
      name: "Double",
      type: "formula",
      actorId: "alice",
      config: { expression: 'if(prop("Price") > 0, "Price", "none")', resultType: "string" },
    });
    await updateProperty(price.id, { name: "Cost" }, "alice");
    const props = await propertyMap(databaseId);
    expect(props.get(formula.id)!.config.expression).toBe('if(prop("Cost") > 0, "Price", "none")');
    const graph = (
      await rows<{ dep_graph_json: string }>(
        env,
        "SELECT dep_graph_json FROM databases WHERE page_id = ?",
        [databaseId],
      )
    )[0]!.dep_graph_json;
    expect(JSON.parse(graph)[price.id]).toContain(formula.id);
  });
});

describe("unique id", () => {
  it("backfills existing rows when the property is added and applies prefix changes", async () => {
    const databaseId = await newDatabase("Tickets");
    const a = await createRow({ databaseId, actorId: "alice", title: "a" });
    const b = await createRow({ databaseId, actorId: "alice", title: "b" });
    const id = await createProperty({
      databaseId,
      name: "ID",
      type: "unique_id",
      actorId: "alice",
      config: { prefix: "T" },
    });
    const rowA = await loadRow(a.id, databaseId);
    const rowB = await loadRow(b.id, databaseId);
    const numbers = [rowA, rowB].map((r) => (r!.values[id.id] as any).number).sort();
    expect(numbers).toEqual([1, 2]);
    const c = await createRow({ databaseId, actorId: "alice", title: "c" });
    expect(((await loadRow(c.id, databaseId))!.values[id.id] as any).number).toBe(3);

    await updateProperty(id.id, { config: { prefix: "BUG" } }, "alice");
    const text = await rows<{ value_text: string }>(
      env,
      "SELECT value_text FROM property_values WHERE property_id = ? ORDER BY value_number",
      [id.id],
    );
    expect(text.map((r) => r.value_text)).toEqual(["BUG-1", "BUG-2", "BUG-3"]);
  });
});

describe("relations", () => {
  it("creates and removes the mirror property when two-way is toggled", async () => {
    const source = await newDatabase("Tasks");
    const target = await newDatabase("Projects");
    const project = await createRow({ databaseId: target, actorId: "alice", title: "P1" });
    const relation = await createProperty({
      databaseId: source,
      name: "Project",
      type: "relation",
      actorId: "alice",
      config: { targetDatabaseId: target, twoWay: false, limit: "single" },
    });
    const task = await createRow({ databaseId: source, actorId: "alice", title: "T1" });
    await setPropertyValues(task.id, source, { [relation.id]: [project.id] }, "alice", {
      skipRecompute: true,
    });

    expect((await loadProperties(target)).filter((p) => p.type === "relation")).toHaveLength(0);
    const enabled = await updateProperty(relation.id, { config: { twoWay: true } }, "alice");
    expect(enabled.config.limit).toBe("single");
    const mirrorId = enabled.config.syncedPropertyId as string;
    expect(mirrorId).toBeTruthy();
    const mirror = (await loadProperties(target)).find((p) => p.id === mirrorId)!;
    expect(mirror.config.syncedPropertyId).toBe(relation.id);
    expect((await loadRow(project.id, target))!.values[mirrorId] as string[]).toEqual([task.id]);

    const disabled = await updateProperty(relation.id, { config: { twoWay: false } }, "alice");
    expect(disabled.config.syncedPropertyId ?? null).toBeNull();
    expect((await loadProperties(target)).some((p) => p.id === mirrorId)).toBe(false);
  });

  it("keeps a single-limit relation to one page", async () => {
    const source = await newDatabase("Tasks");
    const target = await newDatabase("Projects");
    const p1 = await createRow({ databaseId: target, actorId: "alice", title: "P1" });
    const p2 = await createRow({ databaseId: target, actorId: "alice", title: "P2" });
    const relation = await createProperty({
      databaseId: source,
      name: "Project",
      type: "relation",
      actorId: "alice",
      config: { targetDatabaseId: target, limit: "single" },
    });
    const task = await createRow({ databaseId: source, actorId: "alice", title: "T1" });
    const result = await setPropertyValues(
      task.id,
      source,
      { [relation.id]: [p1.id, p2.id] },
      "alice",
      { skipRecompute: true },
    );
    expect(result.applied[relation.id]).toEqual([p2.id]);
  });
});

describe("rollups across databases", () => {
  it("queues a recompute for databases that roll up from the changed row", async () => {
    const projects = await newDatabase("Projects");
    const tasks = await newDatabase("Tasks");
    const effort = await createProperty({
      databaseId: tasks,
      name: "Effort",
      type: "number",
      actorId: "alice",
    });
    const link = await createProperty({
      databaseId: projects,
      name: "Tasks",
      type: "relation",
      actorId: "alice",
      config: { targetDatabaseId: tasks, limit: "multiple" },
    });
    const total = await createProperty({
      databaseId: projects,
      name: "Total effort",
      type: "rollup",
      actorId: "alice",
      config: {
        relationPropertyId: link.id,
        targetPropertyId: effort.id,
        function: "sum",
      },
    });
    const project = await createRow({ databaseId: projects, actorId: "alice", title: "P" });
    const task = await createRow({ databaseId: tasks, actorId: "alice", title: "T" });
    await setPropertyValues(task.id, tasks, { [effort.id]: 4 }, "alice", { skipRecompute: true });
    await setPropertyValues(project.id, projects, { [link.id]: [task.id] }, "alice", {
      skipRecompute: true,
    });
    await recomputeRows(projects, [project.id]);
    expect((await loadRow(project.id, projects))!.values[total.id]).toBe(4);

    await setPropertyValues(task.id, tasks, { [effort.id]: 10 }, "alice", { skipRecompute: true });
    env.jobs.length = 0;
    await recomputeRows(tasks, [task.id], { propertyIds: [effort.id] });
    const queued = env.jobs.map((j) => j.body).find((j) => j.type === "recompute");
    expect(queued).toMatchObject({ databaseId: projects, pageIds: [project.id] });
    await recomputeRows(queued.databaseId, queued.pageIds, {
      propertyIds: queued.propertyIds,
      depth: queued.depth,
    });
    expect((await loadRow(project.id, projects))!.values[total.id]).toBe(10);
  });
});

describe("duplicate property", () => {
  it("copies options and, on request, values", async () => {
    const databaseId = await newDatabase("Tasks");
    const select = await createProperty({
      databaseId,
      name: "Size",
      type: "select",
      actorId: "alice",
      options: [{ name: "Small" }, { name: "Large" }],
    });
    const row = await createRow({ databaseId, actorId: "alice", title: "r" });
    const large = select.options!.find((o) => o.name === "Large")!;
    await setPropertyValues(row.id, databaseId, { [select.id]: large.id }, "alice", {
      skipRecompute: true,
    });

    const bare = await duplicateProperty(select.id, "alice");
    expect(bare.options!.map((o) => o.name)).toEqual(["Small", "Large"]);
    expect(bare.options![0]!.id).not.toBe(select.options![0]!.id);
    expect((await loadRow(row.id, databaseId))!.values[bare.id]).toBeNull();

    const full = await duplicateProperty(select.id, "alice", { withValues: true });
    const copied = (await loadRow(row.id, databaseId))!.values[full.id];
    expect(full.options!.find((o) => o.id === copied)?.name).toBe("Large");
  });
});
