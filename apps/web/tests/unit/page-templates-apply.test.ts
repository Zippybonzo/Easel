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

const applyRoute = await import("@app/api/pages/[pageId]/apply-template/route");
const pageRoute = await import("@app/api/pages/[pageId]/route");

let env: TestEnv;
let replaced: { pageId: string; blocks: any[] }[];

const flatten = (blocks: any[], out: any[] = []): any[] => {
  for (const block of blocks) {
    out.push(block);
    flatten(block.children ?? [], out);
  }
  return out;
};

beforeEach(async () => {
  env = installTestEnv();
  replaced = [];
  (env as any).PAGE_DOC = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (_url: string, init?: RequestInit) => {
        if (init?.body) replaced.push(JSON.parse(String(init.body)));
        return Response.json({ ok: true });
      },
    }),
  };
  await seedUser(env, "ann", "owner");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedPage(env, "blank", { teamspaceId: "open", title: "", createdBy: "ann" });
  await seedShare(env, "blank", "user", "ann", "full");
  setRequestHeaders({ "x-easel-test-user": "ann" });
});

describe("applying a dashboard template", () => {
  it("creates the student hub's sub-pages, databases and row icons and goes full width", async () => {
    const res = await call(applyRoute.POST, {
      params: { pageId: "blank" },
      body: { templateId: "student-hub" },
    });
    expect(res.status).toBe(200);
    expect(res.body.databaseIds).toHaveLength(3);

    const page = (
      await rows<any>(env, "SELECT title, full_width, cover_json FROM pages WHERE id = 'blank'")
    )[0];
    expect(page.title).toBe("Fall semester hub");
    expect(page.full_width).toBe(1);
    expect(JSON.parse(page.cover_json)).toMatchObject({ type: "gradient" });

    const subPages = await rows<any>(
      env,
      "SELECT id, title, icon_json FROM pages WHERE parent_id = 'blank' AND kind = 'page' ORDER BY sort_index",
    );
    expect(subPages.map((p) => p.title)).toEqual([
      "Planners",
      "Study room",
      "Graduation path",
      "Notes",
      "Calendar",
    ]);
    expect(subPages.every((p) => JSON.parse(p.icon_json).type === "emoji")).toBe(true);

    const doc = replaced.find((r) => r.pageId === "blank")!;
    const links = flatten(doc.blocks).filter((b) => b.type === "childPage");
    const linked = new Set(links.map((b) => b.props.pageId));
    for (const sub of subPages) expect(linked.has(sub.id)).toBe(true);
    expect(res.body.databaseIds.filter((id: string) => linked.has(id))).toHaveLength(1);
    expect(links.every((b) => !String(b.props.pageId).startsWith("$"))).toBe(true);
    expect(replaced.some((r) => r.pageId === subPages[0].id)).toBe(true);

    const classes = (
      await rows<any>(
        env,
        "SELECT id FROM pages WHERE parent_id = 'blank' AND kind = 'database' AND title = 'Classes'",
      )
    )[0];
    const cards = await rows<any>(
      env,
      "SELECT icon_json, cover_json FROM pages WHERE parent_id = ? AND parent_type = 'database'",
      [classes.id],
    );
    expect(cards).toHaveLength(6);
    expect(cards.every((c) => JSON.parse(c.icon_json).type === "emoji")).toBe(true);
    expect(cards.every((c) => JSON.parse(c.cover_json).type === "gradient")).toBe(true);

    const views = await rows<any>(
      env,
      "SELECT v.layout, v.group_json FROM views v JOIN pages p ON p.id = v.database_id WHERE p.title = 'Weekly timetable'",
    );
    const board = views.find((v) => v.layout === "board");
    expect(JSON.parse(board.group_json).propertyId).toBeTruthy();
  });

  it("stores the team home's theme", async () => {
    const res = await call(applyRoute.POST, {
      params: { pageId: "blank" },
      body: { templateId: "team-home" },
    });
    expect(res.status).toBe(200);
    const page = (await rows<any>(env, "SELECT style_json FROM pages WHERE id = 'blank'"))[0];
    expect(JSON.parse(page.style_json)).toEqual({ theme: "soft", accent: "blue" });
  });
});

describe("saving a page theme", () => {
  const patch = (body: unknown) =>
    call(pageRoute.PATCH, { params: { pageId: "blank" }, method: "PATCH", body });

  it("keeps only the fields that differ from the defaults", async () => {
    const res = await patch({
      style: {
        theme: "outline",
        accent: "default",
        headingFont: "serif",
        spacing: "default",
        titleAlign: "left",
      },
    });
    expect(res.status).toBe(200);
    const page = (await rows<any>(env, "SELECT style_json FROM pages WHERE id = 'blank'"))[0];
    expect(JSON.parse(page.style_json)).toEqual({ theme: "outline", headingFont: "serif" });
  });

  it("clears the theme with null and rejects values it does not know", async () => {
    await patch({ style: { theme: "soft" } });
    expect((await patch({ style: null })).status).toBe(200);
    const page = (await rows<any>(env, "SELECT style_json FROM pages WHERE id = 'blank'"))[0];
    expect(page.style_json).toBeNull();
    expect((await patch({ style: { theme: "neon" } })).status).toBe(400);
    expect((await patch({ style: { pageBackground: "red" } })).status).toBe(400);
  });
});
