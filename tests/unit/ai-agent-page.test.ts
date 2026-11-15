import { beforeEach, describe, expect, it, vi } from "vitest";
import { USERS, fakeUser, freshEnv, setupAi, signIn } from "./ai-agents-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const list = await import("@app/api/ai/agents/route");
const one = await import("@app/api/ai/agents/[agentId]/route");
const agentPageRoute = await import("@app/api/ai/agents/[agentId]/page/route");
const easelPageRoute = await import("@app/api/ai/agent-page/route");
const duplicateRoute = await import("@app/api/pages/[pageId]/duplicate/route");
const archiveRoute = await import("@app/api/pages/[pageId]/archive/route");
const restoreRoute = await import("@app/api/pages/[pageId]/restore/route");
const moveRoute = await import("@app/api/pages/[pageId]/move/route");
const templateRoute = await import("@app/api/pages/[pageId]/template/route");
const publishRoute = await import("@app/api/pages/[pageId]/publish/route");

const {
  EASEL_AGENT_KEY,
  agentPageFor,
  agentPageId,
  agentPageScaffold,
  agentPageTitle,
  easelOwner,
  ensureAgentPage,
  ownerOfAgent,
} = await import("@/server/ai/agents/page");
const { resolvePagePermission } = await import("@/server/permissions");
const { requireParentPermission } = await import("@/server/permissions/targets");
const { archivePage, duplicatePage, movePage, trashedPages } = await import(
  "@/server/db/queries/pages"
);
const { setPageTemplate, workspacePageTemplates } = await import("@/server/templates/queries");
const { sidebarTree } = await import("@/server/db/queries/sidebar");
const { visibleTrash } = await import("@/server/db/queries/trash");
const { requireWorkspaceContext } = await import("@/server/tenancy/context");
const { archiveAgent, getAgentFor } = await import("@/server/ai/agents/store");
const { resolveAi } = await import("@/server/ai/config");
const { indexPage, searchPages } = await import("@/server/search");
const { runDailyCron } = await import("@/server/cron");
const { localClear } = await import("@/server/cache/local");

let env: TestEnv;

const input = (over: Record<string, unknown> = {}) => ({
  name: "Weekly digest",
  description: "Summarises the week",
  instructions: "Summarise.",
  config: {
    toolsets: ["search", "read"],
    access: { scope: "creator", pageIds: [], teamspaceIds: [] },
    subAgentIds: [],
    connectionIds: [],
    skillIds: [],
    maxSteps: 10,
    starters: [],
  },
  triggers: [],
  ...over,
});

async function makeAgent(as: string, over: Record<string, unknown> = {}) {
  signIn(as);
  const res = await call(list.POST, { body: input(over) });
  expect(res.status).toBe(201);
  return res.body.agent.id as string;
}

const level = async (userId: string, pageId: string) =>
  resolvePagePermission(fakeUser(userId) as never, pageId, { skipCache: true });
const pageOf = async (agentId: string) => agentPageId(DEFAULT_WORKSPACE, agentId);

beforeEach(async () => {
  env = freshEnv();
  await setupAi(env);
});

