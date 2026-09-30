import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { upcomingPages, visiblePageTitle, pageChromeState, onlyVisible, toggleFavorite } =
  await import("@/server/db/queries/pages");
const { GET: recent } = await import("@app/api/pages/recent/route");
const { GET: breadcrumbs } = await import("@app/api/pages/[pageId]/breadcrumbs/route");
const { greetingFor } = await import("@app/(workspace)/w/[slug]/home-greeting");

let env: TestEnv;
const user = (id: string, role: "owner" | "admin" | "member" | "guest" = "member") =>
  ({ id, role }) as any;

async function datedRow(pageId: string, date: string, parent: Record<string, unknown>) {
  await seedPage(env, pageId, parent as any);
  await env.DB.prepare(
    "INSERT OR IGNORE INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES ('prop-due', 'db', 'Due', 'date', '{}', '2026', '2026')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO property_values (page_id, property_id, value_json, value_date, updated_at) VALUES (?, 'prop-due', ?, ?, '2026')",
  )
    .bind(pageId, JSON.stringify({ start: date }), date)
    .run();
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
});

describe("home upcoming", () => {
  it("lists only dated pages the viewer can open", async () => {
    await datedRow("team-task", "2026-03-02T09:00:00.000Z", { teamspaceId: "ts-open" });
    await datedRow("alice-task", "2026-03-01T09:00:00.000Z", {
      createdBy: "alice",
      title: "Alice secret deadline",
    });
    const forBob = await upcomingPages(
      user("bob"),
      "2026-03-01T00:00:00.000Z",
      "2026-03-10T00:00:00.000Z",
    );
    expect(forBob.map((r) => r.id)).toEqual(["team-task"]);
    const forAlice = await upcomingPages(
      user("alice"),
      "2026-03-01T00:00:00.000Z",
      "2026-03-10T00:00:00.000Z",
    );
    expect(forAlice.map((r) => r.id)).toEqual(["alice-task", "team-task"]);
  });

  it("still fills the list when the earliest rows are hidden", async () => {
    for (let i = 0; i < 12; i++)
      await datedRow(`hidden-${i}`, `2026-03-01T0${i % 10}:00:00.000Z`, { createdBy: "alice" });
    for (let i = 0; i < 3; i++)
      await datedRow(`seen-${i}`, `2026-03-05T0${i}:00:00.000Z`, { teamspaceId: "ts-open" });
    const rows = await upcomingPages(
      user("bob"),
      "2026-03-01T00:00:00.000Z",
      "2026-03-10T00:00:00.000Z",
    );
    expect(rows.map((r) => r.id)).toEqual(["seen-0", "seen-1", "seen-2"]);
  });

  it("keeps looking past a long run of hidden rows", async () => {
    for (let i = 0; i < 200; i++)
      await datedRow(`hr-${i}`, `2026-03-01T${String(i % 24).padStart(2, "0")}:00:00.000Z`, {
        createdBy: "alice",
      });
    await datedRow("bob-task", "2026-03-02T09:00:00.000Z", { teamspaceId: "ts-open" });
    const rows = await upcomingPages(
      user("bob"),
      "2026-03-01T00:00:00.000Z",
      "2026-03-10T00:00:00.000Z",
    );
    expect(rows.map((r) => r.id)).toEqual(["bob-task"]);
  });
});

describe("page metadata", () => {
  it("only reveals a title to viewers who can open the page", async () => {
    await seedPage(env, "alice-private", { createdBy: "alice", title: "Alice diary" });
    expect(await visiblePageTitle(user("alice"), "alice-private")).toBe("Alice diary");
    expect(await visiblePageTitle(user("bob"), "alice-private")).toBeNull();
    expect(await visiblePageTitle(null, "alice-private")).toBeNull();
    expect(await visiblePageTitle(user("bob"), "missing")).toBeNull();
  });

  it("reveals a published page's title to signed-out visitors", async () => {
    await seedPage(env, "published", { createdBy: "alice", title: "Launch notes" });
    await seedShare(env, "published", "public", "", "view");
    expect(await visiblePageTitle(null, "published")).toBe("Launch notes");
  });
});

describe("page chrome state", () => {
  it("scopes the favourite star to the viewer", async () => {
    await seedPage(env, "team-page", { teamspaceId: "ts-open" });
    await toggleFavorite("alice", "team-page");
    expect((await pageChromeState("alice", "team-page")).favorite).toBe(true);
    expect((await pageChromeState("bob", "team-page")).favorite).toBe(false);
    expect((await pageChromeState(null, "team-page")).favorite).toBe(false);
  });

  it("reports published state and open comment threads", async () => {
    await seedPage(env, "team-page", { teamspaceId: "ts-open" });
    await env.DB.prepare(
      "INSERT INTO published_pages (page_id, slug, published_at, workspace_id) VALUES ('team-page', 'team', '2026', 'ws-default')",
    ).run();
    for (const [id, thread, resolved] of [
      ["c1", "t1", 0],
      ["c2", "t1", 0],
      ["c3", "t2", 0],
      ["c4", "t3", 1],
    ] as const)
      await env.DB.prepare(
        "INSERT INTO comments (id, page_id, thread_id, author_id, body_json, resolved, created_at, updated_at) VALUES (?, 'team-page', ?, 'alice', '[]', ?, '2026', '2026')",
      )
        .bind(id, thread, resolved)
        .run();
    expect(await pageChromeState("bob", "team-page")).toEqual({
      favorite: false,
      published: true,
      openThreads: 2,
    });
  });
});

describe("recent pages and breadcrumbs", () => {
  it("drops recently visited pages the viewer has lost access to", async () => {
    await seedPage(env, "team-page", { teamspaceId: "ts-open" });
    await seedPage(env, "alice-private", { createdBy: "alice" });
    for (const pageId of ["team-page", "alice-private"])
      await env.DB.prepare(
        "INSERT INTO page_visits (user_id, page_id, visited_at) VALUES ('bob', ?, '2026')",
      )
        .bind(pageId)
        .run();
    signIn("bob");
    const { body } = await call(recent);
    expect(body.map((r: any) => r.id)).toEqual(["team-page"]);
  });

  it("hides ancestors the viewer cannot open", async () => {
    await seedPage(env, "root", { createdBy: "alice", title: "Alice private root" });
    await seedPage(env, "child", { parentType: "page", parentId: "root", title: "Shared child" });
    await seedShare(env, "child", "user", "bob", "view");
    signIn("bob");
    const { status, body } = await call(breadcrumbs, { params: { pageId: "child" } });
    expect(status).toBe(200);
    expect(body.ancestors).toEqual([]);
    expect(await onlyVisible(user("bob"), [{ id: "root" }, { id: "child" }])).toEqual([
      { id: "child" },
    ]);
  });
});

describe("greeting", () => {
  it("follows the local hour", () => {
    expect(greetingFor(3)).toBe("Good evening");
    expect(greetingFor(9)).toBe("Good morning");
    expect(greetingFor(14)).toBe("Good afternoon");
    expect(greetingFor(20)).toBe("Good evening");
  });
});
