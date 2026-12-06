import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const { setEnvOverride } = await import("@/server/cf");
const search = await import("@/server/search");
const filesModule = await import("@/server/files");
const discord = await import("@/server/auth/discord");
const { handleJob, flushDigest } = await import("@/server/queue/handlers");
const { consumeBatch } = await import("@/server/queue/consumer");
const { jobWorkspaceId } = await import("@/server/queue/failures");
const { runDailyCron, runHourlyCron, retentionFromSettings } = await import("@/server/cron");
const { readZip, ZipWriter } = await import("@/server/export");
const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { admitPageSocket, handleWebSocket } = await import("@/server/ws");
const { presenceState } = await import("@/server/durable-objects/client");
const { CHECKS } = await import("../../scripts/verify-denormalised");
const { GET: searchRoute } = await import("@app/api/search/route");
const { GET: readFile } = await import("@app/api/files/[fileId]/route");
const { PUT: uploadFile } = await import("@app/api/files/[fileId]/upload/route");
const { POST: presign } = await import("@app/api/files/presign/route");
const { PATCH: patchTeamspace } = await import("@app/api/teamspaces/[teamspaceId]/route");
const { POST: exportWorkspace } = await import("@app/api/export/workspace.zip/route");
const { POST: importRoute, GET: importStatusRoute } = await import("@app/api/import/notion/route");
const { POST: importIntoDatabase } = await import("@app/api/databases/[databaseId]/import/route");
const { POST: markReadRoute } = await import("@app/api/notifications/read/route");
const { GET: listNotificationsRoute } = await import("@app/api/notifications/route");
const { GET: prefsRoute, POST: setPrefsRoute } = await import("@app/api/notifications/prefs/route");
const { GET: failuresRoute, POST: retryFailureRoute } = await import(
  "@app/api/jobs/failures/route"
);

const A = DEFAULT_WORKSPACE;
const B = "ws-b";

let env: TestEnv;

const asUserIn = (userId: string, workspaceId: string) =>
  setRequestHeaders({ "x-easel-test-user": userId, "x-easel-workspace": workspaceId });

const user = (id: string) => ({ id }) as any;

async function suspend(workspaceId: string) {
  await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?")
    .bind(workspaceId)
    .run();
  const { invalidateWorkspace } = await import("@/server/tenancy/workspaces");
  invalidateWorkspace();
}

async function indexed(
  id: string,
  options: Parameters<typeof seedPage>[2] & { text?: string; props?: Record<string, unknown> } = {},
) {
  await seedPage(env, id, options);
  if (options.text)
    await env.DB.prepare("UPDATE page_documents SET plain_text = ? WHERE page_id = ?")
      .bind(options.text, id)
      .run();
  if (options.props)
    await env.DB.prepare("UPDATE pages SET properties_cache_json = ? WHERE id = ?")
      .bind(JSON.stringify(options.props), id)
      .run();
  await search.indexPage(id);
}

