import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { POST: bulkUpdate } = await import("@app/api/databases/[databaseId]/bulk-update/route");
const { POST: deleteRows } = await import("@app/api/databases/[databaseId]/delete-rows/route");
const { POST: duplicateRows } = await import(
  "@app/api/databases/[databaseId]/duplicate-rows/route"
);
const { POST: createRowRoute } = await import("@app/api/databases/[databaseId]/rows/route");
const { POST: reorder } = await import("@app/api/rows/reorder/route");
const { POST: pressButton } = await import("@app/api/rows/[pageId]/button/route");

let env: TestEnv;
let teamDb: string;
let privateDb: string;
let teamRow: string;
let privateRow: string;

const titleOf = async (pageId: string) =>
  (await rows<{ title: string }>(env, "SELECT title FROM pages WHERE id = ?", [pageId]))[0]?.title;
const rowCount = async (databaseId: string) =>
  (
    await rows<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM pages WHERE database_id = ? AND archived = 0",
      [databaseId],
    )
  )[0]!.n;
const titleProp = async (databaseId: string) =>
  (
    await rows<{ id: string }>(
      env,
      "SELECT id FROM properties WHERE database_id = ? AND type = 'title'",
      [databaseId],
    )
  )[0]!.id;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
  teamDb = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Team tasks",
      actorId: "alice",
    })
  ).databaseId;
  privateDb = (
    await createDatabase({
      parentType: "workspace_private",
      workspaceId: "ws-default",
      parentId: null,
      title: "Alice private",
      actorId: "alice",
    })
  ).databaseId;
  teamRow = (await createRow({ databaseId: teamDb, actorId: "alice", title: "Team row" })).id;
  privateRow = (await createRow({ databaseId: privateDb, actorId: "alice", title: "Secret row" }))
    .id;
  signIn("bob");
});

describe("row membership", () => {
  it("bulk-update rejects rows from another database", async () => {
    const values = { [await titleProp(privateDb)]: [{ type: "text", text: "pwned", styles: {} }] };
    const { status } = await call(bulkUpdate, {
      params: { databaseId: teamDb },
      body: { pageIds: [privateRow], values },
    });
    expect(status).toBe(404);
    expect(await titleOf(privateRow)).toBe("Secret row");
  });

  it("bulk-update still edits the database's own rows", async () => {
    const values = { [await titleProp(teamDb)]: [{ type: "text", text: "Renamed", styles: {} }] };
    const { status, body } = await call(bulkUpdate, {
      params: { databaseId: teamDb },
      body: { pageIds: [teamRow], values },
    });
    expect(status).toBe(200);
    expect(body.updated).toBe(1);
    expect(await titleOf(teamRow)).toBe("Renamed");
  });

  it("delete-rows rejects rows from another database", async () => {
    const { status } = await call(deleteRows, {
      params: { databaseId: teamDb },
      body: { pageIds: [teamRow, privateRow] },
    });
    expect(status).toBe(404);
    expect(await rowCount(privateDb)).toBe(1);
    expect(await rowCount(teamDb)).toBe(1);
  });

  it("duplicate-rows rejects rows from another database", async () => {
    const { status } = await call(duplicateRows, {
      params: { databaseId: teamDb },
      body: { pageIds: [privateRow] },
    });
    expect(status).toBe(404);
    expect(await rowCount(teamDb)).toBe(1);
  });

  it("reorder rejects a row from another database", async () => {
    const before = await rows(env, "SELECT sort_index FROM pages WHERE id = ?", [privateRow]);
    const { status } = await call(reorder, {
      body: { databaseId: teamDb, pageId: privateRow, afterId: teamRow },
    });
    expect(status).toBe(404);
    expect(await rows(env, "SELECT sort_index FROM pages WHERE id = ?", [privateRow])).toEqual(
      before,
    );
  });

  it("creating a row from a template only accepts that database's templates", async () => {
    const { status } = await call(createRowRoute, {
      params: { databaseId: teamDb },
      body: { templateId: privateRow },
    });
    expect(status).toBe(404);
    expect(await rowCount(teamDb)).toBe(1);
    const titles = await rows(env, "SELECT title FROM pages WHERE database_id = ?", [teamDb]);
    expect(titles).not.toContainEqual({ title: "Secret row" });
  });
});