describe("an agent's page is made with its agent", () => {
  it("is a real page that belongs to the agent, not to a person", async () => {
    const id = await makeAgent(USERS.kit);
    const [page] = await rows<any>(env, "SELECT * FROM pages WHERE id = ?", [await pageOf(id)]);
    expect(page).toMatchObject({
      kind: "page",
      parent_type: "agent",
      parent_id: id,
      teamspace_id: null,
      workspace_id: DEFAULT_WORKSPACE,
      created_by: null,
      last_edited_by: null,
      archived: 0,
      title: "Weekly digest · personality and memory",
    });
    // It is findable by search once indexed.
    expect(env.jobs.some((j) => (j.body as any).pageId === page.id)).toBe(true);
  });

  it("starts with Personality, Memory and Follow-ups, seeded from the description", async () => {
    const id = await makeAgent(USERS.kit);
    const [doc] = await rows<any>(
      env,
      "SELECT snapshot_json FROM page_documents WHERE page_id = ?",
      [await pageOf(id)],
    );
    const blocks = JSON.parse(doc.snapshot_json);
    const text = (b: any) => b.content.map((c: any) => c.text).join("");
    expect(blocks.map((b: any) => [b.type, text(b)])).toEqual([
      ["heading", "Personality"],
      ["paragraph", "Summarises the week"],
      ["paragraph", expect.stringMatching(/tone, voice and any quirks/)],
      ["heading", "Memory"],
      ["paragraph", expect.stringMatching(/Notes the agent chooses to keep/)],
      ["heading", "Follow-ups"],
      ["paragraph", expect.stringMatching(/Topics the agent means to come back to/)],
    ]);
    expect(blocks.every((b: any) => typeof b.id === "string" && b.id.length === 26)).toBe(true);
  });

  it("leaves the description out of the scaffold when there is none", () => {
    expect(agentPageScaffold("").map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "paragraph",
      "heading",
      "paragraph",
    ]);
  });

  it("follows the agent's name and keeps a title someone chose themselves", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    signIn(USERS.kit);
    await call(one.PATCH, { params: { agentId: id }, body: { name: "Monday digest" } });
    expect((await rows<any>(env, "SELECT title FROM pages WHERE id = ?", [pageId]))[0].title).toBe(
      agentPageTitle("Monday digest"),
    );
    await env.DB.prepare("UPDATE pages SET title = 'Our digest bot' WHERE id = ?")
      .bind(pageId)
      .run();
    await call(one.PATCH, { params: { agentId: id }, body: { name: "Friday digest" } });
    expect((await rows<any>(env, "SELECT title FROM pages WHERE id = ?", [pageId]))[0].title).toBe(
      "Our digest bot",
    );
  });

  it("is made lazily for an agent that predates pages, and only once", async () => {
    const { insertAgent } = await import("./ai-agents-support");
    const id = await insertAgent(env, { createdBy: USERS.kit });
    expect(await rows(env, "SELECT id FROM pages WHERE parent_type = 'agent'")).toHaveLength(0);
    const refs = await Promise.all(
      Array.from({ length: 6 }, () => agentPageFor(DEFAULT_WORKSPACE, id)),
    );
    expect(new Set(refs.map((r) => r?.pageId)).size).toBe(1);
    expect(await rows(env, "SELECT id FROM pages WHERE parent_type = 'agent'")).toHaveLength(1);
    expect(
      await rows(env, "SELECT * FROM page_shares WHERE page_id = ?", [refs[0]!.pageId]),
    ).toHaveLength(2);
    expect(
      await rows(env, "SELECT * FROM page_documents WHERE page_id = ?", [refs[0]!.pageId]),
    ).toHaveLength(1);
  });

  it("makes Easel Agent's page once per workspace, even when first used at the same moment", async () => {
    const refs = await Promise.all(
      Array.from({ length: 8 }, () => agentPageFor(DEFAULT_WORKSPACE, null)),
    );
    expect(new Set(refs.map((r) => r?.pageId)).size).toBe(1);
    const pages = await rows<any>(
      env,
      "SELECT id, parent_id, title FROM pages WHERE parent_type = 'agent'",
    );
    expect(pages).toEqual([
      {
        id: await agentPageId(DEFAULT_WORKSPACE, EASEL_AGENT_KEY),
        parent_id: "easel",
        title: "Easel Agent · personality and memory",
      },
    ]);
    expect(
      await rows(env, "SELECT * FROM page_shares WHERE page_id = ?", [pages[0].id]),
    ).toHaveLength(1);
    // Another workspace gets its own.
    const { seedWorkspace } = await import("./support/harness");
    await seedWorkspace(env, "ws-other");
    const other = await ensureAgentPage(easelOwner("ws-other"));
    expect(other).not.toBe(pages[0].id);
  });

  it("does not remake a page, or put back a share someone removed", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    await env.DB.prepare("DELETE FROM page_shares WHERE page_id = ? AND subject_type = 'everyone'")
      .bind(pageId)
      .run();
    const row = await getRow(id);
    await ensureAgentPage(ownerOfAgent(row));
    expect(
      await rows(env, "SELECT * FROM page_shares WHERE page_id = ? AND subject_type = 'everyone'", [
        pageId,
      ]),
    ).toHaveLength(0);
  });

  it("gives the same id to the same agent and a different one to another", async () => {
    expect(await agentPageId("w", "a")).toBe(await agentPageId("w", "a"));
    expect(await agentPageId("w", "a")).not.toBe(await agentPageId("w", "b"));
    expect(await agentPageId("w", "a")).not.toBe(await agentPageId("v", "a"));
    expect(await agentPageId("w", "a")).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});

