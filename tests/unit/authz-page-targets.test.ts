import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { POST: createPage } = await import("@app/api/pages/route");
const { POST: createDatabase } = await import("@app/api/databases/route");
const { POST: movePage } = await import("@app/api/pages/[pageId]/move/route");
const { POST: importNotion, GET: importStatus } = await import("@app/api/import/notion/route");
const { runImportStep } = await import("@/server/import");

let env: TestEnv;

const pageCount = async () =>
  (await rows<{ n: number }>(env, "SELECT COUNT(*) AS n FROM pages"))[0]!.n;
const parentOf = async (id: string) =>
  (
    await rows<{ parent_type: string; parent_id: string | null; teamspace_id: string | null }>(
      env,
      "SELECT parent_type, parent_id, teamspace_id FROM pages WHERE id = ?",
      [id],
    )
  )[0];

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open", { members: { bob: "owner" } });
  await seedTeamspace(env, "ts-private", { access: "private", members: { alice: "owner" } });
  await seedTeamspace(env, "ts-closed", { access: "closed" });
  await seedTeamspace(env, "ts-archived", { archived: true, members: { bob: "owner" } });
  await seedPage(env, "team-page", { teamspaceId: "ts-open" });
  await seedPage(env, "trashed", { teamspaceId: "ts-open", archived: true });
  await seedPage(env, "bob-page", { teamspaceId: "ts-open", createdBy: "bob" });
  await seedPage(env, "bob-child", {
    parentType: "page",
    parentId: "bob-page",
    teamspaceId: "ts-open",
  });
  signIn("bob");
});

describe("creating pages", () => {
  it.each([
    ["a private teamspace the caller is not in", "ts-private", 404],
    ["a teamspace that does not exist", "ts-missing", 404],
    ["a closed teamspace the caller can only view", "ts-closed", 403],
    ["an archived teamspace", "ts-archived", 404],
  ])("refuses %s", async (_label, parentId, status) => {
    const before = await pageCount();
    const res = await call(createPage, { body: { parentType: "teamspace", parentId } });
    expect(res.status).toBe(status);
    const db = await call(createDatabase, { body: { parentType: "teamspace", parentId } });
    expect(db.status).toBe(status);
    expect(await pageCount()).toBe(before);
  });

  it("requires a parent id for teamspace and page parents", async () => {
    expect(
      (await call(createPage, { body: { parentType: "teamspace", parentId: null } })).status,
    ).toBe(400);
    expect((await call(createPage, { body: { parentType: "page", parentId: null } })).status).toBe(
      400,
    );
  });

  it("refuses a parent page that is in the trash", async () => {
    const res = await call(createPage, { body: { parentType: "page", parentId: "trashed" } });
    expect(res.status).toBe(400);
  });

  it("refuses a database parent that is not a database", async () => {
    const res = await call(createPage, { body: { parentType: "database", parentId: "team-page" } });
    expect(res.status).toBe(400);
  });

  it("does not let guests create private pages they could never open", async () => {
    signIn("gus");
    const res = await call(createPage, {
      body: { parentType: "workspace_private", parentId: null },
    });
    expect(res.status).toBe(403);
  });

  it("creates pages where the caller can edit", async () => {
    const res = await call(createPage, { body: { parentType: "teamspace", parentId: "ts-open" } });
    expect(res.status).toBe(201);
    expect(await parentOf(res.body.id)).toEqual({
      parent_type: "teamspace",
      parent_id: "ts-open",
      teamspace_id: "ts-open",
    });
    const own = await call(createPage, {
      body: { parentType: "workspace_private", parentId: null },
    });
    expect(own.status).toBe(201);
  });
});

describe("moving pages", () => {
  const move = (pageId: string, body: Record<string, unknown>) =>
    call(movePage, { params: { pageId }, body });

  it("refuses a teamspace the caller cannot edit", async () => {
    expect(
      (await move("bob-page", { parentType: "teamspace", parentId: "ts-private" })).status,
    ).toBe(404);
    expect(
      (await move("bob-page", { parentType: "teamspace", parentId: "ts-closed" })).status,
    ).toBe(403);
    expect((await move("bob-page", { parentType: "teamspace", parentId: "nope" })).status).toBe(
      404,
    );
    expect(await parentOf("bob-page")).toMatchObject({ parent_id: "ts-open" });
  });

  it("refuses to move a page into its own descendant", async () => {
    const res = await move("bob-page", { parentType: "page", parentId: "bob-child" });
    expect(res.status).toBe(400);
  });

  it("refuses to move a page into the trash", async () => {
    const res = await move("bob-page", { parentType: "page", parentId: "trashed" });
    expect(res.status).toBe(400);
  });

  it("moves into a teamspace the caller can edit", async () => {
    await seedTeamspace(env, "ts-second", { members: { bob: "editor" } });
    const res = await move("bob-page", { parentType: "teamspace", parentId: "ts-second" });
    expect(res.status).toBe(200);
    expect(await parentOf("bob-page")).toEqual({
      parent_type: "teamspace",
      parent_id: "ts-second",
      teamspace_id: "ts-second",
    });
    expect(await parentOf("bob-child")).toMatchObject({ teamspace_id: "ts-second" });
  });
});

describe("imports", () => {
  const upload = (fields: Record<string, string>) => {
    const form = new FormData();
    form.append("file", new File(["# Hello"], "notes.md", { type: "text/markdown" }));
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return call(importNotion, { form, method: "POST" });
  };

  it("refuses a destination the caller cannot write to", async () => {
    expect((await upload({ parentType: "teamspace", parentId: "ts-private" })).status).toBe(404);
    expect((await upload({ parentType: "page", parentId: "trashed" })).status).toBe(400);
    expect((await upload({ parentType: "database", parentId: "team-page" })).status).toBe(400);
    expect(await rows(env, "SELECT id FROM import_jobs")).toEqual([]);
  });

  it("only shows an import job to the person who started it", async () => {
    const res = await upload({ parentType: "teamspace", parentId: "ts-open" });
    expect(res.status).toBe(202);
    const id = res.body.importJobId;
    expect(
      (await call(importStatus, { path: `/api/import/notion?id=${id}` })).body.job,
    ).toMatchObject({ id, userId: "bob" });
    signIn("alice");
    expect((await call(importStatus, { path: `/api/import/notion?id=${id}` })).body.job).toBeNull();
  });

  it("fails a queued import if the destination is no longer writable", async () => {
    const res = await upload({ parentType: "teamspace", parentId: "ts-open" });
    await env.DB.prepare("DELETE FROM teamspace_members WHERE user_id = 'bob'").run();
    await env.DB.prepare("UPDATE teamspaces SET access = 'private' WHERE id = 'ts-open'").run();
    const before = await pageCount();
    await runImportStep(res.body.importJobId, 0);
    expect(await pageCount()).toBe(before);
    expect(
      await rows(env, "SELECT status FROM import_jobs WHERE id = ?", [res.body.importJobId]),
    ).toEqual([{ status: "failed" }]);
  });
});