const hitIds = async (
  who: string | null,
  workspaceId: string,
  query: string,
  extra: Partial<Parameters<typeof search.searchPages>[0]> = {},
) =>
  (
    await search.searchPages({
      query,
      user: who ? user(who) : null,
      workspaceId,
      ...extra,
    })
  ).hits.map((h) => h.pageId);

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "amy", "admin");
  await seedUser(env, "abe", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedUser(env, "bob", "member", { workspaceId: B });
  await seedTeamspace(env, "a-open", { access: "open" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
});

afterEach(() => {
  setEnvOverride(env);
  vi.restoreAllMocks();
});

describe("search", () => {
  beforeEach(async () => {
    await indexed("a-budget", {
      teamspaceId: "a-open",
      title: "Quarterly budget",
      createdBy: "ann",
    });
    await indexed("a-notes", { teamspaceId: "a-open", title: "Notes", text: "budget appendix" });
    await indexed("a-private", { title: "Budget secrets", createdBy: "ann" });
    await indexed("b-budget", {
      teamspaceId: "b-open",
      title: "Budget for bravo",
      workspaceId: B,
      createdBy: "bea",
    });
    await indexed("b-private", {
      title: "Private budget bravo",
      workspaceId: B,
      createdBy: "bea",
    });
  });

  it("never returns another workspace's pages, including to owners and admins", async () => {
    expect((await hitIds("ann", A, "budget")).sort()).toEqual(["a-budget", "a-notes", "a-private"]);
    // ann's private page is hers alone: an admin (or owner) doesn't see it unless it's shared.
    expect((await hitIds("amy", A, "budget")).sort()).toEqual(["a-budget", "a-notes"]);
    expect((await hitIds("abe", A, "budget")).sort()).toEqual(["a-budget", "a-notes"]);
    expect((await hitIds("bea", B, "budget")).sort()).toEqual(["b-budget", "b-private"]);
    expect((await hitIds("bob", B, "budget")).sort()).toEqual(["b-budget"]);
  });

  it("keeps a member of both workspaces inside the workspace they searched", async () => {
    await seedMembership(env, B, "abe", "member");
    expect((await hitIds("abe", A, "budget")).sort()).toEqual(["a-budget", "a-notes"]);
    expect((await hitIds("abe", B, "budget")).sort()).toEqual(["b-budget"]);
  });

  it("returns nothing to people who are not active members of the searched workspace", async () => {
    expect(await hitIds("ann", B, "budget")).toEqual([]);
    expect(await hitIds("bob", A, "budget")).toEqual([]);
    expect(await hitIds(null, A, "budget")).toEqual([]);
    await seedMembership(env, B, "bob", "member", "suspended");
    expect(await hitIds("bob", B, "budget")).toEqual([]);
    await seedMembership(env, B, "bob", "member", "removed");
    expect(await hitIds("bob", B, "budget")).toEqual([]);
  });

  it("returns nothing from a suspended workspace", async () => {
    await suspend(B);
    expect(await hitIds("bea", B, "budget")).toEqual([]);
  });

  it("cannot be steered onto the workspace column by search terms", async () => {
    for (const q of ["wws", "default", "w", "wws-default", "ws:wws", "ws : default"])
      expect(await hitIds("ann", A, q), q).toEqual([]);
    for (const q of ["wws", "b", "wws-b"])
      expect(await hitIds("bea", B, q), q).toEqual(q === "b" ? ["b-budget", "b-private"] : []);
  });

  it("narrows by workspace inside the full-text index itself", async () => {
    const matching = (workspaceId: string, terms: string, columns: "title" | "text" | "all") =>
      rows<{ page_id: string }>(
        env,
        `SELECT m.page_id FROM search_fts JOIN search_rowmap m ON m.rowid = search_fts.rowid
         WHERE search_fts MATCH ? ORDER BY m.page_id`,
        [search.buildMatch(workspaceId, search.escapeFts(terms), columns)],
      );
    expect((await matching(A, "budget", "all")).map((r) => r.page_id)).toEqual([
      "a-budget",
      "a-notes",
      "a-private",
    ]);
    expect((await matching(B, "budget", "all")).map((r) => r.page_id)).toEqual([
      "b-budget",
      "b-private",
    ]);
    expect(await matching(A, "bravo", "all")).toEqual([]);
    expect(await matching(A, "wws", "all")).toEqual([]);
    expect(await matching("someone-else", "budget", "all")).toEqual([]);
    expect((await matching(A, "budget", "title")).map((r) => r.page_id)).toEqual([
      "a-budget",
      "a-private",
    ]);
  });

  it("survives query syntax it was not written for", async () => {
    for (const q of [
      '"',
      '""',
      "*",
      "^",
      "NEAR(",
      "budget AND",
      "OR",
      "-budget",
      "(",
      ")",
      ":",
      "{",
      "a:b",
    ])
      await expect(
        search.searchPages({ query: q, user: user("ann"), workspaceId: A }),
      ).resolves.toBeDefined();
    expect(await hitIds("ann", A, 'budget"')).toContain("a-budget");
    expect(await hitIds("ann", A, "buDGet*")).toContain("a-budget");
  });

  it("snippets come from the body and titles outrank bodies", async () => {
    await indexed("a-fox", {
      teamspaceId: "a-open",
      title: "Alpha",
      text: "the quick brown fox jumps",
    });
    const res = await search.searchPages({ query: "fox", user: user("ann"), workspaceId: A });
    expect(res.hits[0]!.snippet).toContain("<mark>fox</mark>");

    await indexed("a-orchid-body", {
      teamspaceId: "a-open",
      title: "Plain",
      text: "orchid orchid",
    });
    await indexed("a-orchid-title", {
      teamspaceId: "a-open",
      title: "Orchid",
      text: "plain words",
    });
    const ranked = await hitIds("ann", A, "orchid");
    expect(ranked[0]).toBe("a-orchid-title");
  });

  it("filters by title only, kind and creator inside the workspace", async () => {
    expect(await hitIds("ann", A, "appendix", { titleOnly: true })).toEqual([]);
    expect(await hitIds("ann", A, "appendix")).toEqual(["a-notes"]);
    expect(await hitIds("ann", A, "budget", { createdBy: "ann" })).toContain("a-budget");
    expect(await hitIds("ann", A, "budget", { kinds: ["database"] })).toEqual([]);
  });

  it("pages through results without skipping or repeating visible hits", async () => {
    for (let i = 0; i < 12; i++)
      await indexed(`page-${String(i).padStart(2, "0")}`, {
        teamspaceId: i % 3 === 0 ? undefined : "a-open",
        createdBy: i % 3 === 0 ? "ann" : "abe",
        title: `Paging sample ${i}`,
      });
    const expected = Array.from({ length: 12 }, (_, i) => `page-${String(i).padStart(2, "0")}`)
      .filter((_, i) => i % 3 !== 0)
      .sort();
    const seen: string[] = [];
    let offset = 0;
    for (let guard = 0; guard < 20; guard++) {
      const res = await search.searchPages({
        query: "paging",
        user: user("abe"),
        workspaceId: A,
        limit: 2,
        offset,
      });
      seen.push(...res.hits.map((h) => h.pageId));
      if (res.nextOffset === null) break;
      offset = res.nextOffset;
    }
    expect([...seen].sort()).toEqual(expected);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("does not skip visible hits when everything fits on the first pages", async () => {
    for (let i = 0; i < 12; i++)
      await indexed(`open-${String(i).padStart(2, "0")}`, {
        teamspaceId: "a-open",
        title: `Sweep ${i}`,
      });
    const seen: string[] = [];
    let offset = 0;
    for (let guard = 0; guard < 20; guard++) {
      const res = await search.searchPages({
        query: "sweep",
        user: user("abe"),
        workspaceId: A,
        limit: 2,
        offset,
      });
      seen.push(...res.hits.map((h) => h.pageId));
      if (res.nextOffset === null) break;
      offset = res.nextOffset;
    }
    expect(seen).toHaveLength(12);
  });

  it("cuts breadcrumbs at the first ancestor the viewer cannot see", async () => {
    await indexed("a-root", { title: "Root area", createdBy: "ann" });
    await indexed("a-mid", {
      title: "Middle area",
      parentType: "page",
      parentId: "a-root",
      createdBy: "ann",
    });
    await indexed("a-leaf", {
      title: "Leaf zebra",
      parentType: "page",
      parentId: "a-mid",
      createdBy: "ann",
    });
    await seedShare(env, "a-leaf", "user", "abe", "view");
    const pathOf = async (who: string, id: string) =>
      (await search.searchPages({ query: "zebra", user: user(who), workspaceId: A })).hits.find(
        (h) => h.pageId === id,
      )?.path;
    expect((await pathOf("ann", "a-leaf"))?.map((p) => p.id)).toEqual(["a-root", "a-mid"]);
    expect(await pathOf("abe", "a-leaf")).toEqual([]);
    await seedShare(env, "a-mid", "user", "abe", "view");
    signIn(null);
    expect((await pathOf("abe", "a-leaf"))?.map((p) => p.id)).toEqual(["a-mid"]);
    await seedShare(env, "a-root", "user", "abe", "view");
    signIn(null);
    expect((await pathOf("abe", "a-leaf"))?.map((p) => p.id)).toEqual(["a-root", "a-mid"]);
  });

  it("does not let a guest probe property text, and only shows what was shared", async () => {
    await seedUser(env, "gil", "guest");
    await indexed("a-row", {
      teamspaceId: "a-open",
      title: "Row",
      props: { p1: "zebra crossing" },
      createdBy: "ann",
    });
    await seedShare(env, "a-row", "user", "gil", "view");
    expect(await hitIds("ann", A, "zebra")).toEqual(["a-row"]);
    expect(await hitIds("abe", A, "zebra")).toEqual(["a-row"]);
    expect(await hitIds("gil", A, "zebra")).toEqual([]);
    expect(await hitIds("gil", A, "row")).toEqual(["a-row"]);
    expect(await hitIds("gil", A, "budget")).toEqual([]);
  });

  it("answers the search route for the current workspace only", async () => {
    asUserIn("ann", A);
    const res = await call(searchRoute, { path: "/api/search?q=budget" });
    expect(res.status).toBe(200);
    expect(res.body.hits.map((h: any) => h.pageId).sort()).toEqual([
      "a-budget",
      "a-notes",
      "a-private",
    ]);
    asUserIn("ann", B);
    expect((await call(searchRoute, { path: "/api/search?q=budget" })).status).toBe(404);
    asUserIn("bea", B);
    const b = await call(searchRoute, { path: "/api/search?q=budget&limit=abc&offset=-3&types=x" });
    expect(b.body.hits.map((h: any) => h.pageId).sort()).toEqual(["b-budget", "b-private"]);
  });

  it("indexes into search_fts under the workspace token and never touches search_pages", async () => {
    const fts = await rows<{ ws: string }>(
      env,
      "SELECT f.ws FROM search_fts f JOIN search_rowmap m ON m.rowid = f.rowid WHERE m.page_id = ?",
      ["b-budget"],
    );
    expect(fts).toEqual([{ ws: `w${B}` }]);
    expect(
      await rows(env, "SELECT workspace_id FROM search_rowmap WHERE page_id = ?", ["b-budget"]),
    ).toEqual([{ workspace_id: B }]);
    expect(await rows(env, "SELECT rowid FROM search_pages")).toEqual([]);

    await env.DB.prepare("UPDATE pages SET title = 'Renamed thing' WHERE id = ?")
      .bind("a-budget")
      .run();
    const before = await rows(env, "SELECT rowid FROM search_rowmap WHERE page_id = 'a-budget'");
    await search.indexPage("a-budget");
    expect(await rows(env, "SELECT rowid FROM search_rowmap WHERE page_id = 'a-budget'")).toEqual(
      before,
    );
    expect(await hitIds("ann", A, "renamed")).toEqual(["a-budget"]);
    expect(await hitIds("ann", A, "quarterly")).toEqual([]);

    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = ?").bind("a-budget").run();
    await search.indexPage("a-budget");
    expect(await hitIds("ann", A, "renamed")).toEqual([]);
    expect(await rows(env, "SELECT rowid FROM search_rowmap WHERE page_id = 'a-budget'")).toEqual(
      [],
    );
    await search.removeFromIndex("a-notes");
    expect(
      await rows(env, "SELECT rowid FROM search_fts WHERE search_fts MATCH 'appendix'"),
    ).toEqual([]);
  });

  it("reindexes one workspace at a time", async () => {
    await env.DB.prepare("DELETE FROM search_fts").run();
    await env.DB.prepare("DELETE FROM search_rowmap").run();
    const done = await search.reindexWorkspace(B);
    expect(done.indexed).toBe(2);
    expect(await hitIds("bea", B, "budget")).toHaveLength(2);
    expect(await hitIds("ann", A, "budget")).toEqual([]);
  });

  it("uses one full-text query and batched permission lookups for a page of results", async () => {
    await indexed("a-child", {
      teamspaceId: "a-open",
      parentType: "page",
      parentId: "a-budget",
      title: "Budget child",
    });
    signIn(null);
    const spy = vi.spyOn(env.DB.sqlite, "prepare");
    const res = await search.searchPages({ query: "budget", user: user("abe"), workspaceId: A });
    const statements = spy.mock.calls.map((call) => String(call[0]));
    expect(res.hits.map((h) => h.pageId).sort()).toEqual(["a-budget", "a-child", "a-notes"]);
    expect(statements.filter((s) => s.includes("search_fts MATCH"))).toHaveLength(1);
    expect(statements.filter((s) => s.includes("FROM pages WHERE id IN"))).toHaveLength(1);
    expect(statements.filter((s) => s.includes("WITH RECURSIVE chain(start"))).toHaveLength(1);
    expect(statements.length).toBeLessThan(20);
  });
});

describe("file reads", () => {
  async function fileRow(
    id: string,
    uploadedBy: string,
    workspaceId: string,
    options: {
      kind?: "upload" | "export";
      mime?: string;
      name?: string;
      variants?: Record<string, string> | null;
      key?: string;
      status?: string;
      createdAt?: string;
    } = {},
  ) {
    const name = options.name ?? "file.png";
    const key = options.key ?? `ws/${workspaceId}/uploads/${id}/${name}`;
    await env.DB.prepare(
      "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, variants_json, workspace_id, kind, created_at, updated_at) VALUES (?, ?, ?, ?, 3, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(
        id,
        key,
        name,
        options.mime ?? "image/png",
        `sha-${id}`,
        uploadedBy,
        options.status ?? "ready",
        options.variants ? JSON.stringify(options.variants) : null,
        workspaceId,
        options.kind ?? "upload",
        options.createdAt ?? "2026-01-01",
        "2026-01-01",
      )
      .run();
    env.objects.set(key, new Uint8Array([1, 2, 3]));
    return key;
  }
  const ref = (fileId: string, pageId: string) =>
    env.DB.prepare(
      "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES (?, 'block', ?, ?, '2026')",
    )
      .bind(fileId, `${pageId}:b`, pageId)
      .run();
  const canRead = async (who: string | null, fileId: string) => {
    const file = (await filesModule.getFile(fileId))!;
    return (await filesModule.canReadFile(who ? user(who) : null, file)).allowed;
  };
  const read = (fileId: string) => call(readFile, { params: { fileId } });

  it("lets only the uploader read an unreferenced file, and only while a member", async () => {
    await fileRow("fa", "abe", A);
    await fileRow("fb", "bob", B);
    expect(await canRead("abe", "fa")).toBe(true);
    expect(await canRead("ann", "fa")).toBe(false);
    expect(await canRead("bob", "fa")).toBe(false);
    expect(await canRead("abe", "fb")).toBe(false);
    expect(await canRead("bea", "fb")).toBe(false);
    expect(await canRead("bob", "fb")).toBe(true);
    await seedMembership(env, B, "bob", "member", "removed");
    expect(await canRead("bob", "fb")).toBe(false);
    signIn("abe");
    expect((await read("fa")).status).toBe(200);
    expect((await read("fb")).status).toBe(404);
  });

  it("refuses a reader of a page in another workspace even when a reference points there", async () => {
    await fileRow("fa", "abe", A);
    await ref("fa", "b-team-page");
    await seedPage(env, "b-team-page", { teamspaceId: "b-open", workspaceId: B });
    expect(await canRead("bob", "fa")).toBe(false);
    expect(await canRead("bea", "fa")).toBe(false);
    signIn("bob");
    expect((await read("fa")).status).toBe(404);
  });

  it("serves a file to viewers of a page in its own workspace", async () => {
    await seedPage(env, "a-page", { teamspaceId: "a-open" });
    await fileRow("fa", "amy", A);
    await ref("fa", "a-page");
    expect(await canRead("abe", "fa")).toBe(true);
    expect(await canRead("ann", "fa")).toBe(true);
    expect(await canRead("bob", "fa")).toBe(false);
    expect(await canRead(null, "fa")).toBe(false);
  });

  it("serves files on published pages only when the reference and file share a workspace", async () => {
    await seedPage(env, "a-pub", { teamspaceId: "a-open" });
    await env.DB.prepare(
      "INSERT INTO published_pages (page_id, slug, published_at, workspace_id) VALUES ('a-pub', 'pub', '2026', ?)",
    )
      .bind(A)
      .run();
    await fileRow("fa", "amy", A);
    await fileRow("fb", "bea", B);
    await ref("fa", "a-pub");
    await ref("fb", "a-pub");
    expect(await canRead(null, "fa")).toBe(true);
    expect(await canRead(null, "fb")).toBe(false);
  });

  it("serves each workspace's icon to that workspace's members only", async () => {
    await fileRow("icon-a", "amy", A);
    await fileRow("icon-b", "bea", B);
    await env.DB.prepare("UPDATE workspace SET icon_file_id = 'icon-a' WHERE id = ?").bind(A).run();
    await env.DB.prepare("UPDATE workspace SET icon_file_id = 'icon-b' WHERE id = ?").bind(B).run();
    const { invalidateWorkspace } = await import("@/server/tenancy/workspaces");
    invalidateWorkspace();
    expect(await canRead("abe", "icon-a")).toBe(true);
    expect(await canRead("bob", "icon-b")).toBe(true);
    expect(await canRead("bob", "icon-a")).toBe(false);
    expect(await canRead("abe", "icon-b")).toBe(false);
    expect(await canRead("ann", "icon-b")).toBe(false);
    expect(await canRead(null, "icon-a")).toBe(false);
    await seedMembership(env, A, "abe", "member", "suspended");
    expect(await canRead("abe", "icon-a")).toBe(false);
  });

  it("serves a teamspace's icon to its workspace's members, when its setter could read it", async () => {
    await fileRow("ts-icon", "amy", A);
    await fileRow("ts-secret", "amy", A);
    await fileRow("ts-foreign", "bob", B);
    const setIcon = (icon: string) =>
      call(patchTeamspace, { method: "PATCH", params: { teamspaceId: "a-open" }, body: { icon } });
    expect(await canRead("abe", "ts-icon")).toBe(false);
    asUserIn("amy", A);
    expect((await setIcon("file:ts-icon")).status).toBe(200);
    expect(await canRead("abe", "ts-icon")).toBe(true);
    expect(await canRead("bob", "ts-icon")).toBe(false);
    expect(await canRead(null, "ts-icon")).toBe(false);
    asUserIn("ann", A);
    expect((await setIcon("file:ts-secret")).status).toBe(404);
    expect((await setIcon("file:ts-foreign")).status).toBe(404);
    expect(await canRead("abe", "ts-secret")).toBe(false);
  });

  it("keeps workspace exports to the person who requested them", async () => {
    await fileRow("export-b", "bea", B, { kind: "export", mime: "application/zip", name: "x.zip" });
    expect(await canRead("bea", "export-b")).toBe(true);
    expect(await canRead("bob", "export-b")).toBe(false);
    expect(await canRead("ann", "export-b")).toBe(false);
    await ref("export-b", "b-team-page");
    await seedPage(env, "b-team-page", { teamspaceId: "b-open", workspaceId: B });
    expect(await canRead("bob", "export-b")).toBe(false);
    await seedMembership(env, B, "bea", "owner", "removed");
    expect(await canRead("bea", "export-b")).toBe(false);
  });

  it.skipIf(process.env.EASEL_ENFORCE === "1")(
    "fails closed for a file with no workspace",
    async () => {
      await fileRow("fx", "abe", A);
      await env.DB.prepare("UPDATE files SET workspace_id = NULL WHERE id = 'fx'").run();
      expect(await canRead("abe", "fx")).toBe(false);
    },
  );

  it("serves only images, audio, video and pdf inline, and sandboxes everything", async () => {
    const cases: [string, string, boolean][] = [
      ["image/png", "a.png", true],
      ["image/webp", "a.webp", true],
      ["video/mp4", "a.mp4", true],
      ["audio/mpeg", "a.mp3", true],
      ["application/pdf", "a.pdf", true],
      ["image/svg+xml", "a.svg", false],
      ["image/svg+xml; charset=utf-8", "b.svg", false],
      ["IMAGE/SVG+XML", "c.svg", false],
      ["text/html", "a.html", false],
      ["text/html; charset=utf-8", "b.html", false],
      ["application/xhtml+xml", "a.xhtml", false],
      ["application/javascript", "a.js", false],
      ["application/octet-stream", "a.bin", false],
      ["text/plain", "a.txt", false],
    ];
    signIn("abe");
    for (const [i, [mime, name, inline]] of cases.entries()) {
      const id = `serve-${i}`;
      await fileRow(id, "abe", A, { mime, name });
      const { status, response } = await read(id);
      expect(status, mime).toBe(200);
      expect(response.headers.get("content-security-policy"), mime).toBe("sandbox");
      expect(response.headers.get("x-content-type-options"), mime).toBe("nosniff");
      const disposition = response.headers.get("content-disposition") ?? "";
      expect(disposition.startsWith(inline ? "inline" : "attachment"), mime).toBe(true);
      expect(response.headers.get("content-type"), mime).toBe(
        inline ? mime : "application/octet-stream",
      );
    }
  });

  it("does not put a hostile file name into the disposition header", async () => {
    await fileRow("evil", "abe", A, { name: "a\"; filename*=UTF-8''x.html\r\n.png" });
    signIn("abe");
    const { response } = await read("evil");
    expect(response.headers.get("content-disposition")).not.toContain("\n");
    expect((response.headers.get("content-disposition") ?? "").match(/"/g)).toHaveLength(2);
  });

  it("never serves a variant that lives under another workspace's prefix", async () => {
    await fileRow("fv", "abe", A, {
      variants: {
        thumb: "ws/ws-b/variants/secret.thumb.webp",
        medium: `ws/${A}/variants/fv.medium.webp`,
      },
    });
    env.objects.set("ws/ws-b/variants/secret.thumb.webp", new Uint8Array([9, 9, 9]));
    env.objects.set(`ws/${A}/variants/fv.medium.webp`, new Uint8Array([7, 7, 7]));
    signIn("abe");
    const thumb = await (await read("fv").then((r) => r.response)).arrayBuffer();
    expect([...new Uint8Array(thumb)]).toEqual([1, 2, 3]);
    const foreign = await call(readFile, {
      params: { fileId: "fv" },
      path: "/api/files/fv?v=thumb",
    });
    expect([...new Uint8Array(await foreign.response.arrayBuffer())]).toEqual([1, 2, 3]);
    const own = await call(readFile, { params: { fileId: "fv" }, path: "/api/files/fv?v=medium" });
    expect([...new Uint8Array(await own.response.arrayBuffer())]).toEqual([7, 7, 7]);
  });

  it("puts upload keys under the workspace prefix and checks the teamspace belongs to it", async () => {
    asUserIn("bob", B);
    const ok = await call(presign, {
      body: { name: "pic.png", mime: "image/png", size: 3, sha256: "c".repeat(64) },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.key.startsWith(`ws/${B}/uploads/`)).toBe(true);
    expect(
      await rows(env, "SELECT workspace_id, kind FROM files WHERE id = ?", [ok.body.fileId]),
    ).toEqual([{ workspace_id: B, kind: "upload" }]);
    const foreign = await call(presign, {
      body: {
        name: "pic.png",
        mime: "image/png",
        size: 3,
        sha256: "d".repeat(64),
        teamspaceId: "a-open",
      },
    });
    expect(foreign.status).toBe(404);
  });

  it("only takes a direct upload for a pending file of an active member", async () => {
    await fileRow("pending", "bob", B, { status: "pending" });
    await fileRow("done", "bob", B);
    const put = (id: string) =>
      call(uploadFile, { method: "PUT", params: { fileId: id }, path: `/api/files/${id}/upload` });
    signIn("bob");
    expect((await put("done")).status).toBe(404);
    signIn("abe");
    expect((await put("pending")).status).toBe(404);
    signIn("bob");
    expect((await put("pending")).status).toBe(200);
    await seedMembership(env, B, "bob", "member", "removed");
    expect((await put("pending")).status).toBe(404);
  });

  it("does not delete objects outside the file's own workspace", async () => {
    await fileRow("gc1", "abe", A, {
      status: "pending",
      createdAt: "2020-01-01",
      variants: {
        thumb: "ws/ws-b/uploads/other/file.png",
        medium: `ws/${A}/variants/gc1.medium.webp`,
      },
    });
    env.objects.set("ws/ws-b/uploads/other/file.png", new Uint8Array([5]));
    env.objects.set(`ws/${A}/variants/gc1.medium.webp`, new Uint8Array([6]));
    expect(await filesModule.unreferencedFiles(1000, B)).toEqual([]);
    expect(await filesModule.unreferencedFiles(1000, A)).toEqual(["gc1"]);
    await handleJob({ type: "gc_files" });
    expect(await rows(env, "SELECT id FROM files WHERE id = 'gc1'")).toEqual([]);
    expect(env.objects.has("ws/ws-b/uploads/other/file.png")).toBe(true);
    expect(env.objects.has(`ws/${A}/variants/gc1.medium.webp`)).toBe(false);
  });

  it("expires old exports of every workspace and keeps fresh ones", async () => {
    await fileRow("old-a", "ann", A, { kind: "export", createdAt: "2020-01-01", name: "a.zip" });
    await fileRow("old-b", "bea", B, { kind: "export", createdAt: "2020-01-01", name: "b.zip" });
    await fileRow("new-b", "bea", B, {
      kind: "export",
      createdAt: new Date().toISOString(),
      name: "c.zip",
    });
    await handleJob({ type: "gc_files" });
    expect(
      (await rows(env, "SELECT id FROM files WHERE kind = 'export'")).map((r: any) => r.id),
    ).toEqual(["new-b"]);
  });
});

describe("workspace export", () => {
  const SECRET_A = "alpha-only-text";
  const SECRET_B = "bravo-only-text";

  beforeEach(async () => {
    const doc = (text: string) => [
      {
        id: "blk",
        type: "paragraph",
        props: {},
        content: [{ type: "text", text, styles: {} }],
        children: [],
      },
    ];
    await seedPage(env, "a-doc", {
      teamspaceId: "a-open",
      title: "A doc",
      snapshot: doc(SECRET_A),
    });
    await seedPage(env, "a-child", {
      parentType: "page",
      parentId: "a-doc",
      teamspaceId: "a-open",
      title: "A child",
      snapshot: doc(SECRET_A),
    });
    await seedPage(env, "b-doc", {
      teamspaceId: "b-open",
      workspaceId: B,
      title: "B doc",
      snapshot: doc(SECRET_B),
    });
    await seedPage(env, "b-mine", {
      workspaceId: B,
      createdBy: "bob",
      title: "Bob private",
      snapshot: doc(SECRET_B),
    });
  });

  const unzipAll = (bytes: Uint8Array): string => {
    const parts: string[] = [];
    const walk = (zip: Uint8Array) => {
      for (const [name, data] of readZip(zip)) {
        parts.push(name);
        if (name.endsWith(".zip")) walk(data);
        else parts.push(new TextDecoder().decode(data));
      }
    };
    walk(bytes);
    return parts.join("\n");
  };

  const exportRow = (id: string) =>
    rows<{ workspace_id: string; kind: string; r2_key: string; uploaded_by: string }>(
      env,
      "SELECT workspace_id, kind, r2_key, uploaded_by FROM files WHERE id = ?",
      [id],
    );

  it("contains only its own workspace's content and is stored as that workspace's export", async () => {
    await handleJob({
      type: "export_build",
      exportId: "exp-a",
      userId: "amy",
      workspaceId: A,
      scope: "workspace",
    });
    const [file] = await exportRow("exp-a");
    expect(file).toMatchObject({ workspace_id: A, kind: "export", uploaded_by: "amy" });
    expect(file!.r2_key).toBe(`ws/${A}/exports/exp-a.zip`);
    const text = unzipAll(env.objects.get(file!.r2_key)!);
    expect(text).toContain(SECRET_A);
    expect(text).not.toContain(SECRET_B);
    expect(text).not.toContain("b-doc");

    await handleJob({
      type: "export_build",
      exportId: "exp-b",
      userId: "bea",
      workspaceId: B,
      scope: "workspace",
    });
    const [fileB] = await exportRow("exp-b");
    expect(fileB!.r2_key).toBe(`ws/${B}/exports/exp-b.zip`);
    const textB = unzipAll(env.objects.get(fileB!.r2_key)!);
    expect(textB).toContain(SECRET_B);
    expect(textB).not.toContain(SECRET_A);
    expect(
      await rows(
        env,
        "SELECT user_id, workspace_id, kind FROM notifications WHERE kind = 'export_ready'",
      ),
    ).toEqual([
      { user_id: "amy", workspace_id: A, kind: "export_ready" },
      { user_id: "bea", workspace_id: B, kind: "export_ready" },
    ]);
    signIn("amy");
    expect((await read("exp-a")).status).toBe(200);
    expect((await read("exp-b")).status).toBe(404);
    signIn("bea");
    expect((await read("exp-b")).status).toBe(200);
    signIn("bob");
    expect((await read("exp-b")).status).toBe(404);
  });

  const read = (fileId: string) => call(readFile, { params: { fileId } });

  it("leaves the other workspace out even for an admin who belongs to both", async () => {
    await seedUser(env, "cy", "admin");
    await seedMembership(env, B, "cy", "admin");
    await handleJob({
      type: "export_build",
      exportId: "exp-cy-a",
      userId: "cy",
      workspaceId: A,
      scope: "workspace",
    });
    await handleJob({
      type: "export_build",
      exportId: "exp-cy-b",
      userId: "cy",
      workspaceId: B,
      scope: "workspace",
    });
    const [a] = await exportRow("exp-cy-a");
    const [b] = await exportRow("exp-cy-b");
    const textA = unzipAll(env.objects.get(a!.r2_key)!);
    const textB = unzipAll(env.objects.get(b!.r2_key)!);
    expect(textA).toContain(SECRET_A);
    expect(textA).not.toContain(SECRET_B);
    expect(textB).toContain(SECRET_B);
    expect(textB).not.toContain(SECRET_A);
  });

  it("re-checks at build time that the requester is still an admin of that workspace", async () => {
    const build = (userId: string, workspaceId: string, exportId: string) =>
      handleJob({ type: "export_build", exportId, userId, workspaceId, scope: "workspace" });
    await seedMembership(env, A, "amy", "member");
    await build("amy", A, "exp-demoted");
    await build("abe", A, "exp-member");
    await build("ann", B, "exp-not-a-member");
    await build("bea", A, "exp-other-workspace-owner");
    await seedMembership(env, A, "ann", "owner", "suspended");
    await build("ann", A, "exp-paused");
    await suspend(B);
    await build("bea", B, "exp-suspended-workspace");
    expect(await rows(env, "SELECT id FROM files WHERE kind = 'export'")).toEqual([]);
    expect(await rows(env, "SELECT id FROM notifications")).toEqual([]);
    expect([...env.objects.keys()].filter((k) => k.includes("/exports/"))).toEqual([]);
  });

  it("builds a page export only from a page the requester can view in the job's workspace", async () => {
    await handleJob({
      type: "export_build",
      exportId: "exp-page-b",
      userId: "ann",
      workspaceId: A,
      scope: "page",
      targetId: "b-doc",
    });
    await handleJob({
      type: "export_build",
      exportId: "exp-page-a",
      userId: "abe",
      workspaceId: A,
      scope: "page",
      targetId: "a-doc",
    });
    expect(await rows(env, "SELECT id FROM files WHERE id = 'exp-page-b'")).toEqual([]);
    const [file] = await exportRow("exp-page-a");
    expect(file!.workspace_id).toBe(A);
    const text = unzipAll(env.objects.get(file!.r2_key)!);
    expect(text).toContain(SECRET_A);
    expect(text).toContain("A child");
  });

  it("leaves pages the requester cannot view out of a page export", async () => {
    await seedPage(env, "a-hidden-child", {
      parentType: "page",
      parentId: "a-doc",
      teamspaceId: null,
      createdBy: "ann",
      title: "Hidden child",
    });
    await handleJob({
      type: "export_build",
      exportId: "exp-visible",
      userId: "abe",
      workspaceId: A,
      scope: "page",
      targetId: "a-doc",
    });
    const [file] = await exportRow("exp-visible");
    const text = unzipAll(env.objects.get(file!.r2_key)!);
    expect(text).toContain("A child");
    expect(text).not.toContain("Hidden child");
  });

  it("queues exports through the route for admins of the current workspace, within the daily quota", async () => {
    asUserIn("abe", A);
    expect((await call(exportWorkspace, { method: "POST" })).status).toBe(403);
    asUserIn("amy", A);
    const queued = await call(exportWorkspace, { method: "POST" });
    expect(queued.status).toBe(202);
    const job = env.jobs.map((j) => j.body).find((b) => b.type === "export_build");
    expect(job).toMatchObject({ workspaceId: A, userId: "amy", scope: "workspace" });
    asUserIn("amy", B);
    expect((await call(exportWorkspace, { method: "POST" })).status).toBe(404);

    const today = new Date().toISOString();
    for (let i = 0; i < 5; i++)
      await env.DB.prepare(
        "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, kind, created_at, updated_at) VALUES (?, ?, 'x.zip', 'application/zip', 1, '', 'amy', 'ready', ?, 'export', ?, ?)",
      )
        .bind(`quota-${i}`, `ws/${A}/exports/quota-${i}.zip`, A, today, today)
        .run();
    asUserIn("amy", A);
    setEnvOverride(env);
    expect((await call(exportWorkspace, { method: "POST" })).status).toBe(429);
    asUserIn("bea", B);
    expect((await call(exportWorkspace, { method: "POST" })).status).toBe(202);
  });
});

describe("imports", () => {
  const markdown = (name = "Imported note.md", text = "# Imported heading\n\nBody text") =>
    new File([text], name, { type: "text/markdown" });

  const submit = (file: File, parentType: string, parentId: string | null) => {
    const form = new FormData();
    form.set("file", file);
    form.set("parentType", parentType);
    if (parentId) form.set("parentId", parentId);
    return call(importRoute, { form });
  };

  const run = async (jobId: string) => {
    await handleJob({ type: "import_step", importJobId: jobId, step: 0 });
    return (await rows<any>(env, "SELECT * FROM import_jobs WHERE id = ?", [jobId]))[0];
  };

  it("records the workspace on the job, stores the upload under it and lands pages there", async () => {
    asUserIn("bob", B);
    const res = await submit(markdown(), "workspace_private", null);
    expect(res.status).toBe(202);
    const id = res.body.importJobId;
    expect(
      await rows(env, "SELECT workspace_id, user_id FROM import_jobs WHERE id = ?", [id]),
    ).toEqual([{ workspace_id: B, user_id: "bob" }]);
    expect(env.objects.has(`ws/${B}/imports/${id}`)).toBe(true);
    expect(env.objects.has(`imports/${id}`)).toBe(false);

    const job = await run(id);
    expect(job.status).toBe("done");
    expect(env.objects.has(`ws/${B}/imports/${id}`)).toBe(false);
    expect(
      await rows(env, "SELECT workspace_id, parent_type, created_by FROM pages WHERE title = ?", [
        "Imported heading",
      ]),
    ).toEqual([{ workspace_id: B, parent_type: "workspace_private", created_by: "bob" }]);
  });

  it("imports into the workspace of the destination teamspace, not the header's", async () => {
    await seedMembership(env, B, "abe", "member");
    asUserIn("abe", A);
    const res = await submit(markdown("Into bravo.md", "# Into bravo\n\nx"), "teamspace", "b-open");
    expect(res.status).toBe(202);
    await run(res.body.importJobId);
    expect(await rows(env, "SELECT workspace_id FROM pages WHERE title = 'Into bravo'")).toEqual([
      { workspace_id: B },
    ]);
    expect(
      await rows(env, "SELECT workspace_id FROM import_jobs WHERE id = ?", [res.body.importJobId]),
    ).toEqual([{ workspace_id: B }]);
  });

  it("refuses a destination in a workspace the person does not belong to", async () => {
    asUserIn("ann", A);
    expect((await submit(markdown(), "teamspace", "b-open")).status).toBe(404);
    await seedPage(env, "b-parent", { teamspaceId: "b-open", workspaceId: B });
    expect((await submit(markdown(), "page", "b-parent")).status).toBe(404);
    expect(await rows(env, "SELECT id FROM import_jobs")).toEqual([]);
  });

  it("imports CSV files as databases whose rows all belong to the workspace", async () => {
    asUserIn("bob", B);
    const csv = new File(["Name,Score\nfirst,1\nsecond,2\n"], "scores.csv", { type: "text/csv" });
    const res = await submit(csv, "teamspace", "b-open");
    expect((await run(res.body.importJobId)).status).toBe("done");
    const pagesCreated = await rows<{ workspace_id: string; kind: string; teamspace_id: string }>(
      env,
      "SELECT workspace_id, kind, teamspace_id FROM pages WHERE created_by = 'bob'",
    );
    expect(pagesCreated.length).toBe(3);
    expect(new Set(pagesCreated.map((p) => p.workspace_id))).toEqual(new Set([B]));
    expect(pagesCreated.filter((p) => p.kind === "database")).toHaveLength(1);
  });

  it("imports a CSV into a private area with the current workspace", async () => {
    asUserIn("bob", B);
    const csv = new File(["Name\nx\n"], "solo.csv", { type: "text/csv" });
    const res = await submit(csv, "workspace_private", null);
    expect((await run(res.body.importJobId)).status).toBe("done");
    expect(
      await rows(env, "SELECT DISTINCT workspace_id FROM pages WHERE created_by = 'bob'"),
    ).toEqual([{ workspace_id: B }]);
  });

  it("carries a Notion archive's pages, tables and attachments into the workspace", async () => {
    const zip = new ZipWriter();
    zip.add("Docs abc123abc123abc123abc123abc123ab.md", "# Notion page\n\nhello");
    zip.add("Docs abc123abc123abc123abc123abc123ab/Sub page 0123.md", "# Sub page\n\nnested");
    zip.add("Table 0123.csv", "Name,Note\nrow,one\n");
    zip.add("Docs abc123abc123abc123abc123abc123ab/image.png", new Uint8Array([1, 2, 3]));
    asUserIn("bob", B);
    const res = await submit(
      new File([zip.finish() as BlobPart], "export.zip", { type: "application/zip" }),
      "workspace_private",
      null,
    );
    expect((await run(res.body.importJobId)).status).toBe("done");
    const pageRows = await rows<{ workspace_id: string }>(
      env,
      "SELECT workspace_id FROM pages WHERE created_by = 'bob'",
    );
    expect(pageRows.length).toBeGreaterThanOrEqual(4);
    expect(new Set(pageRows.map((p) => p.workspace_id))).toEqual(new Set([B]));
    const fileRows = await rows<{ workspace_id: string; r2_key: string; kind: string }>(
      env,
      "SELECT workspace_id, r2_key, kind FROM files",
    );
    expect(fileRows).toHaveLength(1);
    expect(fileRows[0]!.workspace_id).toBe(B);
    expect(fileRows[0]!.kind).toBe("upload");
    expect(fileRows[0]!.r2_key.startsWith(`ws/${B}/uploads/`)).toBe(true);
    expect(await rows(env, "SELECT id FROM pages WHERE workspace_id = ?", [A])).toEqual([]);
  });

  it("skips attachments that do not fit the workspace's storage and keeps the pages", async () => {
    await env.DB.prepare("UPDATE workspace_quotas SET storage_bytes = 2 WHERE workspace_id = ?")
      .bind(B)
      .run();
    const { invalidateWorkspace } = await import("@/server/tenancy/workspaces");
    invalidateWorkspace();
    const zip = new ZipWriter();
    zip.add("Docs abc123abc123abc123abc123abc123ab.md", "# Small archive\n\nhello");
    zip.add("Docs abc123abc123abc123abc123abc123ab/image.png", new Uint8Array([1, 2, 3]));
    asUserIn("bob", B);
    const res = await submit(
      new File([zip.finish() as BlobPart], "export.zip", { type: "application/zip" }),
      "workspace_private",
      null,
    );
    expect((await run(res.body.importJobId)).status).toBe("done");
    expect(await rows(env, "SELECT id FROM files")).toEqual([]);
    expect(await rows(env, "SELECT workspace_id FROM pages WHERE title = 'Small archive'")).toEqual(
      [{ workspace_id: B }],
    );
  });

  it("refuses an upload larger than the workspace allows before storing it", async () => {
    await env.DB.prepare("UPDATE workspace_quotas SET per_file_bytes = 5 WHERE workspace_id = ?")
      .bind(B)
      .run();
    const { invalidateWorkspace } = await import("@/server/tenancy/workspaces");
    invalidateWorkspace();
    asUserIn("bob", B);
    const res = await submit(
      markdown("Big.md", "# Too large for this workspace"),
      "workspace_private",
      null,
    );
    expect(res.status).toBe(400);
    expect([...env.objects.keys()].filter((k) => k.includes("/imports/"))).toEqual([]);
    expect(await rows(env, "SELECT id FROM import_jobs")).toEqual([]);
  });

  it("stops if the person lost access between queueing and running", async () => {
    asUserIn("bob", B);
    const res = await submit(markdown(), "workspace_private", null);
    await seedMembership(env, B, "bob", "member", "removed");
    const job = await run(res.body.importJobId);
    expect(job.status).toBe("failed");
    expect(await rows(env, "SELECT id FROM pages WHERE title = 'Imported heading'")).toEqual([]);
  });

  it("stops if the workspace was suspended in the meantime", async () => {
    asUserIn("bob", B);
    const res = await submit(markdown(), "workspace_private", null);
    await suspend(B);
    expect((await run(res.body.importJobId)).status).toBe("failed");
  });

  it("still runs jobs stored before workspaces had their own keys", async () => {
    await env.FILES.put("imports/legacy-job", new TextEncoder().encode("# Legacy import\n\nx"));
    await env.DB.prepare(
      "INSERT INTO import_jobs (id, user_id, kind, status, progress, total, message, result_json, workspace_id, created_at, updated_at) VALUES ('legacy-job', 'bob', 'markdown', 'queued', '0', '0', 'legacy.md', ?, ?, '2026', '2026')",
    )
      .bind(JSON.stringify({ target: { parentType: "teamspace", parentId: "b-open" } }), B)
      .run();
    expect((await run("legacy-job")).status).toBe("done");
    expect(await rows(env, "SELECT workspace_id FROM pages WHERE title = 'Legacy import'")).toEqual(
      [{ workspace_id: B }],
    );
  });

  it("only reports a job to its owner while they are a member of its workspace", async () => {
    asUserIn("bob", B);
    const res = await submit(markdown(), "workspace_private", null);
    const status = (path = `/api/import/notion?id=${res.body.importJobId}`) =>
      call(importStatusRoute, { path });
    expect((await status()).body.job.workspaceId).toBe(B);
    asUserIn("bea", B);
    expect((await status()).body.job).toBeNull();
    asUserIn("bob", B);
    await seedMembership(env, B, "bob", "member", "removed");
    expect((await status()).body.job).toBeNull();
  });

  it("puts a database CSV import in the workspace of the database it sits next to", async () => {
    await seedMembership(env, B, "abe", "member");
    const { databaseId } = await createDatabase({
      parentType: "workspace_private",
      parentId: null,
      title: "Mine",
      actorId: "bob",
      workspaceId: B,
    });
    asUserIn("bob", A);
    const form = new FormData();
    form.set("file", new File(["Name\nx\n"], "more.csv", { type: "text/csv" }));
    const res = await call(importIntoDatabase, { form, params: { databaseId } });
    expect(res.status).toBe(200);
    expect(
      await rows(
        env,
        "SELECT DISTINCT workspace_id FROM pages WHERE title IN ('more', 'x', 'Mine')",
      ),
    ).toEqual([{ workspace_id: B }]);
  });
});

describe("queue and cron", () => {
  it("attributes job failures to the workspace of the object the job worked on", async () => {
    await seedPage(env, "a-page", { teamspaceId: "a-open" });
    await seedPage(env, "b-page", { teamspaceId: "b-open", workspaceId: B });
    await env.DB.prepare(
      "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, created_at, updated_at) VALUES ('b-file', 'ws/ws-b/uploads/b-file/x', 'x', 'image/png', 1, 'h', 'bob', 'ready', ?, '2026', '2026')",
    )
      .bind(B)
      .run();
    await env.DB.prepare(
      "INSERT INTO import_jobs (id, user_id, kind, status, workspace_id, created_at, updated_at) VALUES ('b-import', 'bob', 'markdown', 'queued', ?, '2026', '2026')",
    )
      .bind(B)
      .run();
    const derive = (job: any) => jobWorkspaceId(job);
    expect(await derive({ type: "index_page", pageId: "b-page" })).toBe(B);
    expect(await derive({ type: "index_page", pageId: "a-page" })).toBe(A);
    expect(await derive({ type: "recompute", databaseId: "b-page", pageIds: [] })).toBe(B);
    expect(await derive({ type: "process_file", fileId: "b-file" })).toBe(B);
    expect(await derive({ type: "import_step", importJobId: "b-import", step: 0 })).toBe(B);
    expect(await derive({ type: "sync_workspace", workspaceId: B })).toBe(B);
    expect(
      await derive({
        type: "export_build",
        exportId: "e",
        userId: "bea",
        scope: "page",
        targetId: "b-page",
      }),
    ).toBe(B);
    expect(
      await derive({ type: "notify", userId: "bob", kind: "x", payload: {}, pageId: "b-page" }),
    ).toBe(B);
    expect(await derive({ type: "gc_files" })).toBeNull();
  });

  it("records the workspace on a job that keeps failing", async () => {
    await seedPage(env, "b-page", { teamspaceId: "b-open", workspaceId: B });
    await seedPage(env, "a-page", { teamspaceId: "a-open" });
    vi.spyOn(search, "indexPage").mockRejectedValue(new Error("boom"));
    const message = (pageId: string) => ({
      body: { type: "index_page", pageId, force: true },
      attempts: 5,
      ack: vi.fn(),
      retry: vi.fn(),
    });
    const messages = [message("b-page"), message("a-page")];
    await consumeBatch({ messages } as any);
    expect(messages.every((m) => m.ack.mock.calls.length === 1)).toBe(true);
    expect(
      (await rows<{ workspace_id: string }>(env, "SELECT workspace_id FROM job_failures"))
        .map((r) => r.workspace_id)
        .sort(),
    ).toEqual([A, B].sort());
  });

  it("shows each workspace's admins only their own failures, and retries only those", async () => {
    for (const [id, ws] of [
      ["fail-a", A],
      ["fail-b", B],
    ] as const)
      await env.DB.prepare(
        "INSERT INTO job_failures (id, type, payload_json, error, attempts, workspace_id, created_at) VALUES (?, 'index_page', ?, 'boom', '5', ?, '2026')",
      )
        .bind(id, JSON.stringify({ type: "index_page", pageId: "x" }), ws)
        .run();
    asUserIn("amy", A);
    expect((await call(failuresRoute)).body.failures.map((f: any) => f.id)).toEqual(["fail-a"]);
    expect((await call(retryFailureRoute, { body: { id: "fail-b" }, method: "POST" })).status).toBe(
      404,
    );
    expect((await call(retryFailureRoute, { body: { id: "fail-a" }, method: "POST" })).status).toBe(
      200,
    );
    expect(await rows(env, "SELECT id FROM job_failures")).toEqual([{ id: "fail-b" }]);
    asUserIn("abe", A);
    expect((await call(failuresRoute)).status).toBe(403);
  });

  describe("discord digest", () => {
    let dms: { to: string; text: string }[];

    beforeEach(async () => {
      dms = [];
      vi.spyOn(discord, "sendDiscordDm").mockImplementation(async (to: string, text: string) => {
        dms.push({ to, text });
        return true;
      });
      await seedMembership(env, B, "abe", "member");
      const { setPrefs, defaultPrefs } = await import("@/server/db/queries/notifications");
      const prefs = defaultPrefs();
      await setPrefs("abe", {
        ...prefs,
        discordDmEnabled: true,
        discordDm: { ...prefs.discordDm, mention: true },
      });
      await seedPage(env, "a-shared", { teamspaceId: "a-open", title: "Alpha plan" });
      await seedPage(env, "b-shared", {
        teamspaceId: "b-open",
        workspaceId: B,
        title: "Bravo plan",
      });
      await seedPage(env, "a-secret", { createdBy: "ann", title: "Alpha secret" });
    });

    const notify = (pageId: string, snippet = "hello") =>
      handleJob({
        type: "notify",
        userId: "abe",
        kind: "mention",
        payload: { snippet },
        pageId,
        actorId: "ann",
      } as any);

    it("labels every line with the workspace it came from", async () => {
      await notify("a-shared");
      await notify("b-shared");
      await flushDigest("abe");
      expect(dms).toHaveLength(1);
      expect(dms[0]!.to).toBe("d-abe");
      const text = dms[0]!.text;
      expect(text).toContain(`__${A}__`);
      expect(text).toContain(`__${B}__`);
      expect(text.indexOf(`__${A}__`)).toBeLessThan(text.indexOf("Alpha plan"));
      expect(text.indexOf("Alpha plan")).toBeLessThan(text.indexOf(`__${B}__`));
      expect(text.indexOf(`__${B}__`)).toBeLessThan(text.indexOf("Bravo plan"));
      expect(
        (await rows<{ workspace_id: string }>(env, "SELECT workspace_id FROM notifications"))
          .map((r) => r.workspace_id)
          .sort(),
      ).toEqual([A, B].sort());
    });

    it("drops lines for pages the person can no longer see or workspaces they left", async () => {
      await notify("a-shared");
      await notify("b-shared");
      await seedMembership(env, B, "abe", "member", "removed");
      await flushDigest("abe");
      expect(dms).toHaveLength(1);
      expect(dms[0]!.text).toContain("Alpha plan");
      expect(dms[0]!.text).not.toContain("Bravo plan");
      expect(dms[0]!.text).not.toContain(`__${B}__`);

      dms.length = 0;
      await notify("a-shared");
      await env.DB.prepare(
        "UPDATE pages SET teamspace_id = NULL, parent_type = 'workspace_private', created_by = 'ann' WHERE id = 'a-shared'",
      ).run();
      const { bumpPermissionVersion } = await import("@/server/permissions");
      await bumpPermissionVersion();
      await flushDigest("abe");
      expect(dms).toEqual([]);
    });

    it("sends nothing when nothing is left to show", async () => {
      await notify("a-shared");
      await seedMembership(env, A, "abe", "member", "suspended");
      await flushDigest("abe");
      expect(dms).toEqual([]);
    });

    it("queues nothing for someone who is not an active member of the page's workspace", async () => {
      await seedUser(env, "carl", "member", { workspaceId: null });
      await handleJob({
        type: "notify",
        userId: "carl",
        kind: "mention",
        payload: {},
        pageId: "a-shared",
      } as any);
      await seedMembership(env, B, "abe", "member", "suspended");
      await notify("b-shared");
      expect(await rows(env, "SELECT id FROM notifications")).toEqual([]);
      expect(await env.CACHE.get("digest:carl")).toBeNull();
      expect(await env.CACHE.get("digest:abe")).toBeNull();
    });

    it("refuses a job whose workspace disagrees with its page", async () => {
      await handleJob({
        type: "notify",
        userId: "abe",
        kind: "mention",
        payload: {},
        pageId: "b-shared",
        workspaceId: A,
      } as any);
      expect(await rows(env, "SELECT id FROM notifications")).toEqual([]);
    });

    it("does not deliver for a suspended workspace", async () => {
      await suspend(B);
      setEnvOverride(env);
      await notify("b-shared");
      expect(await rows(env, "SELECT id FROM notifications")).toEqual([]);
    });
  });

  describe("repeating templates", () => {
    async function repeatingDatabase(workspaceId: string, teamspaceId: string, actor: string) {
      const { databaseId, viewId } = await createDatabase({
        parentType: "teamspace",
        parentId: teamspaceId,
        title: `Chores ${workspaceId}`,
        actorId: actor,
      });
      const template = await createRow({
        databaseId,
        actorId: actor,
        isTemplate: true,
        title: `Template ${workspaceId}`,
      });
      return { databaseId, viewId, templateId: template.id };
    }
    const configure = (viewId: string, templateId: string) =>
      env.DB.prepare("UPDATE views SET options_json = ? WHERE id = ?")
        .bind(
          JSON.stringify({
            repeat: {
              enabled: true,
              templateId,
              frequency: "daily",
              hour: new Date().getUTCHours(),
            },
          }),
          viewId,
        )
        .run();
    const rowsIn = (databaseId: string) =>
      rows<{ workspace_id: string; title: string }>(
        env,
        "SELECT workspace_id, title FROM pages WHERE database_id = ? AND created_by = 'system'",
        [databaseId],
      );

    it("creates rows in the database's own workspace and ignores templates from elsewhere", async () => {
      const a = await repeatingDatabase(A, "a-open", "ann");
      const b = await repeatingDatabase(B, "b-open", "bea");
      const hostile = await repeatingDatabase("hostile", "a-open", "ann");
      await configure(a.viewId, a.templateId);
      await configure(b.viewId, b.templateId);
      await configure(hostile.viewId, b.templateId);
      await handleJob({ type: "repeat_templates" });
      expect(await rowsIn(a.databaseId)).toEqual([
        { workspace_id: A, title: `Template ${A} (copy)`.replace(" (copy)", "") },
      ]);
      expect(await rowsIn(b.databaseId)).toEqual([{ workspace_id: B, title: `Template ${B}` }]);
      expect(await rowsIn(hostile.databaseId)).toEqual([]);
    });

    it("only follows templates that belong to the view's own database", async () => {
      await seedTeamspace(env, "a-closed", { access: "private", members: { ann: "owner" } });
      const target = await repeatingDatabase(A, "a-open", "ann");
      const restricted = await repeatingDatabase("restricted", "a-closed", "ann");
      await configure(target.viewId, restricted.templateId);
      await handleJob({ type: "repeat_templates" });
      expect(await rowsIn(target.databaseId)).toEqual([]);
      expect(await rowsIn(restricted.databaseId)).toEqual([]);
    });

    it("skips suspended workspaces and keeps going after one broken view", async () => {
      const a = await repeatingDatabase(A, "a-open", "ann");
      const b = await repeatingDatabase(B, "b-open", "bea");
      await configure(a.viewId, "does-not-exist");
      await configure(b.viewId, b.templateId);
      await handleJob({ type: "repeat_templates" });
      expect(await rowsIn(a.databaseId)).toEqual([]);
      expect(await rowsIn(b.databaseId)).toHaveLength(1);

      await env.DB.prepare(
        "UPDATE views SET options_json = json_remove(options_json, '$.repeat.lastRunAt') WHERE id = ?",
      )
        .bind(b.viewId)
        .run();
      await suspend(B);
      setEnvOverride(env);
      await handleJob({ type: "repeat_templates" });
      expect(await rowsIn(b.databaseId)).toHaveLength(1);
    });

    it("only rewrites the run time, leaving the rest of the view options alone", async () => {
      const b = await repeatingDatabase(B, "b-open", "bea");
      await configure(b.viewId, b.templateId);
      await env.DB.prepare(
        "UPDATE views SET options_json = json_set(options_json, '$.loadLimit', 50) WHERE id = ?",
      )
        .bind(b.viewId)
        .run();
      await handleJob({ type: "repeat_templates" });
      const [view] = await rows<{ options_json: string }>(
        env,
        "SELECT options_json FROM views WHERE id = ?",
        [b.viewId],
      );
      const options = JSON.parse(view!.options_json);
      expect(options.loadLimit).toBe(50);
      expect(options.repeat.templateId).toBe(b.templateId);
      expect(typeof options.repeat.lastRunAt).toBe("string");
    });
  });

  describe("reminders", () => {
    async function reminderRow(
      workspaceId: string,
      teamspaceId: string,
      actor: string,
      people: string[],
    ) {
      const { databaseId } = await createDatabase({
        parentType: "teamspace",
        parentId: teamspaceId,
        title: `Deadlines ${workspaceId}`,
        actorId: actor,
      });
      const due = await createProperty({ databaseId, name: "Due", type: "date", actorId: actor });
      const who = await createProperty({ databaseId, name: "Who", type: "person", actorId: actor });
      const row = await createRow({ databaseId, actorId: actor, title: "Task" });
      const start = new Date(Date.now() + 10 * 60_000).toISOString();
      await env.DB.prepare(
        "INSERT OR REPLACE INTO property_values (page_id, property_id, value_json, value_text, value_date, updated_at) VALUES (?, ?, ?, ?, ?, '2026')",
      )
        .bind(
          row.id,
          due.id,
          JSON.stringify({ start, reminder: { unit: "minute", amount: 30 } }),
          start,
          start,
        )
        .run();
      await env.DB.prepare(
        "INSERT OR REPLACE INTO property_values (page_id, property_id, value_json, value_text, updated_at) VALUES (?, ?, ?, '', '2026')",
      )
        .bind(row.id, who.id, JSON.stringify(people))
        .run();
      return row.id;
    }

    it("goes only to active members of the page's workspace who can see the page", async () => {
      const aRow = await reminderRow(A, "a-open", "ann", ["abe", "bob", "amy", "ghost"]);
      const bRow = await reminderRow(B, "b-open", "bea", ["bea", "abe"]);
      await seedMembership(env, A, "amy", "admin", "removed");
      await runHourlyCron();
      const sent = await rows<{ user_id: string; workspace_id: string; page_id: string }>(
        env,
        "SELECT user_id, workspace_id, page_id FROM notifications WHERE kind = 'date_reminder' ORDER BY user_id",
      );
      expect(sent).toEqual([
        { user_id: "abe", workspace_id: A, page_id: aRow },
        { user_id: "bea", workspace_id: B, page_id: bRow },
      ]);
    });

    it("stays quiet for suspended workspaces", async () => {
      await reminderRow(B, "b-open", "bea", ["bea"]);
      await suspend(B);
      setEnvOverride(env);
      await runHourlyCron();
      expect(await rows(env, "SELECT id FROM notifications")).toEqual([]);
    });
  });

  describe("daily housekeeping", () => {
    const daysAgo = (n: number, hours = 0) => {
      const day = new Date(Date.now() - n * 86400000);
      day.setUTCHours(12, 0, 0, 0);
      return new Date(day.getTime() - hours * 3600000).toISOString();
    };
    const version = (id: string, pageId: string, createdAt: string, reason = "interval") =>
      env.DB.prepare(
        "INSERT INTO page_versions (id, page_id, snapshot_json, title, created_at, reason) VALUES (?, ?, '[]', 't', ?, ?)",
      )
        .bind(id, pageId, createdAt, reason)
        .run();
    const remaining = async () =>
      (await rows<{ id: string }>(env, "SELECT id FROM page_versions ORDER BY id")).map(
        (r) => r.id,
      );

    beforeEach(async () => {
      await seedPage(env, "a-page", { teamspaceId: "a-open" });
      await seedPage(env, "b-page", { teamspaceId: "b-open", workspaceId: B });
    });

    it("applies each workspace's own version retention", async () => {
      await env.DB.prepare("UPDATE workspace SET settings_json = ? WHERE id = ?")
        .bind(
          JSON.stringify({
            versionRetention: { fullDays: 1, dailyDays: 2, weeklyDays: 3 },
            storageQuotaBytes: 1,
            perFileLimitBytes: 1,
            adminsSeePrivateTeamspaces: true,
            startWeekOn: 1,
            allowAnonymousForms: true,
          }),
          A,
        )
        .run();
      for (const page of ["a-page", "b-page"]) {
        await version(`${page}-old-1`, page, daysAgo(10));
        await version(`${page}-old-2`, page, daysAgo(10, 3));
        await version(`${page}-manual`, page, daysAgo(10, 1), "manual");
        await version(`${page}-fresh`, page, daysAgo(0, 1));
      }
      const result = await runDailyCron();
      expect(result.versionsRemoved).toBe(2);
      expect(await remaining()).toEqual([
        "a-page-fresh",
        "a-page-manual",
        "b-page-fresh",
        "b-page-manual",
        "b-page-old-1",
        "b-page-old-2",
      ]);
    });

    it("keeps one interval version a day between the full and daily windows, per page", async () => {
      await version("b-1", "b-page", daysAgo(40, 0));
      await version("b-2", "b-page", daysAgo(40, 2));
      await version("b-3", "b-page", daysAgo(40, 4));
      await version("b-other-day", "b-page", daysAgo(41));
      await version("b-recent", "b-page", daysAgo(5));
      await version("b-recent-2", "b-page", daysAgo(5, 1));
      await version("a-1", "a-page", daysAgo(40, 0));
      await version("a-2", "a-page", daysAgo(40, 2));
      await runDailyCron();
      expect(await remaining()).toEqual(["a-1", "b-1", "b-other-day", "b-recent", "b-recent-2"]);
    });

    it("thins older versions to one a week", async () => {
      const base = new Date(Date.now() - 120 * 86400000);
      base.setUTCHours(12, 0, 0, 0);
      const monday = new Date(base);
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
      for (let i = 0; i < 3; i++)
        await version(`w-${i}`, "b-page", new Date(monday.getTime() + i * 3600000).toISOString());
      await version("w-next", "b-page", new Date(monday.getTime() + 8 * 86400000).toISOString());
      await runDailyCron();
      expect(await remaining()).toEqual(["w-2", "w-next"]);
    });

    it("falls back to the defaults for unreadable retention settings", () => {
      expect(retentionFromSettings("nonsense")).toEqual({
        fullDays: 30,
        dailyDays: 90,
        weeklyDays: 365,
      });
      expect(retentionFromSettings({ versionRetention: { fullDays: 2, dailyDays: -1 } })).toEqual({
        fullDays: 2,
        dailyDays: 90,
        weeklyDays: 365,
      });
    });

    it("purges old trash only in active workspaces and clears the search rows of purged pages", async () => {
      await indexed("a-trash", { teamspaceId: "a-open", title: "Gone soon" });
      await indexed("b-trash", { teamspaceId: "b-open", workspaceId: B, title: "Kept for now" });
      for (const id of ["a-trash", "b-trash"])
        await env.DB.prepare("UPDATE pages SET archived = 1, archived_at = ? WHERE id = ?")
          .bind(daysAgo(40), id)
          .run();
      await suspend(B);
      setEnvOverride(env);
      const result = await runDailyCron();
      expect(result.pagesPurged).toBe(1);
      expect(await rows(env, "SELECT id FROM pages WHERE id IN ('a-trash', 'b-trash')")).toEqual([
        { id: "b-trash" },
      ]);
      expect(
        await rows(
          env,
          "SELECT page_id FROM search_rowmap WHERE page_id IN ('a-trash', 'b-trash')",
        ),
      ).toEqual([{ page_id: "b-trash" }]);
      expect(await rows(env, "SELECT rowid FROM search_fts WHERE search_fts MATCH 'soon'")).toEqual(
        [],
      );
    });
  });
});

describe("notifications", () => {
  const seedNotification = (
    id: string,
    userId: string,
    workspaceId: string,
    readAt: string | null = null,
  ) =>
    env.DB.prepare(
      "INSERT INTO notifications (id, user_id, workspace_id, kind, payload_json, page_id, created_at, read_at) VALUES (?, ?, ?, 'mention', '{}', ?, ?, ?)",
    )
      .bind(id, userId, workspaceId, null, `2026-01-0${id.length}`, readAt)
      .run();
  const unread = async (userId: string) =>
    (
      await rows<{ id: string }>(
        env,
        "SELECT id FROM notifications WHERE user_id = ? AND read_at IS NULL ORDER BY id",
        [userId],
      )
    ).map((r) => r.id);

  beforeEach(async () => {
    await seedMembership(env, B, "abe", "member");
    await seedNotification("a1", "abe", A);
    await seedNotification("a2", "abe", A);
    await seedNotification("b1", "abe", B);
    await seedNotification("bo1", "bob", B);
    await seedNotification("an1", "ann", A);
  });

  it("marks everything read only inside the current workspace", async () => {
    asUserIn("abe", A);
    expect((await call(markReadRoute, { body: {} })).status).toBe(200);
    expect(await unread("abe")).toEqual(["b1"]);
    expect(await unread("bob")).toEqual(["bo1"]);
    expect(await unread("ann")).toEqual(["an1"]);
  });

  it("marks only the caller's own notifications when given ids", async () => {
    asUserIn("abe", A);
    await call(markReadRoute, { body: { ids: ["a1", "b1", "bo1", "an1"] } });
    expect(await unread("abe")).toEqual(["a2", "b1"]);
    expect(await unread("bob")).toEqual(["bo1"]);
    expect(await unread("ann")).toEqual(["an1"]);
  });

  it("scopes the list and the unread count to the workspace", async () => {
    asUserIn("abe", B);
    const res = await call(listNotificationsRoute);
    expect(res.body.notifications.map((n: any) => n.id)).toEqual(["b1"]);
    expect(res.body.unread).toBe(1);
  });

  it("needs a workspace the caller belongs to", async () => {
    asUserIn("ann", B);
    expect((await call(markReadRoute, { body: {} })).status).toBe(404);
    expect(await unread("ann")).toEqual(["an1"]);
  });

  it("hides the title of a page the recipient can no longer open", async () => {
    await seedPage(env, "a-visible", { teamspaceId: "a-open", title: "Visible title" });
    await seedPage(env, "a-hidden", { createdBy: "ann", title: "Hidden title" });
    for (const page of ["a-visible", "a-hidden"])
      await env.DB.prepare(
        "INSERT INTO notifications (id, user_id, workspace_id, kind, payload_json, page_id, created_at) VALUES (?, 'abe', ?, 'mention', '{}', ?, '2026-02-01')",
      )
        .bind(`n-${page}`, A, page)
        .run();
    asUserIn("abe", A);
    const res = await call(listNotificationsRoute);
    const byId = new Map(res.body.notifications.map((n: any) => [n.id, n]));
    expect((byId.get("n-a-visible") as any).page_title).toBe("Visible title");
    expect((byId.get("n-a-hidden") as any).page_title).toBeNull();
  });

  it("keeps preferences global to the person", async () => {
    asUserIn("abe", A);
    await call(setPrefsRoute, {
      body: { inApp: { mention: false }, discordDm: { mention: false } },
    });
    asUserIn("abe", B);
    const res = await call(prefsRoute);
    expect(res.body.prefs.inApp.mention).toBe(false);
    expect(res.body.prefs.discordDm.mention).toBe(false);
  });

  it("does not create a notification for a page in a different workspace than the job says", async () => {
    const { createNotification } = await import("@/server/db/queries/notifications");
    await seedPage(env, "b-page", { teamspaceId: "b-open", workspaceId: B });
    expect(
      await createNotification({ userId: "ann", kind: "mention", payload: {}, pageId: "b-page" }),
    ).toBeNull();
  });
});

describe("realtime admission", () => {
  const PAGE = "01JW00000000000000000000A1";
  const PAGE_B = "01JW00000000000000000000B1";
  const PAGE_PUBLIC = "01JW00000000000000000000A2";

  beforeEach(async () => {
    await seedPage(env, PAGE, { teamspaceId: "a-open", createdBy: "ann" });
    await seedPage(env, PAGE_PUBLIC, { teamspaceId: "a-open", createdBy: "ann" });
    await seedPage(env, PAGE_B, { teamspaceId: "b-open", workspaceId: B, createdBy: "bea" });
    await env.DB.prepare(
      "INSERT INTO published_pages (page_id, slug, published_at, workspace_id) VALUES (?, 'pub', '2026', ?)",
    )
      .bind(PAGE_PUBLIC, A)
      .run();
  });

  it("admits active members according to their level and makes viewers and commenters read-only", async () => {
    expect(await admitPageSocket(user("abe"), PAGE)).toMatchObject({
      ok: true,
      level: "edit",
      readOnly: false,
      workspaceId: A,
    });
    expect(await admitPageSocket(user("ann"), PAGE)).toMatchObject({ ok: true, level: "full" });
    await env.DB.prepare("UPDATE teamspaces SET default_role = 'viewer' WHERE id = 'a-open'").run();
    signIn(null);
    expect(await admitPageSocket(user("abe"), PAGE)).toMatchObject({
      ok: true,
      level: "view",
      readOnly: true,
    });
    await env.DB.prepare(
      "UPDATE teamspaces SET default_role = 'commenter' WHERE id = 'a-open'",
    ).run();
    signIn(null);
    expect(await admitPageSocket(user("abe"), PAGE)).toMatchObject({
      ok: true,
      level: "comment",
      readOnly: true,
    });
  });

  it("gives guests only what was shared with them and keeps view and comment read-only", async () => {
    await seedUser(env, "gil", "guest");
    expect(await admitPageSocket(user("gil"), PAGE)).toEqual({ ok: false, status: 404 });
    for (const [role, readOnly] of [
      ["view", true],
      ["comment", true],
      ["edit", false],
    ] as const) {
      await env.DB.prepare("DELETE FROM page_shares WHERE page_id = ?").bind(PAGE).run();
      await seedShare(env, PAGE, "user", "gil", role);
      signIn(null);
      expect(await admitPageSocket(user("gil"), PAGE)).toMatchObject({
        ok: true,
        level: role,
        readOnly,
      });
    }
  });

  it("refuses signed-out visitors and non-members, even of a published page", async () => {
    expect(await admitPageSocket(null, PAGE_PUBLIC)).toEqual({ ok: false, status: 404 });
    expect(await admitPageSocket(user("bob"), PAGE_PUBLIC)).toEqual({ ok: false, status: 404 });
    expect(await admitPageSocket(user("bob"), PAGE)).toEqual({ ok: false, status: 404 });
    expect(await admitPageSocket(user("ann"), PAGE_B)).toEqual({ ok: false, status: 404 });
    expect(await admitPageSocket(user("ann"), "01JW00000000000000000000ZZ")).toEqual({
      ok: false,
      status: 404,
    });
  });

  it("refuses members whose access is paused or whose workspace is unavailable", async () => {
    await seedMembership(env, A, "abe", "member", "suspended");
    expect(await admitPageSocket(user("abe"), PAGE)).toEqual({ ok: false, status: 404 });
    await seedMembership(env, A, "abe", "member", "removed");
    expect(await admitPageSocket(user("abe"), PAGE)).toEqual({ ok: false, status: 404 });
    await suspend(B);
    signIn(null);
    expect(await admitPageSocket(user("bea"), PAGE_B)).toEqual({ ok: false, status: 404 });
  });

  describe("through the worker entry", () => {
    let seen: { pageId: string; headers: Record<string, string> }[];

    beforeEach(() => {
      seen = [];
      (env as any).PAGE_DOC = {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          fetch: async (_url: string, init: { headers: Headers }) => {
            seen.push({ pageId: name, headers: Object.fromEntries(init.headers.entries()) });
            return new Response(null, { status: 200 });
          },
        }),
      };
    });

    const open = async (userId: string | null, path: string) => {
      const response = await handleWebSocket(
        new Request(`http://localhost${path}`, {
          headers: {
            upgrade: "websocket",
            ...(userId ? { "x-easel-test-user": userId } : {}),
          },
        }),
        env,
      );
      setEnvOverride(env);
      return response;
    };

    it("opens a socket for a member and tells the document their level", async () => {
      expect((await open("abe", `/ws/${PAGE}`)).status).toBe(200);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.pageId).toBe(PAGE);
      expect(seen[0]!.headers["x-easel-user"]).toBe("abe");
      expect(seen[0]!.headers["x-easel-role"]).toBe("edit");
    });

    it("never reaches the document for signed-out visitors or non-members", async () => {
      expect((await open(null, `/ws/${PAGE_PUBLIC}`)).status).toBe(404);
      expect((await open("bob", `/ws/${PAGE_PUBLIC}`)).status).toBe(404);
      expect((await open("bob", `/ws/${PAGE}`)).status).toBe(404);
      expect((await open("ann", `/ws/${PAGE_B}`)).status).toBe(404);
      expect(seen).toEqual([]);
    });

    it("only opens presence for active, non-guest members of that workspace", async () => {
      const presenceCalls: string[] = [];
      (env as any).PRESENCE = {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          fetch: async () => {
            presenceCalls.push(name);
            return new Response(null, { status: 200 });
          },
        }),
      };
      expect((await open("abe", `/ws/presence?ws=${A}`)).status).toBe(200);
      expect((await open("abe", `/ws/presence?ws=${B}`)).status).toBe(404);
      expect((await open("bob", `/ws/presence?ws=${A}`)).status).toBe(404);
      expect((await open(null, `/ws/presence?ws=${A}`)).status).toBe(401);
      expect(presenceCalls).toEqual([`ws:${A}`]);
    });
  });

  it("only asks the presence object about pages of the same workspace", async () => {
    const urls: string[] = [];
    (env as any).PRESENCE = {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        fetch: async (url: string) => {
          urls.push(`${name} ${url}`);
          return Response.json({ online: [], onPage: [] });
        },
      }),
    };
    await presenceState(A, PAGE);
    await presenceState(A, PAGE_B);
    await presenceState(B, PAGE_B);
    await presenceState(A);
    expect(urls).toEqual([
      `ws:${A} https://do/state?pageId=${PAGE}`,
      `ws:${A} https://do/state`,
      `ws:${B} https://do/state?pageId=${PAGE_B}`,
      `ws:${A} https://do/state`,
    ]);
  });
});

