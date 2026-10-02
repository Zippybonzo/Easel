import type { DatabaseDTO, ViewDTO } from "@/database/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedTeamspace,
  seedUser,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase } = await import("@/server/db/queries/properties");
const { childNodes, sidebarTree } = await import("@/server/db/queries/sidebar");
const { requireWorkspaceContext } = await import("@/server/tenancy/context");
const databaseRoute = await import("@app/api/databases/[databaseId]/route");
const databasesRoute = await import("@app/api/databases/route");
const viewsRoute = await import("@app/api/databases/[databaseId]/views/route");
const viewRoute = await import("@app/api/views/[viewId]/route");
const duplicateRoute = await import("@app/api/views/[viewId]/duplicate/route");

let env: TestEnv;

const asUser = (userId: string) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": DEFAULT_WORKSPACE });

const newDatabase = async (title: string, teamspace = "open") =>
  (
    await createDatabase({
      parentType: "teamspace",
      parentId: teamspace,
      title,
      actorId: "ann",
    })
  ).databaseId;

const load = async (databaseId: string, ownerBlockId?: string): Promise<DatabaseDTO> => {
  const res = await call(databaseRoute.GET, {
    params: { databaseId },
    path: `/api/databases/${databaseId}${ownerBlockId ? `?ownerBlockId=${ownerBlockId}` : ""}`,
  });
  expect(res.status).toBe(200);
  return res.body;
};

const patchView = (viewId: string, body: unknown) =>
  call(viewRoute.PATCH, { method: "PATCH", params: { viewId }, body });

const addView = (databaseId: string, body: unknown) =>
  call(viewsRoute.POST, { params: { databaseId }, body });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedUser(env, "vic", "member");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "readers", { access: "open", defaultRole: "viewer" });
  asUser("ann");
});

describe("view icons", () => {
  it("persists an icon, clears it, and keeps it on duplicate", async () => {
    const tasks = await newDatabase("Tasks");
    const [view] = (await load(tasks)).views as [ViewDTO];
    expect((await patchView(view.id, { icon: "⭐" })).body.view.icon).toBe("⭐");
    expect((await load(tasks)).views[0]!.icon).toBe("⭐");

    const copy = await call(duplicateRoute.POST, { params: { viewId: view.id } });
    expect(copy.status).toBe(201);
    expect(copy.body.view).toMatchObject({ icon: "⭐", name: `${view.name} (copy)` });

    await patchView(view.id, { icon: "lucide:CircleArrowRight:blue" });
    expect((await load(tasks)).views[0]!.icon).toBe("lucide:CircleArrowRight:blue");
    await patchView(view.id, { icon: null });
    expect((await load(tasks)).views[0]!.icon).toBeNull();
  });

  it("rejects an icon that is not a short string", async () => {
    const tasks = await newDatabase("Tasks");
    const [view] = (await load(tasks)).views as [ViewDTO];
    expect((await patchView(view.id, { icon: "x".repeat(500) })).status).toBe(400);
  });
});

describe("views in the sidebar", () => {
  it("lists pinned views under their database, ahead of its pages", async () => {
    const tasks = await newDatabase("Tasks");
    const [view] = (await load(tasks)).views as [ViewDTO];
    const second = await addView(tasks, { layout: "board", name: "By status" });
    expect(await childNodes(tasks)).toEqual([]);

    await patchView(second.body.view.id, { options: { sidebar: true }, icon: "⭐" });
    await patchView(view.id, { options: { sidebar: true } });
    const nodes = await childNodes(tasks);
    expect(nodes.map((n) => [n.title, n.parentType, n.view?.layout, n.view?.icon])).toEqual([
      [view.name, "view", view.layout, null],
      ["By status", "view", "board", "⭐"],
    ]);

    const tree = await sidebarTree(await requireWorkspaceContext());
    const node = tree.teamspaces.find((t) => t.id === "open")!.pages.find((p) => p.id === tasks)!;
    expect(node.hasChildren).toBe(true);

    await patchView(view.id, { options: { sidebar: false } });
    expect((await childNodes(tasks)).map((n) => n.id)).toEqual([second.body.view.id]);
  });

  it("does not carry the pin over to a duplicate", async () => {
    const tasks = await newDatabase("Tasks");
    const [view] = (await load(tasks)).views as [ViewDTO];
    await patchView(view.id, { options: { sidebar: true } });
    const copy = await call(duplicateRoute.POST, { params: { viewId: view.id } });
    expect(copy.body.view.options.sidebar).toBeUndefined();
    expect((await childNodes(tasks)).map((n) => n.id)).toEqual([view.id]);
  });
});

