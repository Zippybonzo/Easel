import { beforeEach, describe, expect, it, vi } from "vitest";
import {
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

vi.mock("next/headers", () => import("./support/next-headers"));

const { recordPageView, purgeOldAnalytics, zeroFilledDays, loadPageAnalytics } = await import(
  "@/server/analytics"
);
const { recordVisit } = await import("@/server/db/queries/pages");
const { runDailyCron } = await import("@/server/cron");
const { localClear } = await import("@/server/cache/local");
const { GET } = await import("@app/api/pages/[pageId]/analytics/route");

let env: TestEnv;

const DAY = 86_400_000;
const NOW = new Date("2026-03-10T12:00:00.000Z");

const viewRows = (pageId: string) =>
  rows<{ day: string; views: number; workspace_id: string }>(
    env,
    "SELECT day, views, workspace_id FROM page_view_daily WHERE page_id = ? ORDER BY day",
    [pageId],
  );

const get = (pageId: string, range?: number) =>
  call(GET, {
    path: `/api/pages/${pageId}/analytics${range ? `?range=${range}` : ""}`,
    params: { pageId },
  });

const setSettings = (workspaceId: string, patch: Record<string, unknown>) =>
  env.DB.prepare("UPDATE workspace SET settings_json = json_patch(settings_json, ?) WHERE id = ?")
    .bind(JSON.stringify(patch), workspaceId)
    .run();

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts");
  await seedPage(env, "p1", { teamspaceId: "ts", createdBy: "alice" });
});

describe("recording", () => {
  it("upserts one row per page and day and counts viewers once per day", async () => {
    await recordPageView("alice", "p1", NOW);
    localClear();
    await recordPageView("alice", "p1", NOW);
    localClear();
    await recordPageView("bob", "p1", NOW);
    expect(await viewRows("p1")).toEqual([
      { day: "2026-03-10", views: 3, workspace_id: "ws-default" },
    ]);
    const viewers = await rows<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM page_viewer_daily WHERE page_id = 'p1'",
    );
    expect(viewers[0]!.n).toBe(2);
  });

  it("starts a new row on the next day", async () => {
    await recordPageView("alice", "p1", NOW);
    localClear();
    await recordPageView("alice", "p1", new Date(NOW.getTime() + DAY));
    expect((await viewRows("p1")).map((r) => r.day)).toEqual(["2026-03-10", "2026-03-11"]);
  });

  it("throttles repeat views by the same user on the same page", async () => {
    expect(await recordPageView("alice", "p1", NOW)).toBe(true);
    expect(await recordPageView("alice", "p1", NOW)).toBe(false);
    expect(await recordPageView("alice", "p1", NOW)).toBe(false);
    expect(await recordPageView("bob", "p1", NOW)).toBe(true);
    expect((await viewRows("p1"))[0]!.views).toBe(2);
  });

  it("records through recordVisit", async () => {
    await recordVisit("alice", "p1");
    expect(await viewRows("p1")).toHaveLength(1);
  });

  it("stores nothing for a missing page", async () => {
    await recordPageView("alice", "nope", NOW);
    expect(await rows(env, "SELECT * FROM page_view_daily")).toEqual([]);
    expect(await rows(env, "SELECT * FROM page_viewer_daily")).toEqual([]);
  });

  it("stores nothing when the workspace turned analytics off", async () => {
    await setSettings("ws-default", { pageAnalyticsEnabled: false });
    await recordPageView("alice", "p1", NOW);
    expect(await rows(env, "SELECT * FROM page_view_daily")).toEqual([]);
    expect(await rows(env, "SELECT * FROM page_viewer_daily")).toEqual([]);
  });
});

