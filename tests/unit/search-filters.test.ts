import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { setEnvOverride } = await import("@/server/cf");
const search = await import("@/server/search");
const { searchHome } = await import("@/server/search/home");

const A = DEFAULT_WORKSPACE;
let env: TestEnv;
const user = (id: string) => ({ id }) as any;

const ids = async (who: string, options: Partial<Parameters<typeof search.searchPages>[0]>) =>
  (await search.searchPages({ query: "", user: user(who), workspaceId: A, ...options })).hits
    .map((h) => h.pageId)
    .sort();

const setDates = (id: string, edited: string, editor: string | null, created = edited) =>
  env.DB.prepare(
    "UPDATE pages SET last_edited_at = ?, last_edited_by = ?, created_at = ? WHERE id = ?",
  )
    .bind(edited, editor, created, id)
    .run();

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedTeamspace(env, "eng", { access: "open" });
  await seedTeamspace(env, "board", { access: "private", members: { ann: "owner" } });
  await seedPage(env, "roadmap", { teamspaceId: "eng", createdBy: "ann", title: "Plan roadmap" });
  await seedPage(env, "child", {
    parentType: "page",
    parentId: "roadmap",
    teamspaceId: "eng",
    createdBy: "abe",
    title: "Plan details",
  });
  await seedPage(env, "grandchild", {
    parentType: "page",
    parentId: "child",
    teamspaceId: "eng",
    createdBy: "abe",
    title: "Plan appendix",
  });
  await seedPage(env, "tasks", {
    kind: "database",
    teamspaceId: "eng",
    createdBy: "ann",
    title: "Plan tasks",
  });
  await seedPage(env, "row1", {
    parentType: "database",
    parentId: "tasks",
    databaseId: "tasks",
    teamspaceId: "eng",
    createdBy: "abe",
    title: "Plan a row",
  });
  await seedPage(env, "secret", { teamspaceId: "board", createdBy: "ann", title: "Plan board" });
  await seedPage(env, "ann-private", { createdBy: "ann", title: "Plan private ann" });
  await seedPage(env, "abe-private", { createdBy: "abe", title: "Plan private abe" });
  await seedPage(env, "shared-in", { createdBy: "ann", title: "Plan shared with abe" });
  await seedShare(env, "shared-in", "user", "abe", "edit");
  await env.DB.prepare(
    "INSERT INTO page_favorites (user_id, page_id, sort_index) VALUES ('abe', 'child', 1), ('abe', 'secret', 2)",
  ).run();
  await setDates("roadmap", "2026-11-10T10:00:00.000Z", "abe", "2026-01-01T00:00:00.000Z");
  await setDates("child", "2026-11-01T10:00:00.000Z", null, "2026-10-01T00:00:00.000Z");
  await setDates("grandchild", "2026-09-01T10:00:00.000Z", "ann");
  for (const id of [
    "roadmap",
    "child",
    "grandchild",
    "tasks",
    "row1",
    "secret",
    "ann-private",
    "abe-private",
    "shared-in",
  ])
    await search.indexPage(id);
});

afterEach(() => setEnvOverride(null));