describe("views owned by a block", () => {
  it("shows a view of any database in the workspace next to the block's own views", async () => {
    const tasks = await newDatabase("Tasks");
    const people = await newDatabase("People");
    const doc = await seedPage(env, "doc", { teamspaceId: "open", title: "Plan" });
    const owner = { ownerBlockId: "blk-1", ownerPageId: doc };

    const first = await addView(tasks, { layout: "table", ...owner });
    expect(first.status).toBe(201);
    const other = await addView(tasks, { layout: "gallery", sourceId: people, ...owner });
    expect(other.status).toBe(201);
    expect(other.body.view).toMatchObject({ databaseId: people, containerId: tasks });

    const block = await load(tasks, "blk-1");
    expect(block.views.map((v) => v.databaseId)).toEqual([tasks, people]);
    expect(block.sources?.map((s) => [s.id, s.origin])).toEqual([
      [tasks, "self"],
      [people, "linked"],
    ]);
    const own = await load(tasks);
    expect(own.sources?.map((s) => s.id)).toEqual([tasks]);
    expect(own.views.some((v) => v.ownerBlockId)).toBe(false);

    const retarget = await patchView(first.body.view.id, { sourceId: people });
    expect(retarget.status).toBe(200);
    expect(retarget.body.view).toMatchObject({ databaseId: people, containerId: tasks });
  });

  it("only links unrelated databases from a block, never into the database itself", async () => {
    const tasks = await newDatabase("Tasks");
    const people = await newDatabase("People");
    expect((await addView(tasks, { layout: "table", sourceId: people })).status).toBe(404);
    const [view] = (await load(tasks)).views as [ViewDTO];
    expect((await patchView(view.id, { sourceId: people })).status).toBe(404);
  });

  it("lets someone who can only read the database build a linked view on their own page", async () => {
    const reference = await newDatabase("Reference", "readers");
    const doc = await seedPage(env, "doc", { teamspaceId: "open", title: "Notes" });
    asUser("vic");
    expect((await addView(reference, { layout: "table" })).status).toBe(403);
    const owner = { ownerBlockId: "blk-v", ownerPageId: doc };
    const created = await addView(reference, { layout: "board", ...owner });
    expect(created.status).toBe(201);
    const viewId = created.body.view.id as string;
    expect((await patchView(viewId, { name: "Mine", sorts: [] })).status).toBe(200);

    expect((await patchView(viewId, { isDefault: true })).status).toBe(200);
    asUser("ann");
    const own = await load(reference);
    expect(own.views.some((v) => v.isDefault)).toBe(true);

    const [hostView] = own.views as [ViewDTO];
    asUser("vic");
    expect((await patchView(hostView.id, { name: "Hijack" })).status).toBe(403);
    expect((await call(viewRoute.DELETE, { method: "DELETE", params: { viewId } })).status).toBe(
      200,
    );
  });

  it("refuses to add views to a block on a page the user cannot edit", async () => {
    const tasks = await newDatabase("Tasks");
    const a = await seedPage(env, "page-a", { teamspaceId: "readers" });
    const b = await seedPage(env, "page-b", { teamspaceId: "open" });
    expect(
      (await addView(tasks, { layout: "table", ownerBlockId: "blk", ownerPageId: a })).status,
    ).toBe(201);
    asUser("vic");
    expect(
      (await addView(tasks, { layout: "table", ownerBlockId: "blk", ownerPageId: b })).status,
    ).toBe(403);
    expect(
      (await addView(tasks, { layout: "table", ownerBlockId: "blk-b", ownerPageId: b })).status,
    ).toBe(201);
  });

  it("copies a view into a block under its own name", async () => {
    const tasks = await newDatabase("Tasks");
    const doc = await seedPage(env, "doc", { teamspaceId: "open" });
    const [view] = (await load(tasks)).views as [ViewDTO];
    await patchView(view.id, { name: "Open tasks", icon: "⭐", sorts: [] });
    const copy = await call(duplicateRoute.POST, {
      params: { viewId: view.id },
      body: { ownerBlockId: "blk-2", ownerPageId: doc },
    });
    expect(copy.status).toBe(201);
    expect(copy.body.view).toMatchObject({ name: "Open tasks", icon: "⭐", ownerBlockId: "blk-2" });
    expect((await load(tasks, "blk-2")).views.map((v) => v.id)).toEqual([copy.body.view.id]);
    expect((await load(tasks)).views.map((v) => v.id)).toEqual([view.id]);
  });
});

describe("database picker", () => {
  it("lists the databases the user can open with their breadcrumb trail", async () => {
    const parent = await seedPage(env, "projects", { teamspaceId: "open", title: "Projects" });
    const nested = (
      await createDatabase({
        parentType: "page",
        parentId: parent,
        title: "Roadmap",
        actorId: "ann",
      })
    ).databaseId;
    const top = await newDatabase("Tasks");
    await seedTeamspace(env, "secret", { access: "private", members: { ann: "owner" } });
    await newDatabase("Salaries", "secret");

    asUser("vic");
    const all = await call(databasesRoute.GET, { path: "/api/databases?picker=1" });
    expect(all.status).toBe(200);
    const byTitle = new Map<string, any>(all.body.databases.map((d: any) => [d.title, d]));
    expect([...byTitle.keys()].sort()).toEqual(["Roadmap", "Tasks"]);
    expect(byTitle.get("Roadmap")).toMatchObject({
      id: nested,
      path: [{ id: parent, title: "Projects" }],
      root: "open",
    });
    expect(byTitle.get("Tasks")).toMatchObject({ id: top, path: [] });

    const found = await call(databasesRoute.GET, { path: "/api/databases?picker=1&q=road" });
    expect(found.body.databases.map((d: any) => d.title)).toEqual(["Roadmap"]);
    const plain = await call(databasesRoute.GET, { path: "/api/databases" });
    expect(plain.body.databases.map((d: any) => d.title).sort()).toEqual(["Roadmap", "Tasks"]);
  });
});
