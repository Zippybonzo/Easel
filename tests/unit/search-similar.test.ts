import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { setEnvOverride } = await import("@/server/cf");
const search = await import("@/server/search");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
let env: TestEnv;
const user = (id: string) => ({ id }) as any;

const find = async (who: string, query: string, workspaceId = A, typos = true) =>
  (await search.searchPages({ query, user: user(who), workspaceId, typos })).hits.map((h) => [
    h.pageId,
    !!h.similar,
  ]);

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "a-open", { access: "open" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "shared", { teamspaceId: "a-open", title: "Weekly meeting notes" });
  await seedPage(env, "mine", { createdBy: "abe", title: "Meeting prep" });
  await seedPage(env, "secret", { createdBy: "ann", title: "Meeting with lawyers" });
  await seedPage(env, "other-ws", {
    teamspaceId: "b-open",
    title: "Meeting minutes",
    workspaceId: B,
  });
  for (const id of ["shared", "mine", "secret", "other-ws"]) await search.indexPage(id);
});

afterEach(() => setEnvOverride(null));

describe("typo-tolerant search", () => {
  it("finds titles despite a typo, marked as similar", async () => {
    // Equal edits keep the most recently edited first; both are brand new here, so any order.
    expect((await find("abe", "meetnig")).sort()).toEqual([
      ["mine", true],
      ["shared", true],
    ]);
  });

  it("only when asked for", async () => {
    expect(await find("abe", "meetnig", A, false)).toEqual([]);
  });

  it("never shows another person's private page or another workspace's", async () => {
    const ids = (await find("abe", "meetnig")).map(([id]) => id);
    expect(ids).not.toContain("secret");
    expect(ids).not.toContain("other-ws");
    expect((await find("ann", "meetnig")).map(([id]) => id)).not.toContain("mine");
  });

  it("puts what matched as typed first", async () => {
    expect(await find("abe", "meeting")).toEqual([
      expect.arrayContaining([false]),
      expect.arrayContaining([false]),
    ]);
  });
});

describe("index self-heal", () => {
  it("indexes pages the queue never reached", async () => {
    await seedPage(env, "late", { teamspaceId: "a-open", title: "Quarterly roadmap" });
    expect(await find("abe", "roadmap", A, false)).toEqual([]);
    expect(await search.indexMissingPages(A)).toBeGreaterThan(0);
    expect(await find("abe", "roadmap", A, false)).toEqual([["late", false]]);
    const missing = await rows<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM pages p WHERE p.workspace_id = ? AND p.archived = 0 AND NOT EXISTS (SELECT 1 FROM search_rowmap m WHERE m.page_id = p.id)",
      [A],
    );
    expect(missing[0]!.n).toBe(0);
  });
});
