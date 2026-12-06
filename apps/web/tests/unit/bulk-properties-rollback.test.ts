import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, rows, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase } = await import("@/server/db/queries/properties");
const { POST } = await import("@app/api/databases/[databaseId]/properties/route");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  signIn("alice");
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

const live = async (databaseId: string) =>
  rows<{ name: string }>(env, "SELECT name FROM properties WHERE database_id = ? ORDER BY name", [
    databaseId,
  ]);

describe("bulk property creation is all or none", () => {
  it("a later failure removes the earlier properties and a two-way relation's reverse", async () => {
    const a = await make("A");
    const b = await make("B");
    const before = { a: await live(a), b: await live(b) };
    const { status } = await call(POST, {
      params: { databaseId: a },
      body: {
        properties: [
          { name: "Text", type: "text" },
          { name: "Rel", type: "relation", config: { targetDatabaseId: b, twoWay: true } },
          { name: "Second title", type: "title" },
        ],
      },
    });
    expect(status).toBe(400);
    expect(await live(a)).toEqual(before.a);
    expect(await live(b)).toEqual(before.b);
  });

  it("an item the caller may not use creates nothing", async () => {
    const a = await make("A");
    const before = await live(a);
    const { status } = await call(POST, {
      params: { databaseId: a },
      body: {
        properties: [
          { name: "Text", type: "text" },
          { name: "Rel", type: "relation", config: { targetDatabaseId: "missing" } },
        ],
      },
    });
    expect(status).toBeGreaterThanOrEqual(400);
    expect(await live(a)).toEqual(before);
  });

  it("creates every property when all are valid", async () => {
    const a = await make("A");
    const { status, body } = await call(POST, {
      params: { databaseId: a },
      body: {
        properties: [
          { name: "One", type: "text" },
          { name: "One", type: "number" },
        ],
      },
    });
    expect(status).toBe(201);
    expect(body.properties.map((p: { name: string }) => p.name)).toEqual(["One", "One 2"]);
  });
});
