import { describe, expect, it, vi } from "vitest";
import { installTestEnv, seedTeamspace, seedUser } from "../unit/support/harness";
import { mem, time } from "./util";

vi.mock("next/headers", () => import("../unit/support/next-headers"));

const { teamspaceTopLevel, childNodes } = await import("@/server/db/queries/sidebar");
const { assertPageCapacity } = await import("@/server/db/queries/pages");
const { defaultTeamspaceSettings } = await import("@/lib/teamspace-settings");
const search = await import("@/server/search");
const { filterVisiblePageIds } = await import("@/server/permissions/resolve");

const FLAT = Number(process.env.FLAT ?? 50_000);
const PARENTS = Number(process.env.PARENTS ?? 1_000);
const KIDS = Number(process.env.KIDS ?? 48);
const NOW = "2026-01-01T00:00:00.000Z";

describe("pages in teamspaces and a workspace", () => {
  it("fills a workspace with pages and times the sidebar, quota and search", async () => {
    const env = installTestEnv();
    await seedUser(env, "alice", "owner");
    await seedTeamspace(env, "ts-flat");
    await seedTeamspace(env, "ts-tree");
    const db = env.DB.sqlite;
    const ins = (id: string, parentType: string, parentId: string, ts: string, n: string) =>
      `INSERT INTO pages (id, kind, parent_type, parent_id, teamspace_id, title, created_by, archived, sort_index, properties_cache_json, workspace_id, created_at, updated_at)
       SELECT ${id}, 'page', '${parentType}', ${parentId}, '${ts}', 'Page ' || ${n} || CASE WHEN ${n} % 7 = 0 THEN ' alpha' ELSE ' beta' END, 'alice', 0, ${n} * 1024, '{}', 'ws-default', '${NOW}', '${NOW}'`;
    const t0 = performance.now();
    db.exec("BEGIN");
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ${FLAT})
      ${ins("'f' || i", "teamspace", "'ts-flat'", "ts-flat", "i")} FROM n`);
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ${PARENTS})
      ${ins("'p' || i", "teamspace", "'ts-tree'", "ts-tree", "i")} FROM n`);
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ${PARENTS * KIDS})
      ${ins("'c' || i", "page", "'p' || (1 + (i - 1) / " + KIDS + ")", "ts-tree", "i")} FROM n`);
    db.exec(`INSERT INTO page_documents (page_id, snapshot_json, plain_text, snapshot_version, updated_at)
      SELECT id, '[]', 'Meeting notes for ' || title || ' lorem ipsum dolor sit amet', '0', '${NOW}' FROM pages`);
    db.exec("COMMIT");
    const total = FLAT + PARENTS + PARENTS * KIDS;
    console.log(`\n=== ${total.toLocaleString()} pages seeded in ${((performance.now() - t0) / 1000).toFixed(1)}s (${mem()}) ===`);

    const settings = defaultTeamspaceSettings();
    const flat = await time(`sidebar: ts-flat top level (${FLAT.toLocaleString()} pages)`, () => teamspaceTopLevel("ts-flat", settings));
    console.log(`    -> returns ${flat.length} nodes, ${(JSON.stringify(flat).length / 1048576).toFixed(1)} MB of JSON`);
    const tree = await time(`sidebar: ts-tree top level (${PARENTS} parents)`, () => teamspaceTopLevel("ts-tree", settings));
    console.log(`    -> returns ${tree.length} nodes, ${(JSON.stringify(tree).length / 1024).toFixed(0)} KB of JSON`);
    await time(`expand one parent (${KIDS} children)`, () => childNodes("p500"));
    await time("quota check (live page count, cold)", async () => {
      const { localClear } = await import("@/server/cache/local");
      localClear();
      await assertPageCapacity("ws-default", 1);
    });
    await time(`permission filter over ${FLAT.toLocaleString()} ids`, () =>
      filterVisiblePageIds({ id: "alice" } as any, flat.map((n) => n.id)), 1);

    // Index the way the app heals it: batches of 100 pages
    const ti = performance.now();
    let done = 0;
    for (;;) {
      const n = await search.indexMissingPages("ws-default", 100);
      done += n;
      if (n < 100) break;
    }
    console.log(`  search index built for ${done.toLocaleString()} pages in ${((performance.now() - ti) / 1000).toFixed(1)}s`);
    const q = (query: string, extra: object = {}) =>
      search.searchPages({ query, user: { id: "alice" } as any, workspaceId: "ws-default", limit: 25, ...extra } as any);
    const hit = await time("search 'alpha' (workspace-wide, limit 25)", () => q("alpha"));
    expect(hit.hits.length).toBeGreaterThan(0);
    await time("search 'meeting notes lorem' (limit 25)", () => q("meeting notes lorem"));
    await time("search 'alpha' within one teamspace", () => q("alpha", { teamspaceId: "ts-tree" }));
    await time("search with counts (all filters tab)", () => q("alpha", { counts: true }));
    await time("browse teamspace, no words (limit 25)", () => q("", { teamspaceId: "ts-flat", kind: "page" }));
  });
});
