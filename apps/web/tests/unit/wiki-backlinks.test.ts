import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { listBacklinks } = await import("@/server/wiki/backlinks");
const backlinksRoute = await import("@app/api/pages/[pageId]/backlinks/route");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
let env: TestEnv;

const asUser = (userId: string, workspaceId: string = A) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const link = (from: string, to: string, type = "mention", block = "blk") =>
  env.DB.prepare(
    "INSERT INTO page_block_index (page_id, block_id, block_type, ref_page_id) VALUES (?, ?, ?, ?)",
  )
    .bind(from, block, type, to)
    .run();

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedUser(env, "vic", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedTeamspace(env, "secret", { access: "private", members: { abe: "editor" } });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "target", { teamspaceId: "open", title: "Target" });
});

describe("backlinks", () => {
  it("lists mentions and links once each, with the page's own details", async () => {
    await seedPage(env, "one", {
      teamspaceId: "open",
      title: "One",
      icon: { type: "emoji", emoji: "x" },
    });
    await seedPage(env, "two", { teamspaceId: "open", title: "Two" });
    await link("one", "target", "mention", "b1");
    await link("one", "target", "link_to_page", "b2");
    await link("two", "target", "link_to_page");
    const list = await listBacklinks({ id: "ann" } as never, "target", A);
    expect(list.map((l) => l.id)).toEqual(["one", "two"]);
    expect(list[0]!.title).toBe("One");
    expect(JSON.parse(list[0]!.icon_json!)).toEqual({ type: "emoji", emoji: "x" });
  });

  it("leaves out pages the viewer cannot see", async () => {
    await seedPage(env, "public-linker", { teamspaceId: "open", title: "Public" });
    await seedPage(env, "hidden-linker", { teamspaceId: "secret", title: "Hidden" });
    await link("public-linker", "target");
    await link("hidden-linker", "target");
    expect((await listBacklinks({ id: "vic" } as never, "target", A)).map((l) => l.id)).toEqual([
      "public-linker",
    ]);
    expect(
      (await listBacklinks({ id: "abe" } as never, "target", A)).map((l) => l.id).sort(),
    ).toEqual(["hidden-linker", "public-linker"]);
  });

  it("shows a page shared with just the viewer", async () => {
    await seedPage(env, "shared-linker", { teamspaceId: "secret", title: "Shared" });
    await link("shared-linker", "target");
    await seedShare(env, "shared-linker", "user", "vic", "view");
    expect((await listBacklinks({ id: "vic" } as never, "target", A)).map((l) => l.id)).toEqual([
      "shared-linker",
    ]);
  });

  it("ignores other workspaces, archived pages, templates and the page itself", async () => {
    await seedPage(env, "b-linker", { teamspaceId: "b-open", workspaceId: B, title: "Other" });
    await seedPage(env, "gone", { teamspaceId: "open", archived: true });
    await seedPage(env, "tpl", { teamspaceId: "open", template: true });
    await link("b-linker", "target");
    await link("gone", "target");
    await link("tpl", "target");
    await link("target", "target");
    expect(await listBacklinks({ id: "ann" } as never, "target", A)).toEqual([]);
    expect((await listBacklinks({ id: "bea" } as never, "target", B)).map((l) => l.id)).toEqual([]);
  });

  it("serves the list and mode from the route, and stores the mode per page", async () => {
    await seedPage(env, "one", { teamspaceId: "open", title: "One" });
    await link("one", "target");
    asUser("vic");
    const first = await call(backlinksRoute.GET, { params: { pageId: "target" } });
    expect(first.status).toBe(200);
    expect(first.body.mode).toBe("popover");
    expect(first.body.backlinks.map((l: any) => l.id)).toEqual(["one"]);

    expect(
      (await call(backlinksRoute.PATCH, { params: { pageId: "target" }, body: { mode: "off" } }))
        .status,
    ).toBe(403);

    asUser("ann");
    const set = await call(backlinksRoute.PATCH, {
      params: { pageId: "target" },
      body: { mode: "expanded" },
    });
    expect(set.status).toBe(200);
    asUser("vic");
    expect((await call(backlinksRoute.GET, { params: { pageId: "target" } })).body.mode).toBe(
      "expanded",
    );
    asUser("ann");
    expect(
      (await call(backlinksRoute.PATCH, { params: { pageId: "target" }, body: { mode: "bogus" } }))
        .status,
    ).toBe(400);
  });

  it("does not expose a page to someone outside its workspace", async () => {
    asUser("bea", B);
    const res = await call(backlinksRoute.GET, { params: { pageId: "target" } });
    expect(res.status).toBe(404);
  });
});
