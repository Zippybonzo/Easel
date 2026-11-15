import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { resolveAi } = await import("@/server/ai/config");
const { builtinTools } = await import("@/server/ai/agent/tools");
const { localClear } = await import("@/server/cache/local");
const { addCommentTool } = await import("@/server/ai/agent/tools/comments");
const { readCommentsTool, readPageTool, queryDatabaseTool } = await import(
  "@/server/ai/agent/tools/read"
);
const { addPropertiesTool, createDatabaseTool, editPageTool, movePageTool, suggestEditsTool } =
  await import("@/server/ai/agent/tools/write");
const { cleanBlockId } = await import("@/server/ai/agent/tools/content");

import type { ToolContext } from "@/server/ai/agent/types";
import type { WorkspaceRole } from "@/server/db/schema";

let env: TestEnv;

const SHARED = "01JB0000000000000000000011";
const VIEW_ONLY = "01JB0000000000000000000012";
const ADA_PRIVATE = "01JB0000000000000000000013";
const KIT_PAGE = "01JB0000000000000000000014";
const KIT_CHILD = "01JB0000000000000000000015";
const TARGET_PAGE = "01JB0000000000000000000016";
const SECRET = "01JB0000000000000000000017";
const WITH_SYNCED = "01JB0000000000000000000018";

const user = (id: string) => ({
  id,
  discordId: `d-${id}`,
  username: id,
  globalName: null,
  avatarUrl: null,
  email: null,
  color: "#000",
  banned: false,
});

async function ctx(
  userId: string,
  options: { settings?: Record<string, unknown>; role?: WorkspaceRole } = {},
): Promise<ToolContext & { emitted: any[] }> {
  await grantAi(env, DEFAULT_WORKSPACE, options.settings ?? {});
  localClear();
  const role = options.role ?? "member";
  const ai = await resolveAi(DEFAULT_WORKSPACE, role);
  const emitted: any[] = [];
  return {
    ai,
    actor: { user: user(userId), role },
    workspaceId: DEFAULT_WORKSPACE,
    runId: `run-${Math.random()}`,
    agentId: null,
    pageId: null,
    scope: null,
    depth: 0,
    signal: new AbortController().signal,
    emit: (e) => emitted.push(e),
    addUsage: () => {},
    cite: () => 1,
    emitted,
  };
}

const names = (c: ToolContext, toolsets: any[]) =>
  builtinTools({ ai: c.ai, actor: c.actor, toolsets }).tools.map((t) => t.name);

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ada", "member");
  await seedUser(env, "kit", "member");
  await seedUser(env, "boss", "admin");
  await seedTeamspace(env, "ts-open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "ts-view", { access: "closed" });
  await seedTeamspace(env, "ts-secret", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "ts-own", { access: "closed", members: { kit: "owner" } });
  const block = (id: string, content: string) => ({
    id,
    type: "paragraph",
    props: {},
    content,
    children: [],
  });
  await seedPage(env, SHARED, {
    title: "Launch notes",
    createdBy: "ada",
    snapshot: [block("b1", "First point"), block("b2", "Second point")],
  });
  await seedShare(env, SHARED, "user", "kit", "comment");
  await seedPage(env, VIEW_ONLY, { title: "Read only", createdBy: "ada" });
  await seedShare(env, VIEW_ONLY, "user", "kit", "view");
  await seedPage(env, ADA_PRIVATE, { title: "Ada’s diary", createdBy: "ada" });
  await seedPage(env, KIT_PAGE, {
    title: "Kit’s draft",
    createdBy: "kit",
    snapshot: [block("b1", "First point"), block("b2", "Second point")],
  });
  await seedPage(env, KIT_CHILD, {
    title: "Kit’s child",
    createdBy: "kit",
    parentType: "page",
    parentId: KIT_PAGE,
  });
  await seedPage(env, TARGET_PAGE, { title: "Archive", createdBy: "kit" });
  await seedPage(env, SECRET, {
    title: "Payroll",
    teamspaceId: "ts-secret",
    createdBy: "ada",
    snapshot: [
      {
        id: "s1",
        type: "paragraph",
        props: {},
        content: "header",
        children: [block("s1c", "TOPSECRET salary table")],
      },
    ],
  });
  await seedPage(env, WITH_SYNCED, {
    title: "Overview",
    teamspaceId: "ts-open",
    createdBy: "kit",
    snapshot: [
      block("o1", "Overview text"),
      {
        id: "sb",
        type: "syncedBlock",
        props: { sourcePageId: SECRET, sourceBlockId: "s1" },
        content: [],
        children: [],
      },
    ],
  });
  signIn("kit");
});

