import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));
vi.mock("@/server/db/queries/row-bulk", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  bulkWriteRows: vi.fn(async () => {
    throw new Error("write failed");
  }),
}));

const route = await import("@app/api/pages/[pageId]/convert-to-database/route");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedPage(env, "notes", { teamspaceId: "open", title: "Notes", createdBy: "ann" });
  await seedShare(env, "notes", "user", "ann", "full");
  setRequestHeaders({ "x-easel-test-user": "ann" });
});

describe("turning a table into a database that fails half way", () => {
  it("trashes the database it started instead of leaving it behind", async () => {
    const res = await call(route.POST, {
      params: { pageId: "notes" },
      body: { table: { title: "T", columns: [{ name: "A" }], rows: [["x"], ["y"]] } },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const made = await rows<any>(env, "SELECT archived FROM pages WHERE parent_id = 'notes'");
    expect(made.length).toBe(1);
    expect(made[0].archived).toBe(1);
  });
});