async function getRow(agentId: string) {
  signIn(USERS.owner);
  const ctx = await requireWorkspaceContext();
  return getAgentFor(ctx, agentId);
}

describe("who can open an agent's page", () => {
  it("a workspace-visible agent: its creator edits in full, members read, admins and owners have full access by role, guests see nothing", async () => {
    const id = await makeAgent(USERS.kit, { visibility: "workspace" });
    const pageId = await pageOf(id);
    expect(await level(USERS.kit, pageId)).toBe("full");
    expect(await level(USERS.ada, pageId)).toBe("view");
    expect(await level(USERS.admin, pageId)).toBe("full");
    expect(await level(USERS.owner, pageId)).toBe("full");
    expect(await level(USERS.guest, pageId)).toBe("none");
  });

  it("a private agent: its creator has full access, other members none, admins and owners full by role, guests none", async () => {
    const id = await makeAgent(USERS.kit, { visibility: "private" });
    const pageId = await pageOf(id);
    expect(await level(USERS.kit, pageId)).toBe("full");
    expect(await level(USERS.ada, pageId)).toBe("none");
    // The page is not anyone's Private page, so by the ordinary rules admins and owners open it.
    expect(await level(USERS.admin, pageId)).toBe("full");
    expect(await level(USERS.owner, pageId)).toBe("full");
    expect(await level(USERS.guest, pageId)).toBe("none");
  });

  it("Easel Agent's page: everyone reads, admins and owners edit, guests see nothing", async () => {
    const ref = await agentPageFor(DEFAULT_WORKSPACE, null);
    const pageId = ref!.pageId;
    expect(await level(USERS.kit, pageId)).toBe("view");
    expect(await level(USERS.ada, pageId)).toBe("view");
    expect(await level(USERS.admin, pageId)).toBe("full");
    expect(await level(USERS.owner, pageId)).toBe("full");
    expect(await level(USERS.guest, pageId)).toBe("none");
  });

  it("the share dialog just works: a guest can be given the page by name, and capped at edit", async () => {
    const id = await makeAgent(USERS.kit, { visibility: "private" });
    const pageId = await pageOf(id);
    const { setShare } = await import("@/server/db/queries/shares");
    await setShare(pageId, "user", USERS.ada, "edit", USERS.kit, { notify: false });
    await setShare(pageId, "user", USERS.guest, "full", USERS.kit, { notify: false });
    expect(await level(USERS.ada, pageId)).toBe("edit");
    expect(await level(USERS.guest, pageId)).toBe("edit");
  });

  it("changing an agent between private and workspace changes who reads its page", async () => {
    const id = await makeAgent(USERS.kit, { visibility: "private" });
    const pageId = await pageOf(id);
    expect(await level(USERS.ada, pageId)).toBe("none");
    signIn(USERS.kit);
    expect(
      (await call(one.PATCH, { params: { agentId: id }, body: { visibility: "workspace" } }))
        .status,
    ).toBe(200);
    expect(await level(USERS.ada, pageId)).toBe("view");
    await call(one.PATCH, { params: { agentId: id }, body: { visibility: "private" } });
    expect(await level(USERS.ada, pageId)).toBe("none");
    expect(await level(USERS.kit, pageId)).toBe("full");
  });

  it("a private agent's page is a 404 through the agent routes for anyone but its creator", async () => {
    const id = await makeAgent(USERS.kit, { visibility: "private" });
    signIn(USERS.ada);
    expect((await call(agentPageRoute.GET, { params: { agentId: id } })).status).toBe(404);
    signIn(USERS.kit);
    const mine = await call(agentPageRoute.GET, { params: { agentId: id } });
    expect(mine.body.page).toMatchObject({ canOpen: true, canEdit: true, notes: 0 });
    expect(mine.body.page.personality).toBe("Summarises the week");
  });

  it("the routes tell a member their page is read-only, and an admin they can edit Easel Agent's", async () => {
    signIn(USERS.ada);
    const member = await call(easelPageRoute.GET);
    expect(member.body.page).toMatchObject({ canOpen: true, canEdit: false });
    signIn(USERS.admin);
    expect((await call(easelPageRoute.GET)).body.page.canEdit).toBe(true);
    const id = await makeAgent(USERS.kit);
    signIn(USERS.ada);
    expect((await call(agentPageRoute.GET, { params: { agentId: id } })).body.page).toMatchObject({
      canOpen: true,
      canEdit: false,
    });
  });
});