describe("drift checks and seed", () => {
  const drift = async (name: string) => {
    const check = CHECKS.find((c) => c.name === name);
    if (!check) throw new Error(`no check named ${name}`);
    return rows(env, check.sql);
  };
  const nullWorkspaceChecks = CHECKS.filter((c) => c.name.endsWith("rows all have a workspace_id"));

  it("cover every directly scoped table", () => {
    expect(nullWorkspaceChecks.map((c) => c.name.split(" ")[0]).sort()).toEqual(
      [
        "activity",
        "api_tokens",
        "files",
        "import_jobs",
        "notifications",
        "pages",
        "published_pages",
        "search_rowmap",
        "teamspaces",
      ].sort(),
    );
  });

  it("are quiet on consistent data", async () => {
    await indexedForDrift();
    for (const check of CHECKS) expect(await rows(env, check.sql), check.name).toEqual([]);
  });

  async function indexedForDrift() {
    await seedPage(env, "a-root", { teamspaceId: "a-open" });
    await seedPage(env, "a-kid", { parentType: "page", parentId: "a-root", teamspaceId: "a-open" });
    await seedPage(env, "b-root", { teamspaceId: "b-open", workspaceId: B });
    await search.indexPage("a-root");
    await search.indexPage("a-kid");
    await search.indexPage("b-root");
  }

  it.skipIf(process.env.EASEL_ENFORCE === "1")("flag rows with no workspace", async () => {
    await env.DB.prepare(
      "INSERT INTO pages (id, kind, parent_type, title, sort_index, created_at, updated_at) VALUES ('nowhere', 'page', 'workspace_private', 'x', 1, '2026', '2026')",
    ).run();
    await env.DB.prepare("UPDATE pages SET workspace_id = NULL WHERE id = 'nowhere'").run();
    expect(await drift("pages rows all have a workspace_id")).toHaveLength(1);
  });

  it.skipIf(process.env.EASEL_ENFORCE === "1")(
    "flag a page whose workspace differs from its parent's or teamspace's",
    async () => {
      await seedPage(env, "a-root", { teamspaceId: "a-open" });
      await seedPage(env, "b-kid", {
        parentType: "page",
        parentId: "a-root",
        teamspaceId: "a-open",
        workspaceId: B,
      });
      expect(await drift("pages share the workspace of their parent page")).toHaveLength(1);
      expect(await drift("pages share the workspace of their teamspace")).toHaveLength(1);
    },
  );

  it.skipIf(process.env.EASEL_ENFORCE === "1")(
    "flag search rows filed under the wrong workspace",
    async () => {
      await indexedForDrift();
      await env.DB.prepare(
        "UPDATE search_fts SET ws = 'wwrong' WHERE rowid = (SELECT rowid FROM search_rowmap WHERE page_id = 'a-root')",
      ).run();
      await env.DB.prepare("UPDATE search_rowmap SET workspace_id = ? WHERE page_id = 'a-kid'")
        .bind(B)
        .run();
      expect(await drift("search_fts rows carry their page's workspace token")).not.toHaveLength(0);
      expect(await drift("search_rowmap workspace matches the page's workspace")).toHaveLength(1);
    },
  );

  it("flag file references that cross workspaces", async () => {
    await seedPage(env, "b-root", { teamspaceId: "b-open", workspaceId: B });
    await env.DB.prepare(
      "INSERT INTO files (id, r2_key, name, mime, size, sha256, workspace_id, created_at, updated_at) VALUES ('f1', 'k', 'n', 'image/png', 1, 'h', ?, '2026', '2026')",
    )
      .bind(A)
      .run();
    await env.DB.prepare(
      "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES ('f1', 'block', 'b-root:x', 'b-root', '2026')",
    ).run();
    expect(await drift("file references stay inside their file's workspace")).toHaveLength(1);
  });

  it("seeds a workspace that passes every check", async () => {
    const statements: string[] = [];
    vi.resetModules();
    vi.doMock("node:child_process", () => ({
      execFileSync: (_cmd: string, args: string[]) => {
        statements.push(args.find((a) => a.startsWith("--file="))!.slice("--file=".length));
      },
    }));
    vi.stubEnv("WORKSPACE_DISCORD_GUILD_ID", "998877665544");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await import("../../scripts/seed");
    log.mockRestore();
    vi.doUnmock("node:child_process");
    vi.unstubAllEnvs();
    const { readFileSync } = await import("node:fs");
    const fresh = installTestEnv();
    fresh.DB.sqlite.exec("DELETE FROM workspace_quotas; DELETE FROM workspace;");
    fresh.DB.sqlite.exec(readFileSync(statements[0]!, "utf8"));
    const db = fresh.DB.sqlite;
    const one = (sql: string) => db.prepare(sql).all() as any[];
    expect(one("SELECT discord_guild_id, is_default, status FROM workspace")).toEqual([
      { discord_guild_id: "998877665544", is_default: 1, status: "active" },
    ]);
    expect(one("SELECT COUNT(*) AS n FROM workspace_quotas")[0].n).toBe(1);
    expect(one("SELECT role FROM workspace_members ORDER BY role").map((r: any) => r.role)).toEqual(
      ["admin", "member", "owner"],
    );
    for (const table of ["teamspaces", "pages", "search_rowmap"])
      expect(one(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id IS NULL`)[0].n, table).toBe(
        0,
      );
    expect(
      one(
        "SELECT COUNT(*) AS n FROM search_fts f JOIN search_rowmap m ON m.rowid = f.rowid WHERE f.ws = 'w' || lower(m.workspace_id)",
      )[0].n,
    ).toBe(5);
    expect(one("SELECT COUNT(*) AS n FROM search_pages")[0].n).toBe(0);
    for (const check of CHECKS) expect(db.prepare(check.sql).all(), check.name).toEqual([]);
  });
});