afterEach(() => vi.unstubAllGlobals());

describe("add_comment", () => {
  it("comments as the person and notifies someone mentioned who can open the page", async () => {
    await seedShare(env, SHARED, "user", "ada", "view");
    const c = await ctx("kit");
    const out = await addCommentTool.run({ page_id: SHARED, text: "Nice start, @ada." }, c);
    const result = JSON.parse(out.content);
    expect(result.mentioned).toEqual(["ada"]);

    const [stored] = await rows<any>(env, "SELECT * FROM comments WHERE page_id = ?", [SHARED]);
    expect(stored.author_id).toBe("kit");
    expect(stored.thread_id).toBe(stored.id);
    expect(JSON.parse(stored.body_json)).toEqual([
      { type: "text", text: "Nice start, ", styles: {} },
      { type: "mention", props: { kind: "user", id: "ada", label: "ada" } },
      { type: "text", text: ".", styles: {} },
    ]);
    expect(
      env.jobs.some(
        (j) => j.body.type === "notify" && j.body.userId === "ada" && j.body.kind === "mention",
      ),
    ).toBe(true);
  });

  it("says when a mentioned person can’t open the page, and doesn’t notify them", async () => {
    const c = await ctx("kit");
    const out = await addCommentTool.run({ page_id: SHARED, text: "cc @boss" }, c);
    expect(JSON.parse(out.content).not_notified).toMatch(/boss can’t open this page/);
    expect(env.jobs.some((j) => j.body.userId === "boss")).toBe(false);
  });

  it("needs comment access, and tells a viewer why", async () => {
    const c = await ctx("kit");
    await expect(addCommentTool.run({ page_id: VIEW_ONLY, text: "hi" }, c)).rejects.toThrow(
      /can’t be commented on/,
    );
    await expect(addCommentTool.run({ page_id: ADA_PRIVATE, text: "hi" }, c)).rejects.toThrow(
      /No page with that id/,
    );
    expect(await rows(env, "SELECT 1 FROM comments")).toHaveLength(0);
  });

  it("respects excluded teamspaces", async () => {
    const c = await ctx("kit", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    await expect(addCommentTool.run({ page_id: SECRET, text: "hi" }, c)).rejects.toThrow(
      /No page with that id/,
    );
  });

  it("anchors to a real block and replies in an existing thread", async () => {
    const c = await ctx("kit");
    await expect(
      addCommentTool.run({ page_id: SHARED, text: "x", block_id: "nope" }, c),
    ).rejects.toThrow(/isn’t on “Launch notes”/);
    // The tag read_page prints is accepted as it stands.
    await addCommentTool.run({ page_id: SHARED, text: "Tighten this.", block_id: "⟦b:b2⟧" }, c);
    const [root] = await rows<any>(env, "SELECT * FROM comments WHERE page_id = ?", [SHARED]);
    expect(root.block_id).toBe("b2");

    await expect(
      addCommentTool.run(
        { page_id: SHARED, text: "x", thread_id: "01JB0000000000000000000099" },
        c,
      ),
    ).rejects.toThrow(/No comment thread/);
    await addCommentTool.run({ page_id: SHARED, text: "Done?", thread_id: root.id }, c);
    const all = await rows<any>(env, "SELECT * FROM comments ORDER BY created_at, id");
    expect(all).toHaveLength(2);
    expect(all[1].thread_id).toBe(root.id);

    // Threads read back with their ids, and a reply is told apart from a thread.
    const read = await readCommentsTool.run({ page_id: SHARED }, c);
    // An agent's comments read back as the agent's, on the person's behalf.
    expect(read.content).toContain(`- [thread ${root.id}] Easel Agent (an agent, for kit)`);
    expect(read.content).toMatch(/\n {2}↳ Easel Agent \(an agent, for kit\) .*Done\?/);
  });

  it("stops a run that comments without end", async () => {
    const c = await ctx("kit");
    for (let i = 0; i < 12; i++)
      await addCommentTool.run({ page_id: SHARED, text: `Point ${i}` }, c);
    await expect(addCommentTool.run({ page_id: SHARED, text: "One more" }, c)).rejects.toThrow(
      /12 comments/,
    );
  });

  it("is offered when the agent may edit or may only suggest, never otherwise", async () => {
    expect(names(await ctx("kit"), ["write_pages"])).toContain("add_comment");
    const review = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    expect(names(review, ["write_pages"])).toContain("add_comment");
    const off = await ctx("kit", {
      settings: { permissions: { editPages: false, reviewEdits: false } },
    });
    expect(names(off, ["write_pages"])).not.toContain("add_comment");
    expect(names(await ctx("kit"), ["read", "search"])).not.toContain("add_comment");
  });

  it("leaves suggestions to agents that may edit: turning review on never adds them", async () => {
    const reviewOnly = await ctx("kit", {
      settings: { permissions: { editPages: false, reviewEdits: true } },
    });
    expect(names(reviewOnly, ["write_pages"])).not.toContain("suggest_edits");
    expect(names(reviewOnly, ["write_pages"])).toContain("add_comment");
    const review = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    expect(names(review, ["write_pages"])).toContain("suggest_edits");
    expect(names(review, ["write_pages"])).not.toContain("edit_page");
  });
});

describe("move_page", () => {
  const parentOf = async (id: string) =>
    (
      await rows<any>(env, "SELECT parent_type, parent_id, teamspace_id FROM pages WHERE id = ?", [
        id,
      ])
    )[0];

  it("moves a page, with its sub-pages, under a page, into a teamspace and back to Private", async () => {
    const c = await ctx("kit");
    await movePageTool.run({ page_id: KIT_PAGE, parent: { type: "page", id: TARGET_PAGE } }, c);
    expect(await parentOf(KIT_PAGE)).toMatchObject({ parent_type: "page", parent_id: TARGET_PAGE });

    const out = await movePageTool.run(
      { page_id: KIT_PAGE, parent: { type: "teamspace", id: "ts-own" } },
      c,
    );
    expect(out.content).toMatch(/Moved “Kit’s draft” to ts-own/);
    expect(await parentOf(KIT_PAGE)).toMatchObject({
      parent_type: "teamspace",
      teamspace_id: "ts-own",
    });
    // The child follows into the teamspace.
    expect((await parentOf(KIT_CHILD)).teamspace_id).toBe("ts-own");

    await movePageTool.run({ page_id: KIT_PAGE, parent: { type: "private" } }, c);
    expect(await parentOf(KIT_PAGE)).toMatchObject({
      parent_type: "workspace_private",
      teamspace_id: null,
    });
    expect(c.emitted.some((e) => e.t === "artifact" && e.id === KIT_PAGE)).toBe(true);
  });

  it("never defaults to Private, and says so when nothing changes", async () => {
    const c = await ctx("kit");
    await expect(movePageTool.run({ page_id: KIT_PAGE, parent: {} }, c)).rejects.toThrow(
      /Say where to move it/,
    );
    await expect(movePageTool.run({ page_id: KIT_PAGE }, c)).rejects.toThrow(
      /Say where to move it/,
    );
    const same = await movePageTool.run({ page_id: KIT_PAGE, parent: { type: "private" } }, c);
    expect(same.content).toMatch(/already in Private/);
  });

  it("needs full access to the page and edit access to the destination", async () => {
    const c = await ctx("kit");
    // Comment-only access to the page, and editor access (not full) to one in a teamspace: the
    // app lets only people with full access move a page.
    await expect(
      movePageTool.run({ page_id: SHARED, parent: { type: "page", id: TARGET_PAGE } }, c),
    ).rejects.toThrow(/can’t be changed/);
    await expect(
      movePageTool.run({ page_id: WITH_SYNCED, parent: { type: "page", id: TARGET_PAGE } }, c),
    ).rejects.toThrow(/can’t be changed/);
    // A teamspace kit can only read.
    await expect(
      movePageTool.run({ page_id: KIT_PAGE, parent: { type: "teamspace", id: "ts-view" } }, c),
    ).rejects.toThrow(/can’t add pages/);
    // A page kit can't edit, and one kit can't see at all.
    await expect(
      movePageTool.run({ page_id: KIT_PAGE, parent: { type: "page", id: VIEW_ONLY } }, c),
    ).rejects.toThrow(/only view/);
    await expect(
      movePageTool.run({ page_id: KIT_PAGE, parent: { type: "page", id: ADA_PRIVATE } }, c),
    ).rejects.toThrow(/No page with that id/);
    expect(await parentOf(KIT_PAGE)).toMatchObject({ parent_type: "workspace_private" });
  });

  it("keeps out of excluded teamspaces, in both directions", async () => {
    const settings = { permissions: { excludedTeamspaceIds: ["ts-secret"] } };
    const c = await ctx("kit", { settings });
    await expect(
      movePageTool.run({ page_id: KIT_PAGE, parent: { type: "teamspace", id: "ts-secret" } }, c),
    ).rejects.toThrow(/No teamspace with that id/);
    await expect(
      movePageTool.run({ page_id: SECRET, parent: { type: "private" } }, c),
    ).rejects.toThrow(/No page with that id/);
  });

  it("refuses a scoped agent a destination outside its pages", async () => {
    const c = await ctx("kit");
    c.scope = { pageIds: [KIT_PAGE], teamspaceIds: [] };
    await expect(
      movePageTool.run({ page_id: KIT_CHILD, parent: { type: "private" } }, c),
    ).rejects.toThrow(/only move pages inside/);
    await expect(
      movePageTool.run({ page_id: KIT_CHILD, parent: { type: "page", id: TARGET_PAGE } }, c),
    ).rejects.toThrow(/No page with that id/);
  });

  it("won’t put a page inside itself or its own sub-pages", async () => {
    const c = await ctx("kit");
    await expect(
      movePageTool.run({ page_id: KIT_PAGE, parent: { type: "page", id: KIT_CHILD } }, c),
    ).rejects.toThrow(/inside one of its own sub-pages/);
    await expect(
      movePageTool.run({ page_id: KIT_PAGE, parent: { type: "page", id: KIT_PAGE } }, c),
    ).rejects.toThrow(/inside itself/);
  });

  it("is offered only when edits are applied directly", async () => {
    expect(names(await ctx("kit"), ["write_pages"])).toContain("move_page");
    const review = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    expect(names(review, ["write_pages"])).not.toContain("move_page");
    const off = await ctx("kit", { settings: { permissions: { editPages: false } } });
    expect(names(off, ["write_pages"])).not.toContain("move_page");
  });
});

describe("add_properties", () => {
  async function database(c: ToolContext) {
    const made = await createDatabaseTool.run(
      {
        title: "Tasks",
        properties: [{ name: "Status", type: "select", options: ["Todo", "Done"] }],
      },
      c,
    );
    return JSON.parse(made.content).id as string;
  }
  const props = async (id: string) =>
    rows<any>(env, "SELECT name, type FROM properties WHERE database_id = ? ORDER BY sort_index", [
      id,
    ]);

  it("adds typed properties with options, skipping names the database already has", async () => {
    const c = await ctx("kit");
    const id = await database(c);
    const out = await addPropertiesTool.run(
      {
        database_id: id,
        properties: [
          { name: "Priority", type: "select", options: ["High", "Low"] },
          { name: "Due", type: "date" },
          { name: "status", type: "text" },
          { name: "Stage", type: "status", options: ["Not started", "Doing", "Done"] },
          { name: "Mood", type: "sparkle" },
        ],
      },
      c,
    );
    const result = JSON.parse(out.content);
    expect(result.added.map((p: any) => p.name)).toEqual(["Priority", "Due", "Stage", "Mood"]);
    expect(result.notes).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/“status” already exists/),
        expect.stringMatching(/“Mood”: unknown type/),
      ]),
    );
    expect((await props(id)).map((p) => `${p.name}:${p.type}`)).toEqual([
      "Name:title",
      "Status:select",
      "Priority:select",
      "Due:date",
      "Stage:status",
      "Mood:text",
    ]);
    const options = await rows<any>(
      env,
      "SELECT o.name, o.\"group\" AS grp FROM select_options o JOIN properties p ON p.id = o.property_id WHERE p.name = 'Stage' ORDER BY o.sort_index",
    );
    expect(options.map((o) => `${o.name}:${o.grp}`)).toEqual([
      "Not started:todo",
      "Doing:in_progress",
      "Done:complete",
    ]);
    expect(c.emitted.some((e) => e.t === "artifact" && e.id === id)).toBe(true);
  });

  it("reports a call that added nothing as a failure", async () => {
    const c = await ctx("kit");
    const id = await database(c);
    const out = await addPropertiesTool.run(
      { database_id: id, properties: [{ name: "Status", type: "text" }] },
      c,
    );
    expect(out.isError).toBe(true);
    await expect(addPropertiesTool.run({ database_id: id, properties: [] }, c)).rejects.toThrow(
      /at least one property/,
    );
  });

  it("needs edit access to a real database", async () => {
    const c = await ctx("kit");
    await expect(
      addPropertiesTool.run({ database_id: SHARED, properties: [{ name: "A", type: "text" }] }, c),
    ).rejects.toThrow(/only view|can’t be changed/);
    await expect(
      addPropertiesTool.run(
        { database_id: KIT_PAGE, properties: [{ name: "A", type: "text" }] },
        c,
      ),
    ).rejects.toThrow(/not a database/);
  });

  it("is offered with database editing, but not when edits need review", async () => {
    expect(names(await ctx("kit"), ["write_databases"])).toContain("add_properties");
    const review = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    expect(names(review, ["write_databases"])).not.toContain("add_properties");
    const off = await ctx("kit", { settings: { permissions: { editDatabases: false } } });
    expect(names(off, ["write_databases"])).not.toContain("add_properties");
  });

  it("rejects a sort that names no property instead of ignoring it", async () => {
    const c = await ctx("kit");
    const id = await database(c);
    await expect(
      queryDatabaseTool.run({ database_id: id, sort: { property: "Nope" } }, c),
    ).rejects.toThrow(/No property named “Nope” to sort by/);
    const ok = await queryDatabaseTool.run(
      { database_id: id, sort: { property: "status", direction: "desc" } },
      c,
    );
    expect(ok.isError).toBeUndefined();
  });
});

