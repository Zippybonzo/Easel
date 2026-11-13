import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow, deleteRows } = await import("@/server/db/queries/row-writes");
const { loadRow } = await import("@/server/db/queries/rows");
const { recomputeRows } = await import("@/server/db/queries/recompute");
const { archivePage } = await import("@/server/db/queries/pages");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
});

describe("rollups and trashed rows", () => {
  it("count and sum only rows that are still live, and a restore brings them back", async () => {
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
    const a = await make("A");
    const b = await make("B");
    const amount = await createProperty({
      databaseId: b,
      name: "Amt",
      type: "number",
      actorId: "alice",
    });
    const link = await createProperty({
      databaseId: a,
      name: "Link",
      type: "relation",
      config: { targetDatabaseId: b, twoWay: false, limit: "multiple" },
      actorId: "alice",
    });
    const sum = await createProperty({
      databaseId: a,
      name: "Total",
      type: "rollup",
      config: { relationPropertyId: link.id, targetPropertyId: amount.id, function: "sum" },
      actorId: "alice",
    });
    const count = await createProperty({
      databaseId: a,
      name: "N",
      type: "rollup",
      config: { relationPropertyId: link.id, function: "count_all" },
      actorId: "alice",
    });
    const b1 = await createRow({ databaseId: b, actorId: "alice", values: { [amount.id]: 10 } });
    const b2 = await createRow({ databaseId: b, actorId: "alice", values: { [amount.id]: 5 } });
    const row = await createRow({
      databaseId: a,
      actorId: "alice",
      values: { [link.id]: [b1.id, b2.id] },
    });

    await recomputeRows(a, [row.id]);
    let now = await loadRow(row.id, a);
    expect([now!.values[sum.id], now!.values[count.id]]).toEqual([15, 2]);

    await deleteRows([b2.id], "alice");
    await recomputeRows(a, [row.id]);
    now = await loadRow(row.id, a);
    expect([now!.values[sum.id], now!.values[count.id]]).toEqual([10, 1]);

    await archivePage(b2.id, "alice", false);
    await recomputeRows(a, [row.id]);
    now = await loadRow(row.id, a);
    expect([now!.values[sum.id], now!.values[count.id]]).toEqual([15, 2]);
  });
});

describe("CSV export of a view filtered to me", () => {
  it("keeps the rows assigned to the person exporting", async () => {
    const { exportDatabaseCsv } = await import("@/server/export");
    const { createView, updateView } = await import("@/server/db/queries/views");
    const databaseId = (
      await createDatabase({
        parentType: "workspace_private",
        workspaceId: "ws-default",
        parentId: null,
        title: "Mine",
        actorId: "alice",
      })
    ).databaseId;
    const who = await createProperty({ databaseId, name: "Who", type: "person", actorId: "alice" });
    await createRow({
      databaseId,
      actorId: "alice",
      title: "Mine",
      values: { [who.id]: ["alice"] },
    });
    await createRow({
      databaseId,
      actorId: "alice",
      title: "Theirs",
      values: { [who.id]: ["bob"] },
    });
    const view = await createView({ databaseId, layout: "table", actorId: "alice" });
    await updateView(
      view.id,
      {
        filter: {
          op: "and",
          conditions: [{ property: who.id, operator: "contains", value: "@me" }],
        },
      },
      "alice",
    );
    const { sessionUserById } = await import("@/server/files");
    const viewer = await sessionUserById("alice");
    const csv = await exportDatabaseCsv(databaseId, view.id, viewer);
    expect(csv.content).toContain("Mine");
    expect(csv.content).not.toContain("Theirs");
  });
});