describe("an agent's page is not an ordinary page", () => {
  it("never appears in the sidebar: not in Shared, Favourites or Recents", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    await agentPageFor(DEFAULT_WORKSPACE, null);
    // Its creator has a user share on it, which would otherwise list it under Shared.
    for (const who of [USERS.kit, USERS.ada, USERS.admin]) {
      signIn(who);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO page_favorites (user_id, page_id, sort_index) VALUES (?, ?, 1)",
      )
        .bind(who, pageId)
        .run();
      await env.DB.prepare(
        "INSERT OR REPLACE INTO page_visits (user_id, page_id, visited_at) VALUES (?, ?, '2026-01-02T00:00:00.000Z')",
      )
        .bind(who, pageId)
        .run();
      const tree = await sidebarTree(await requireWorkspaceContext());
      const everything = [
        ...tree.favorites,
        ...tree.recents,
        ...tree.shared,
        ...tree.private,
        ...tree.teamspaces.flatMap((t) => t.pages),
      ];
      expect(everything.map((n) => n.id)).not.toContain(pageId);
    }
  });

  it("can't be moved", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    await seedTeamspace(env, "ts1");
    await expect(
      movePage(pageId, { parentType: "teamspace", parentId: "ts1" }, USERS.kit),
    ).rejects.toThrow(/can’t be moved/);
    await expect(
      movePage(pageId, { parentType: "workspace_private", parentId: null }, USERS.kit),
    ).rejects.toThrow(/can’t be moved/);
    // Nor is anything moved into one.
    await seedPage(env, "01LOOSEPAGE0000000000000A", { createdBy: USERS.kit });
    await expect(
      movePage("01LOOSEPAGE0000000000000A", { parentType: "agent", parentId: id }, USERS.kit),
    ).rejects.toThrow(/can’t be moved/);
    await expect(
      requireParentPermission(fakeUser(USERS.kit) as never, "agent", id),
    ).rejects.toThrow(/can’t be a destination/);
    await expect(
      requireParentPermission(fakeUser(USERS.kit) as never, "page", pageId),
    ).rejects.toThrow(/can’t hold other pages/);
    signIn(USERS.kit);
    const viaRoute = await call(moveRoute.POST, {
      params: { pageId },
      body: { parentType: "teamspace", parentId: "ts1" },
    });
    expect(viaRoute.status).toBe(400);
    const [page] = await rows<any>(env, "SELECT parent_type, parent_id FROM pages WHERE id = ?", [
      pageId,
    ]);
    expect(page).toEqual({ parent_type: "agent", parent_id: id });
  });

  it("can't be put in Trash or restored on its own", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    await expect(archivePage(pageId, USERS.kit, true)).rejects.toThrow(/follows its agent/);
    signIn(USERS.kit);
    expect((await call(archiveRoute.POST, { params: { pageId } })).status).toBe(400);
    expect((await call(restoreRoute.POST, { params: { pageId } })).status).toBe(400);
    expect(
      (await rows<any>(env, "SELECT archived FROM pages WHERE id = ?", [pageId]))[0].archived,
    ).toBe(0);
  });

  it("can't be duplicated, whether by the API or the query", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    await expect(duplicatePage(pageId, USERS.kit)).rejects.toThrow(/can’t be duplicated/);
    signIn(USERS.kit);
    const res = await call(duplicateRoute.POST, { params: { pageId } });
    expect(res.status).toBe(400);
    expect(res.body.error?.message ?? res.body.message ?? "").toMatch(/can’t be duplicated/);
    expect(await rows(env, "SELECT id FROM pages WHERE parent_type = 'agent'")).toHaveLength(1);
  });

  it("can't be published to the web, even by someone with full access", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    signIn(USERS.kit);
    const res = await call(publishRoute.POST, { params: { pageId }, body: {} });
    expect(res.status).toBe(400);
    expect(res.body.error?.message ?? "").toMatch(/can’t be published/);
    expect(
      await rows(env, "SELECT page_id FROM published_pages WHERE page_id = ?", [pageId]),
    ).toHaveLength(0);
  });

  it("can't become a workspace template or a database", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    await expect(setPageTemplate(pageId, true)).rejects.toThrow(/can’t be used as a template/);
    signIn(USERS.kit);
    expect(
      (await call(templateRoute.PUT, { params: { pageId }, body: { isTemplate: true } })).status,
    ).toBe(400);
    // Even a stray flag never lists it as one.
    await env.DB.prepare(
      "UPDATE pages SET properties_cache_json = '{\"__is_template\":true}' WHERE id = ?",
    )
      .bind(pageId)
      .run();
    expect(await workspacePageTemplates(DEFAULT_WORKSPACE)).toEqual([]);
  });

  it("is archived with its agent, absent from Trash, and restored with it", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    signIn(USERS.kit);
    expect((await call(one.DELETE, { params: { agentId: id } })).status).toBe(200);
    const [gone] = await rows<any>(env, "SELECT archived, archived_at FROM pages WHERE id = ?", [
      pageId,
    ]);
    expect(gone.archived).toBe(1);
    expect(gone.archived_at).toBeTruthy();
    // Trash lists what a person put there, not an agent's page.
    const trash = await visibleTrash(fakeUser(USERS.kit) as never, DEFAULT_WORKSPACE, []);
    expect(trash.map((t) => t.id)).not.toContain(pageId);
    expect((await trashedPages(DEFAULT_WORKSPACE)).map((t) => t.id)).not.toContain(pageId);

    const ctx = await requireWorkspaceContext();
    const ai = await resolveAi(DEFAULT_WORKSPACE, ctx.role);
    await archiveAgent(ctx, id, false, ai);
    expect(
      (await rows<any>(env, "SELECT archived FROM pages WHERE id = ?", [pageId]))[0].archived,
    ).toBe(0);
  });

  it("is not purged by the daily clean-up of old Trash while its agent is archived", async () => {
    const id = await makeAgent(USERS.kit);
    const pageId = await pageOf(id);
    signIn(USERS.kit);
    await call(one.DELETE, { params: { agentId: id } });
    await env.DB.prepare("UPDATE pages SET archived_at = '2020-01-01T00:00:00.000Z' WHERE id = ?")
      .bind(pageId)
      .run();
    await runDailyCron().catch(() => {});
    expect(await rows(env, "SELECT id FROM pages WHERE id = ?", [pageId])).toHaveLength(1);
  });

  it("is searchable only by people who can open it, and not as someone's private page", async () => {
    const shared = await makeAgent(USERS.kit, { name: "Zebra helper", visibility: "workspace" });
    const secret = await makeAgent(USERS.kit, { name: "Okapi helper", visibility: "private" });
    await indexPage(await pageOf(shared));
    await indexPage(await pageOf(secret));
    const find = async (who: string, query: string, extra: object = {}) =>
      (
        await searchPages({
          query,
          user: fakeUser(who) as never,
          workspaceId: DEFAULT_WORKSPACE,
          ...extra,
        })
      ).hits.map((h) => h.pageId);
    expect(await find(USERS.ada, "zebra")).toEqual([await pageOf(shared)]);
    expect(await find(USERS.ada, "okapi")).toEqual([]);
    expect(await find(USERS.kit, "okapi")).toEqual([await pageOf(secret)]);
    expect(await find(USERS.guest, "zebra")).toEqual([]);
    // The hit's own title is the crumb: “<Agent> · personality and memory”.
    const hit = (
      await searchPages({
        query: "zebra",
        user: fakeUser(USERS.ada) as never,
        workspaceId: DEFAULT_WORKSPACE,
      })
    ).hits[0]!;
    expect(hit.title).toBe("Zebra helper · personality and memory");
    // The “Private” scope is people's private pages, not agents'.
    expect(await find(USERS.kit, "", { privateOnly: true })).not.toContain(await pageOf(shared));
    localClear();
  });

  it("does not count towards a workspace's page limit or its usage", async () => {
    const { liveUsage } = await import("@/server/admin/usage");
    await makeAgent(USERS.kit);
    await agentPageFor(DEFAULT_WORKSPACE, null);
    const before = (await liveUsage([DEFAULT_WORKSPACE])).get(DEFAULT_WORKSPACE)!.pages;
    expect(before).toBe(0);
  });
});