describe("page edits the model gets slightly wrong", () => {
  it("accepts block ids copied with their ⟦b:…⟧ tag", async () => {
    expect(cleanBlockId("⟦b:abc⟧")).toBe("abc");
    expect(cleanBlockId("⟦b:abc")).toBe("abc");
    expect(cleanBlockId(" abc ")).toBe("abc");
    expect(cleanBlockId("")).toBeNull();
    expect(cleanBlockId(7)).toBeNull();

    const c = await ctx("kit", { settings: { permissions: { reviewEdits: true } } });
    await suggestEditsTool.run(
      {
        page_id: KIT_PAGE,
        edits: [
          { kind: "insert_after", markdown: "Hello" },
          { kind: "replace", block_id: "x" },
        ],
      },
      c,
    );
    const suggest = c.emitted.find((e) => e.t === "suggest");
    expect(suggest.edits).toHaveLength(1);
  });

  it("says which suggested edits were skipped as incomplete", async () => {
    const c = await ctx("kit");
    const out = await suggestEditsTool.run(
      {
        page_id: KIT_PAGE,
        edits: [
          { kind: "replace", block_id: "⟦b:b1⟧", markdown: "Better first point" },
          { kind: "replace", block_id: "b2" },
          { kind: "delete" },
        ],
      },
      c,
    );
    expect(out.content).toMatch(/Proposed 1 edit/);
    expect(out.content).toMatch(/Skipped 2 incomplete edits/);
  });

  it("refuses an edit with nothing to write instead of reporting stale blocks", async () => {
    const c = await ctx("kit");
    await expect(
      editPageTool.run({ page_id: KIT_PAGE, edits: [{ op: "append", markdown: "  " }] }, c),
    ).rejects.toThrow(/append needs markdown/);
    await expect(
      editPageTool.run({ page_id: KIT_PAGE, edits: [{ op: "replace", block_id: "b1" }] }, c),
    ).rejects.toThrow(/use delete/);
  });
});

describe("synced blocks and excluded teamspaces", () => {
  it("fills a synced block from its source only when the run may read the source", async () => {
    const open = await ctx("kit");
    const full = await readPageTool.run({ page_id: WITH_SYNCED }, open);
    expect(full.content).toContain("TOPSECRET salary table");

    const closed = await ctx("kit", {
      settings: { permissions: { excludedTeamspaceIds: ["ts-secret"] } },
    });
    const cut = await readPageTool.run({ page_id: WITH_SYNCED }, closed);
    expect(cut.content).toContain("Overview text");
    expect(cut.content).not.toContain("TOPSECRET");
  });
});