describe("series", () => {
  it("zero-fills every day of the range, oldest first", () => {
    const days = zeroFilledDays(7, NOW);
    expect(days).toHaveLength(7);
    expect(days[0]).toBe("2026-03-04");
    expect(days[6]).toBe("2026-03-10");
  });

  it("reports totals, unique viewers and a zero-filled series", async () => {
    await recordPageView("alice", "p1", NOW);
    localClear();
    await recordPageView("alice", "p1", new Date(NOW.getTime() - 2 * DAY));
    localClear();
    await recordPageView("bob", "p1", new Date(NOW.getTime() - 2 * DAY));
    localClear();
    await recordPageView("bob", "p1", new Date(NOW.getTime() - 20 * DAY));
    const week = await loadPageAnalytics("p1", "ws-default", 7, NOW);
    expect(week!.totals).toMatchObject({ views: 3, uniqueViewers: 2 });
    expect(week!.daily).toHaveLength(7);
    expect(week!.daily.map((d) => d.views)).toEqual([0, 0, 0, 0, 2, 0, 1]);
    const month = await loadPageAnalytics("p1", "ws-default", 28, NOW);
    expect(month!.totals.views).toBe(4);
    expect(month!.daily).toHaveLength(28);
  });

  it("derives edits, creator and recent editors from activity", async () => {
    const insert = (id: string, actor: string, kind: string, at: string) =>
      env.DB.prepare(
        "INSERT INTO activity (id, actor_id, page_id, kind, payload_json, workspace_id, created_at) VALUES (?, ?, 'p1', ?, '{}', 'ws-default', ?)",
      )
        .bind(id, actor, kind, at)
        .run();
    await insert("a1", "alice", "page.renamed", "2026-03-09T10:00:00.000Z");
    await insert("a2", "bob", "page.icon_changed", "2026-03-10T09:00:00.000Z");
    await insert("a3", "bob", "comment.created", "2026-03-10T10:00:00.000Z");
    const result = await loadPageAnalytics("p1", "ws-default", 7, NOW);
    expect(result!.totals.edits).toBe(2);
    expect(result!.daily.at(-1)!.edits).toBe(1);
    expect(result!.editors.map((e) => e.userId)).toEqual(["bob", "alice"]);
    expect(result!.creator).toMatchObject({ userId: "alice", name: "alice" });
  });

  it("counts editor sessions from interval versions", async () => {
    const version = (id: string, actor: string, at: string, reason = "interval") =>
      env.DB.prepare(
        "INSERT INTO page_versions (id, page_id, snapshot_json, created_by, created_at, reason) VALUES (?, 'p1', '[]', ?, ?, ?)",
      )
        .bind(id, actor, at, reason)
        .run();
    await version("v1", "bob", "2026-03-10T08:00:00.000Z");
    await version("v2", "bob", "2026-03-10T09:00:00.000Z", "manual");
    const result = await loadPageAnalytics("p1", "ws-default", 7, NOW);
    expect(result!.totals.edits).toBe(1);
    expect(result!.editors.map((e) => e.userId)).toEqual(["bob"]);
  });
});

describe("workspace isolation", () => {
  it("never returns another workspace's numbers", async () => {
    await seedWorkspace(env, "ws-other");
    await seedUser(env, "carol", "member", { workspaceId: "ws-other" });
    await seedPage(env, "p-other", { workspaceId: "ws-other", createdBy: "carol" });
    await recordPageView("carol", "p-other", NOW);
    expect(await loadPageAnalytics("p-other", "ws-default", 7, NOW)).toBeNull();
    const own = await loadPageAnalytics("p-other", "ws-other", 7, NOW);
    expect(own!.totals.views).toBe(1);
    expect((await viewRows("p-other"))[0]!.workspace_id).toBe("ws-other");
  });
});

describe("GET /api/pages/:id/analytics", () => {
  it("returns analytics for a member", async () => {
    await recordPageView("alice", "p1");
    signIn("bob");
    const res = await get("p1", 7);
    expect(res.status).toBe(200);
    expect(res.body.range).toBe(7);
    expect(res.body.daily).toHaveLength(7);
    expect(res.body.totals.views).toBe(1);
  });

  it("falls back to 28 days for an unknown range", async () => {
    signIn("bob");
    expect((await get("p1", 5)).body.daily).toHaveLength(28);
  });

  it("rejects signed-out callers", async () => {
    signIn(null);
    expect((await get("p1")).status).toBe(401);
  });

  it("hides the page from members of another workspace", async () => {
    await seedWorkspace(env, "ws-other");
    await seedUser(env, "carol", "member", { workspaceId: "ws-other" });
    signIn("carol");
    expect((await get("p1")).status).toBe(404);
  });

  it("forbids guests", async () => {
    await seedUser(env, "gus", "guest");
    await seedShare(env, "p1", "user", "gus", "view");
    await seedMembership(env, "ws-default", "gus", "guest");
    signIn("gus");
    expect((await get("p1")).status).toBe(403);
  });

  it("reports disabled when the workspace turned analytics off", async () => {
    await setSettings("ws-default", { pageAnalyticsEnabled: false });
    localClear();
    signIn("bob");
    const res = await get("p1");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false });
  });
});

describe("retention", () => {
  const seedOld = async () => {
    for (const day of ["2025-01-01", "2026-03-09"]) {
      await env.DB.prepare(
        "INSERT INTO page_view_daily (page_id, day, workspace_id, views) VALUES ('p1', ?, 'ws-default', 1)",
      )
        .bind(day)
        .run();
      await env.DB.prepare(
        "INSERT INTO page_viewer_daily (page_id, day, user_id, workspace_id) VALUES ('p1', ?, 'alice', 'ws-default')",
      )
        .bind(day)
        .run();
    }
  };

  it("deletes rows older than 180 days from both tables", async () => {
    await seedOld();
    expect(await purgeOldAnalytics(NOW.getTime())).toBe(2);
    expect((await viewRows("p1")).map((r) => r.day)).toEqual(["2026-03-09"]);
    const viewers = await rows<{ day: string }>(env, "SELECT day FROM page_viewer_daily");
    expect(viewers.map((r) => r.day)).toEqual(["2026-03-09"]);
  });

  it("runs in the daily cron", async () => {
    await seedOld();
    const result = await runDailyCron();
    expect(result.analyticsRemoved).toBeGreaterThanOrEqual(2);
    expect((await viewRows("p1")).map((r) => r.day)).not.toContain("2025-01-01");
  });
});