describe("button actions", () => {
  const button = (databaseId: string, actions: unknown[]) =>
    createProperty({
      databaseId,
      name: "Go",
      type: "button",
      config: { actions },
      actorId: "alice",
    });

  it("will not add a page to a database the presser cannot edit", async () => {
    const prop = await button(teamDb, [{ type: "add_page", databaseId: privateDb, values: {} }]);
    const { status } = await call(pressButton, {
      params: { pageId: teamRow },
      body: { propertyId: prop.id },
    });
    expect(status).toBe(404);
    expect(await rowCount(privateDb)).toBe(1);
  });

  it("will not edit rows in a database the presser cannot edit", async () => {
    const values = { [await titleProp(privateDb)]: [{ type: "text", text: "pwned", styles: {} }] };
    const prop = await button(teamDb, [
      { type: "edit_property", target: "other", databaseId: privateDb, values },
    ]);
    const { status } = await call(pressButton, {
      params: { pageId: teamRow },
      body: { propertyId: prop.id },
    });
    expect(status).toBe(404);
    expect(await titleOf(privateRow)).toBe("Secret row");
  });

  it("runs nothing when any action is not allowed", async () => {
    const prop = await button(teamDb, [
      { type: "add_page", databaseId: teamDb, values: {} },
      { type: "add_page", databaseId: privateDb, values: {} },
    ]);
    const { status } = await call(pressButton, {
      params: { pageId: teamRow },
      body: { propertyId: prop.id },
    });
    expect(status).toBe(404);
    expect(await rowCount(teamDb)).toBe(1);
  });

  it("only runs buttons that belong to the row's database", async () => {
    signIn("alice");
    const prop = await button(privateDb, [{ type: "add_page", databaseId: teamDb, values: {} }]);
    signIn("bob");
    const { status } = await call(pressButton, {
      params: { pageId: teamRow },
      body: { propertyId: prop.id },
    });
    expect(status).toBe(404);
    expect(await rowCount(teamDb)).toBe(1);
  });

  it("will not link rows to pages the presser cannot see or that sit outside the target", async () => {
    const other = (
      await createDatabase({
        parentType: "teamspace",
        parentId: "ts-open",
        title: "Other",
        actorId: "alice",
      })
    ).databaseId;
    const secretLink = await createProperty({
      databaseId: teamDb,
      name: "Secret link",
      type: "relation",
      config: { targetDatabaseId: privateDb },
      actorId: "alice",
    });
    const otherLink = await createProperty({
      databaseId: teamDb,
      name: "Other link",
      type: "relation",
      config: { targetDatabaseId: other },
      actorId: "alice",
    });
    for (const values of [{ [secretLink.id]: [privateRow] }, { [otherLink.id]: [privateRow] }])
      for (const action of [
        { type: "add_page", databaseId: teamDb, values },
        { type: "edit_property", target: "self", values },
        { type: "edit_property", target: "other", databaseId: teamDb, values },
      ]) {
        const prop = await button(teamDb, [action]);
        const { status } = await call(pressButton, {
          params: { pageId: teamRow },
          body: { propertyId: prop.id },
        });
        expect(status).toBe(404);
      }
    expect(await rows(env, "SELECT * FROM relations")).toEqual([]);
    expect(await rowCount(teamDb)).toBe(1);

    const target = await createRow({ databaseId: other, actorId: "alice" });
    const prop = await button(teamDb, [
      { type: "edit_property", target: "self", values: { [otherLink.id]: [target.id] } },
    ]);
    const { status } = await call(pressButton, {
      params: { pageId: teamRow },
      body: { propertyId: prop.id },
    });
    expect(status).toBe(200);
    expect(await rows(env, "SELECT from_page_id, to_page_id FROM relations")).toEqual([
      { from_page_id: teamRow, to_page_id: target.id },
    ]);
  });

  it("runs allowed actions", async () => {
    const prop = await button(teamDb, [{ type: "add_page", databaseId: teamDb, values: {} }]);
    const { status, body } = await call(pressButton, {
      params: { pageId: teamRow },
      body: { propertyId: prop.id },
    });
    expect(status).toBe(200);
    expect(body.results).toHaveLength(1);
    expect(await rowCount(teamDb)).toBe(2);
  });
});
