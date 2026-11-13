import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow, updateRowValues } = await import("@/server/db/queries/row-writes");
const { loadRow } = await import("@/server/db/queries/rows");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
});

describe("a rollup over a relation to its own database", () => {
  it("follows an edit to the row it reads (a parent's number, a link to itself)", async () => {
    const { databaseId: db } = await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title: "Tasks",
      actorId: "alice",
    });
    const points = await createProperty({
      databaseId: db,
      name: "Points",
      type: "number",
      actorId: "alice",
    });
    const parent = await createProperty({
      databaseId: db,
      name: "Parent",
      type: "relation",
      config: { targetDatabaseId: db, twoWay: false, limit: "multiple" },
      actorId: "alice",
    });
    const fromParent = await createProperty({
      databaseId: db,
      name: "Parent points",
      type: "rollup",
      config: { relationPropertyId: parent.id, targetPropertyId: points.id, function: "sum" },
      actorId: "alice",
    });
    const root = await createRow({ databaseId: db, actorId: "alice", values: { [points.id]: 2 } });
    const child = await createRow({
      databaseId: db,
      actorId: "alice",
      values: { [parent.id]: [root.id] },
    });
    expect((await loadRow(child.id, db))!.values[fromParent.id]).toBe(2);
    await updateRowValues(root.id, { [points.id]: 9 }, "alice");
    expect((await loadRow(child.id, db))!.values[fromParent.id]).toBe(9);
  });

  it("does not loop when a row links to itself", async () => {
    const { databaseId: db } = await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title: "Loop",
      actorId: "alice",
    });
    const points = await createProperty({
      databaseId: db,
      name: "Points",
      type: "number",
      actorId: "alice",
    });
    const link = await createProperty({
      databaseId: db,
      name: "Self",
      type: "relation",
      config: { targetDatabaseId: db, twoWay: false, limit: "multiple" },
      actorId: "alice",
    });
    const sum = await createProperty({
      databaseId: db,
      name: "Sum",
      type: "rollup",
      config: { relationPropertyId: link.id, targetPropertyId: points.id, function: "sum" },
      actorId: "alice",
    });
    const row = await createRow({ databaseId: db, actorId: "alice", values: { [points.id]: 3 } });
    await updateRowValues(row.id, { [link.id]: [row.id] }, "alice");
    await updateRowValues(row.id, { [points.id]: 4 }, "alice");
    expect((await loadRow(row.id, db))!.values[sum.id]).toBe(4);
  });
});
