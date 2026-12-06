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

const documentRoute = await import("@app/api/pages/[pageId]/document/route");
const wikiRoute = await import("@app/api/pages/[pageId]/wiki/route");
const styleRoute = await import("@app/api/pages/[pageId]/style/route");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedPage(env, "root", { teamspaceId: "open", title: "Root", createdBy: "ann" });
  await seedPage(env, "kept", { parentType: "page", parentId: "root", teamspaceId: "open" });
  await seedPage(env, "free", { parentType: "page", parentId: "root", teamspaceId: "open" });
  await seedShare(env, "root", "user", "ann", "full");
  setRequestHeaders({ "x-easel-test-user": "ann" });
});

describe("a locked page over HTTP", () => {
  it("refuses a document PUT and reports canEdit false", async () => {
    await env.DB.prepare("UPDATE pages SET locked = 1 WHERE id = 'root'").run();
    const put = await call(documentRoute.PUT, {
      method: "PUT",
      params: { pageId: "root" },
      body: { blocks: [] },
    });
    expect(put.status).toBe(403);
    const get = await call(documentRoute.GET, { params: { pageId: "root" } });
    expect((get.body as { canEdit: boolean }).canEdit).toBe(false);
  });

  it("is skipped when its parent's look is applied to sub-pages", async () => {
    await env.DB.prepare("UPDATE pages SET locked = 1 WHERE id = 'kept'").run();
    await env.DB.prepare("UPDATE pages SET small_text = 1 WHERE id = 'root'").run();
    const res = await call(styleRoute.POST, {
      method: "POST",
      params: { pageId: "root" },
      body: { action: "apply-to-subpages" },
    });
    expect(res.status).toBe(200);
    const small = Object.fromEntries(
      (await rows<any>(env, "SELECT id, small_text FROM pages")).map((r) => [r.id, r.small_text]),
    );
    expect(small.free).toBe(1);
    expect(small.kept).toBe(0);
  });

  it("cannot be turned into a wiki", async () => {
    await env.DB.prepare("UPDATE pages SET locked = 1 WHERE id = 'root'").run();
    const res = await call(wikiRoute.POST, { method: "POST", params: { pageId: "root" } });
    expect(res.status).toBe(403);
  });
});