describe("search filters", () => {
  it("tells pages, rows, databases and bases apart", async () => {
    expect(await ids("abe", { query: "plan", kind: "row" })).toEqual(["row1"]);
    expect(await ids("abe", { query: "plan", kind: "database" })).toEqual(["tasks"]);
    expect(await ids("abe", { query: "plan", kind: "page" })).not.toContain("row1");
    // The older `kinds` list still counts rows as pages.
    expect(await ids("abe", { query: "plan", kinds: ["page"] })).toContain("row1");
  });

  it("looks inside a page, the page included, at any depth", async () => {
    expect(await ids("abe", { query: "plan", withinPageId: "roadmap" })).toEqual([
      "child",
      "grandchild",
      "roadmap",
    ]);
    expect(await ids("abe", { query: "", withinPageId: "child" })).toEqual(["child", "grandchild"]);
  });

  it("keeps Private to pages outside teamspaces, and still only the viewer's", async () => {
    expect(await ids("abe", { query: "plan", privateOnly: true })).toEqual([
      "abe-private",
      "shared-in",
    ]);
    expect(await ids("ann", { query: "plan", privateOnly: true })).toEqual([
      "ann-private",
      "shared-in",
    ]);
  });

  it("filters by creator and by last editor (the creator when nobody edited since)", async () => {
    expect(await ids("abe", { query: "plan", createdBy: "ann", kind: "page" })).toEqual([
      "roadmap",
      "shared-in",
    ]);
    expect(await ids("abe", { query: "plan", editedBy: "abe" })).toEqual(
      ["abe-private", "child", "roadmap", "row1"].sort(),
    );
  });

  it("filters by edit window, both ends", async () => {
    expect(
      await ids("abe", {
        query: "plan",
        after: "2026-10-15T00:00:00.000Z",
        before: "2026-11-05T00:00:00.000Z",
      }),
    ).toEqual(["child"]);
  });

  it("finds favourites and pages shared with you, never ones you can't open", async () => {
    expect(await ids("abe", { query: "plan", favorites: true })).toEqual(["child"]);
    expect(await ids("abe", { query: "", shared: true })).toEqual(["shared-in"]);
    // Ann created it, so it isn't "shared with" her.
    expect(await ids("ann", { query: "", shared: true })).toEqual([]);
  });

  it("lists filtered pages without words, most recently edited first", async () => {
    const res = await search.searchPages({
      query: "",
      user: user("abe"),
      workspaceId: A,
      teamspaceId: "eng",
      kind: "page",
    });
    expect(res.hits.map((h) => h.pageId)).toEqual(["roadmap", "child", "grandchild"]);
    expect(res.hits[0]).toMatchObject({ row: false, lastEditedBy: "abe", createdBy: "ann" });
  });

  it("gives an untitled page's first line, for it and as a breadcrumb", async () => {
    await env.DB.prepare(
      "UPDATE pages SET title = '', first_line = 'Notes from the offsite' WHERE id = 'roadmap'",
    ).run();
    const res = await search.searchPages({
      query: "",
      user: user("abe"),
      workspaceId: A,
      withinPageId: "roadmap",
      sort: "created",
    });
    const roadmap = res.hits.find((h) => h.pageId === "roadmap");
    expect(roadmap).toMatchObject({ title: "Untitled", firstLine: "Notes from the offsite" });
    expect(res.hits.find((h) => h.pageId === "child")?.path).toEqual([
      { id: "roadmap", title: "Untitled", firstLine: "Notes from the offsite" },
    ]);
    expect(res.hits.find((h) => h.pageId === "child")?.firstLine).toBeUndefined();
  });

  it("answers nothing for no words and no filters", async () => {
    expect(await ids("abe", { query: "" })).toEqual([]);
    expect(search.narrowsWithoutWords({ query: "", user: null, workspaceId: A })).toBe(false);
  });

  it("counts what the viewer can open by kind, ignoring the kind filter", async () => {
    const abe = await search.searchPages({
      query: "plan",
      user: user("abe"),
      workspaceId: A,
      kind: "row",
      counts: true,
    });
    expect(abe.counts).toEqual({
      all: 7,
      page: 5,
      row: 1,
      database: 1,
      base: 0,
      capped: false,
    });
    const ann = await search.searchPages({
      query: "plan",
      user: user("ann"),
      workspaceId: A,
      counts: true,
    });
    // Ann sees the private teamspace and her own private page, not Abe's.
    expect(ann.counts?.all).toBe(8);
  });
});

describe("quick find home", () => {
  it("lists recent visits newest first and favourites, only what the viewer can open", async () => {
    await env.DB.prepare(
      "INSERT INTO page_visits (user_id, page_id, visited_at) VALUES ('abe', 'roadmap', '2026-11-12T00:00:00Z'), ('abe', 'row1', '2026-11-13T00:00:00Z'), ('abe', 'secret', '2026-11-14T00:00:00Z'), ('abe', 'shared-in', '2026-11-11T00:00:00Z')",
    ).run();
    const home = await searchHome(user("abe"), A);
    expect(home.recent.map((r) => r.pageId)).toEqual(["row1", "roadmap", "shared-in"]);
    expect(home.recent[0]).toMatchObject({ row: true, kind: "page" });
    expect(home.recent[2]).toMatchObject({ shared: true });
    expect(home.favorites.map((r) => r.pageId)).toEqual(["child"]);
    expect(home.favorites[0]).toMatchObject({
      favorite: true,
      path: [{ id: "roadmap", title: "Plan roadmap" }],
    });
  });
});
