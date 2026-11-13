import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { bulkWriteRows } = await import("@/server/db/queries/row-bulk");
const { loadRow } = await import("@/server/db/queries/rows");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
});

describe("rows added in bulk (a paste, an import) start with their constant formulas", () => {
  it("computes `1 + 1` on a pasted row that only has a title", async () => {
    const { databaseId: db } = await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title: "Bulk constants",
      actorId: "alice",
    });
    const two = await createProperty({
      databaseId: db,
      name: "Two",
      type: "formula",
      config: { expression: "1 + 1" },
      actorId: "alice",
    });
    const { loadProperties } = await import("@/server/db/queries/database");
    const title = (await loadProperties(db)).find((p) => p.type === "title")!;
    const { created } = await bulkWriteRows({
      databaseId: db,
      cells: [],
      creates: [{ [title.id]: [{ type: "text", text: "Row", styles: {} }] }],
      actorId: "alice",
    });
    expect((await loadRow(created[0]!, db))!.values[two.id]).toBe(2);
  });
});
