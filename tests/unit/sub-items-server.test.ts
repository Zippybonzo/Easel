import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, enableSubItems } = await import("@/server/db/queries/properties");
const { loadProperties } = await import("@/server/db/queries/database");
const { createRow, updateRowValues } = await import("@/server/db/queries/row-writes");
const { loadRow } = await import("@/server/db/queries/rows");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
});

const newTasks = async () =>
  (
    await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title: "Tasks",
      actorId: "alice",
    })
  ).databaseId;

describe("sub-items", () => {
  it("makes a paired Sub-item / Parent item relation to the database itself", async () => {
    const db = await newTasks();
    const made = await enableSubItems(db, "alice");
    const props = await loadProperties(db);
    const sub = props.find((p) => p.id === made.subItemPropertyId)!;
    const parent = props.find((p) => p.id === made.parentPropertyId)!;
    expect(sub).toMatchObject({ name: "Sub-item", type: "relation" });
    expect(parent).toMatchObject({ name: "Parent item", type: "relation" });
    expect(sub.config).toMatchObject({
      targetDatabaseId: db,
      twoWay: true,
      syncedPropertyId: parent.id,
      subItems: "children",
    });
    expect(parent.config).toMatchObject({
      targetDatabaseId: db,
      syncedPropertyId: sub.id,
      limit: "single",
      subItems: "parent",
    });
  });

  it("finds the pair again instead of making more", async () => {
    const db = await newTasks();
    const first = await enableSubItems(db, "alice");
    expect(await enableSubItems(db, "alice")).toEqual(first);
    expect((await loadProperties(db)).filter((p) => p.type === "relation")).toHaveLength(2);
  });

  it("lists a row under its parent once the parent is set", async () => {
    const db = await newTasks();
    const { subItemPropertyId, parentPropertyId } = await enableSubItems(db, "alice");
    const parent = await createRow({ databaseId: db, actorId: "alice", title: "Plan trip" });
    const child = await createRow({
      databaseId: db,
      actorId: "alice",
      title: "Book flights",
      values: { [parentPropertyId]: [parent.id] },
    });
    expect((await loadRow(parent.id, db))!.values[subItemPropertyId]).toEqual([child.id]);
    await updateRowValues(child.id, { [parentPropertyId]: [] }, "alice");
    expect((await loadRow(parent.id, db))!.values[subItemPropertyId]).toEqual([]);
  });
});
