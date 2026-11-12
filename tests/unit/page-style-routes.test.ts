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

const pageRoute = await import("@app/api/pages/[pageId]/route");
const styleRoute = await import("@app/api/pages/[pageId]/style/route");
const modulesRoute = await import("@app/api/pages/[pageId]/modules/route");
const pagesRoute = await import("@app/api/pages/route");

let env: TestEnv;

const styleOf = async (id: string) => {
  const [row] = await rows<any>(env, "SELECT style_json FROM pages WHERE id = ?", [id]);
  return row?.style_json ? JSON.parse(row.style_json) : null;
};

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedUser(env, "bob", "member");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedPage(env, "root", { teamspaceId: "open", title: "Root", createdBy: "ann" });
  await seedPage(env, "child", { parentType: "page", parentId: "root", teamspaceId: "open" });
  await seedPage(env, "grandchild", { parentType: "page", parentId: "child", teamspaceId: "open" });
  await seedShare(env, "root", "user", "ann", "full");
  setRequestHeaders({ "x-easel-test-user": "ann" });
});

describe("saving a page layout", () => {
  it("stores only what differs from the defaults", async () => {
    const res = await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "root" },
      body: {
        style: {
          header: "banner",
          coverHeight: "hero",
          modules: [
            { id: "toc", on: true },
            { id: "content", on: true },
          ],
        },
      },
    });
    expect(res.status).toBe(200);
    const stored = await styleOf("root");
    expect(stored).toMatchObject({ header: "banner", coverHeight: "hero" });
    const ids = stored.modules.map((m: { id: string }) => m.id);
    expect(ids.indexOf("toc")).toBeLessThan(ids.indexOf("content"));
    expect(stored.modules.find((m: { id: string }) => m.id === "toc").on).toBe(true);
    expect(stored.theme).toBeUndefined();
  });

  it("rejects values the schema does not know", async () => {
    for (const style of [{ header: "magazine" }, { width: "full" }, { modules: [{ id: "x" }] }]) {
      const res = await call(pageRoute.PATCH, {
        method: "PATCH",
        params: { pageId: "root" },
        body: { style },
      });
      expect(res.status).toBe(400);
    }
  });

  it("clears the style when it is set back to the defaults", async () => {
    await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "root" },
      body: { style: { header: "minimal" } },
    });
    await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "root" },
      body: { style: {} },
    });
    expect(await styleOf("root")).toBeNull();
  });
});

describe("bulk style actions", () => {
  it("copies the look onto every sub-page the user can edit", async () => {
    await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "root" },
      body: { style: { theme: "soft", header: "centered", titleAlign: "center" }, fullWidth: true },
    });
    const res = await call(styleRoute.POST, {
      params: { pageId: "root" },
      body: { action: "apply-to-subpages" },
    });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(2);
    expect(await styleOf("grandchild")).toMatchObject({ theme: "soft", header: "centered" });
    const [row] = await rows<any>(env, "SELECT full_width FROM pages WHERE id = 'child'");
    expect(row.full_width).toBe(1);
  });

  it("does not let a viewer copy styles", async () => {
    setRequestHeaders({ "x-easel-test-user": "bob" });
    const res = await call(styleRoute.POST, {
      params: { pageId: "root" },
      body: { action: "apply-to-subpages" },
    });
    expect(res.status).toBe(403);
  });

  it("only lets admins set the default for new pages, and new pages pick it up", async () => {
    await seedShare(env, "root", "user", "bob", "full");
    setRequestHeaders({ "x-easel-test-user": "bob" });
    const denied = await call(styleRoute.POST, {
      params: { pageId: "root" },
      body: { action: "save-default" },
    });
    expect(denied.status).toBe(403);

    setRequestHeaders({ "x-easel-test-user": "ann" });
    await call(pageRoute.PATCH, {
      method: "PATCH",
      params: { pageId: "root" },
      body: { style: { header: "compact", iconPosition: "inline" }, smallText: true },
    });
    const saved = await call(styleRoute.POST, {
      params: { pageId: "root" },
      body: { action: "save-default" },
    });
    expect(saved.status).toBe(200);

    const created = await call(pagesRoute.POST, {
      body: { parentType: "page", parentId: "root", title: "Fresh" },
    });
    expect(created.status).toBeLessThan(300);
    const id = created.body.page?.id ?? created.body.id;
    expect(await styleOf(id)).toMatchObject({ header: "compact", iconPosition: "inline" });
    const [row] = await rows<any>(env, "SELECT small_text FROM pages WHERE id = ?", [id]);
    expect(row.small_text).toBe(1);

    await call(styleRoute.POST, { params: { pageId: "root" }, body: { action: "clear-default" } });
    const plain = await call(pagesRoute.POST, {
      body: { parentType: "page", parentId: "root", title: "Plain" },
    });
    expect(await styleOf(plain.body.page?.id ?? plain.body.id)).toBeNull();
  });
});

describe("module data", () => {
  it("lists sub-pages and who made the page", async () => {
    const res = await call(modulesRoute.GET, {
      params: { pageId: "root" },
      path: "/?byline=1&subpages=1",
    });
    expect(res.status).toBe(200);
    expect(res.body.subpages.map((p: any) => p.id)).toEqual(["child"]);
    expect(res.body.byline.createdBy).toMatchObject({ id: "ann" });
  });
});
