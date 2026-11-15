import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantAi } from "./ai-agent-support";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { resolveAi } = await import("@/server/ai/config");
const { builtinTools } = await import("@/server/ai/agent/tools");
const { localClear } = await import("@/server/cache/local");
const { readPageTool, searchTool, listPagesTool } = await import("@/server/ai/agent/tools/read");
const { createPageTool, trashPageTool, suggestEditsTool, editPageTool } = await import(
  "@/server/ai/agent/tools/write"
);
const { paceOps } = await import("@/server/ai/agent/tools/live");
const { applyBlockOps } = await import("@/server/ai/agent/doc-ops");
const { blocksToYDoc, yDocToBlocks } = await import("@/server/durable-objects/yjs-blocks");

import type { AgentScope, ToolContext } from "@/server/ai/agent/types";
import type { WorkspaceRole } from "@/server/db/schema";

let env: TestEnv;

const PRIVATE_ADA = "01JB0000000000000000000001";
const OPEN_PAGE = "01JB0000000000000000000002";
const SECRET_PAGE = "01JB0000000000000000000003";
const CHILD = "01JB0000000000000000000004";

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
  role: WorkspaceRole = "member",
  options: { settings?: Record<string, unknown>; scope?: AgentScope | null } = {},
): Promise<ToolContext> {
  await grantAi(env, DEFAULT_WORKSPACE, options.settings ?? {});
  localClear();
  const ai = await resolveAi(DEFAULT_WORKSPACE, role);
  const emitted: unknown[] = [];
  return {
    ai,
    actor: { user: user(userId), role },
    workspaceId: DEFAULT_WORKSPACE,
    runId: `run-${Math.random()}`,
    agentId: null,
    pageId: null,
    scope: options.scope ?? null,
    depth: 0,
    signal: new AbortController().signal,
    emit: (e) => emitted.push(e),
    addUsage: () => {},
    cite: () => 1,
    // Handy for assertions.
    ...({ emitted } as object),
  } as ToolContext;
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ada", "member");
  await seedUser(env, "kit", "member");
  await seedUser(env, "boss", "admin");
  await seedUser(env, "visitor", "guest");
  await seedTeamspace(env, "ts-open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "ts-secret", { access: "open", defaultRole: "editor" });
  await seedPage(env, PRIVATE_ADA, {
    title: "Ada's diary",
    createdBy: "ada",
    snapshot: [{ id: "b1", type: "paragraph", props: {}, content: "secret plans", children: [] }],
  });
  await seedPage(env, OPEN_PAGE, {
    title: "Roadmap",
    teamspaceId: "ts-open",
    createdBy: "ada",
    snapshot: [
      { id: "b1", type: "paragraph", props: {}, content: "Ship the agent", children: [] },
      { id: "b2", type: "paragraph", props: {}, content: "Then rest", children: [] },
    ],
  });
  await seedPage(env, SECRET_PAGE, {
    title: "Payroll",
    teamspaceId: "ts-secret",
    createdBy: "ada",
  });
  await seedPage(env, CHILD, {
    title: "Child",
    parentType: "page",
    parentId: OPEN_PAGE,
    teamspaceId: "ts-open",
    createdBy: "ada",
  });
  signIn("kit");
});

afterEach(() => vi.unstubAllGlobals());

describe("agent tools act with the person's permissions", () => {
  it("lets the owner read their private page, and nobody else, admins included", async () => {
    const own = await readPageTool.run({ page_id: PRIVATE_ADA }, await ctx("ada"));
    expect(own.content).toContain("secret plans");
    await expect(readPageTool.run({ page_id: PRIVATE_ADA }, await ctx("kit"))).rejects.toThrow(
      /No page with that id/,
    );
    await expect(
      readPageTool.run({ page_id: PRIVATE_ADA }, await ctx("boss", "admin")),
    ).rejects.toThrow(/No page with that id/);
  });

  it("never touches an excluded teamspace", async () => {
    const settings = { permissions: { excludedTeamspaceIds: ["ts-secret"] } };
    await expect(
      readPageTool.run({ page_id: SECRET_PAGE }, await ctx("kit", "member", { settings })),
    ).rejects.toThrow(/No page with that id/);
    // Without the exclusion the same person can read it.
    const ok = await readPageTool.run({ page_id: SECRET_PAGE }, await ctx("kit"));
    expect(ok.content).toContain("Payroll");
  });

  it("keeps a scoped run inside its pages", async () => {
    const scope = { pageIds: [OPEN_PAGE], teamspaceIds: [] };
    const c = await ctx("kit", "member", { scope });
    expect((await readPageTool.run({ page_id: CHILD }, c)).content).toContain("Child");
    await expect(readPageTool.run({ page_id: SECRET_PAGE }, c)).rejects.toThrow(
      /No page with that id/,
    );
    // A scoped agent can't drop pages into someone's Private section.
    await expect(createPageTool.run({ title: "x" }, c)).rejects.toThrow(/only create pages inside/);
  });

  it("refuses guests outright", async () => {
    const c = await ctx("visitor", "guest");
    expect(builtinTools({ ai: c.ai, actor: c.actor, toolsets: ["search", "read"] }).tools).toEqual(
      [],
    );
    await expect(readPageTool.run({ page_id: OPEN_PAGE }, c)).rejects.toThrow(/Guests/);
  });

  it("filters search and listings to what the run may see", async () => {
    const settings = { permissions: { excludedTeamspaceIds: ["ts-secret"] } };
    const c = await ctx("kit", "member", { settings });
    const listed = await listPagesTool.run({ page_id: OPEN_PAGE }, c);
    expect(listed.content).toContain(CHILD);
    const found = await searchTool.run({ query: "payroll" }, c);
    expect(found.content).not.toContain(SECRET_PAGE);
  });

  it("forces suggestions instead of edits when review is on", async () => {
    const c = await ctx("kit", "member", { settings: { permissions: { reviewEdits: true } } });
    const names = builtinTools({ ai: c.ai, actor: c.actor, toolsets: ["write_pages"] }).tools.map(
      (t) => t.name,
    );
    expect(names).toContain("suggest_edits");
    expect(names).not.toContain("edit_page");
    expect(names).not.toContain("rename_page");
    expect(names).not.toContain("trash_page");

    const out = await suggestEditsTool.run(
      {
        page_id: OPEN_PAGE,
        edits: [{ kind: "replace", block_id: "b1", markdown: "Ship the agent **now**" }],
      },
      c,
    );
    expect(out.content).toMatch(/Proposed 1 edit/);
    const suggest = (c as unknown as { emitted: any[] }).emitted.find((e) => e.t === "suggest");
    expect(suggest.edits[0]).toMatchObject({ blockId: "b1", before: "Ship the agent" });
    // Nothing changed.
    const [doc] = await rows<any>(
      env,
      "SELECT snapshot_json FROM page_documents WHERE page_id = ?",
      [OPEN_PAGE],
    );
    expect(doc.snapshot_json).toContain('Ship the agent"');
  });

  it("only offers Trash when the workspace allows it, and needs full access", async () => {
    const off = await ctx("kit");
    expect(
      builtinTools({ ai: off.ai, actor: off.actor, toolsets: ["write_pages"] }).tools.map(
        (t) => t.name,
      ),
    ).not.toContain("trash_page");
    const on = await ctx("kit", "member", { settings: { permissions: { trash: true } } });
    expect(
      builtinTools({ ai: on.ai, actor: on.actor, toolsets: ["write_pages"] }).tools.map(
        (t) => t.name,
      ),
    ).toContain("trash_page");
    // Kit is an editor of the teamspace, not a full-access owner of the page.
    await expect(trashPageTool.run({ page_id: OPEN_PAGE }, on)).rejects.toThrow(
      /only view|can’t be changed/,
    );
  });

  it("turns off writes the workspace doesn't allow", async () => {
    const c = await ctx("kit", "member", {
      settings: { permissions: { createPages: false, editPages: false, editDatabases: false } },
    });
    const names = builtinTools({
      ai: c.ai,
      actor: c.actor,
      toolsets: ["write_pages", "write_databases"],
    }).tools.map((t) => t.name);
    // Nothing writes, but arithmetic is always on offer.
    expect(names).toEqual(["calculate"]);
  });

  it("won't edit a page the person can only view", async () => {
    await seedTeamspace(env, "ts-view", { access: "closed" });
    await seedPage(env, "01JB0000000000000000000009", { title: "Policy", teamspaceId: "ts-view" });
    await expect(
      editPageTool.run(
        { page_id: "01JB0000000000000000000009", edits: [{ op: "append", markdown: "hi" }] },
        await ctx("kit"),
      ),
    ).rejects.toThrow(/only view/);
  });
});

describe("live edits", () => {
  it("applies block edits to a live document by id", () => {
    const doc = blocksToYDoc([
      { id: "a", type: "paragraph", content: "one" },
      { id: "b", type: "paragraph", content: "two" },
      { id: "c", type: "paragraph", content: "three" },
    ]);
    const result = applyBlockOps(
      doc,
      [
        { op: "replace", blockId: "b", blocks: [{ id: "b2", type: "paragraph", content: "TWO" }] },
        {
          op: "insert_after",
          blockId: "c",
          blocks: [{ id: "d", type: "paragraph", content: "four" }],
        },
        { op: "delete", blockId: "a" },
        { op: "delete", blockId: "missing" },
      ],
      blocksToYDoc,
    );
    expect(result.applied).toBe(3);
    expect(result.missing).toEqual(["missing"]);
    expect(result.cursor).toBeTruthy();
    const ids = yDocToBlocks(doc).map((b) => b.id);
    expect(ids).toEqual(["b2", "c", "d"]);
  });

  it("paces a long write into a bounded number of requests that continue in order", () => {
    const blocks = Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, type: "paragraph" }));
    const steps = paceOps([{ op: "append", blocks }]);
    expect(steps.length).toBeLessThanOrEqual(12);
    expect(steps[0]![0]).toMatchObject({ op: "append" });
    expect(steps[1]![0]).toMatchObject({ op: "insert_after" });
    const total = steps.flat().reduce((n, op) => n + ("blocks" in op ? op.blocks.length : 0), 0);
    expect(total).toBe(40);
  });
});
