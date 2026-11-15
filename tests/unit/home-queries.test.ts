import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { jumpBackIn, needsYou } = await import("@/server/db/queries/home");

let env: TestEnv;
const user = (id: string) => ({ id }) as any;

// Monday 16 November 2026, 09:00 UTC.
const NOW = new Date("2026-11-16T09:00:00.000Z");
const TODAY = "2026-11-16";
const opts = {
  now: NOW,
  today: TODAY,
  zone: "UTC",
  dayEnd: "2026-11-17T00:00:00.000Z",
  inboxHref: "/w/easel/inbox",
  home: "/w/easel",
};
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);

async function exec(sql: string, params: unknown[] = []) {
  await env.DB.prepare(sql)
    .bind(...params)
    .run();
}

async function visit(userId: string, pageId: string, visitedAt: string, days: string[]) {
  await exec("INSERT OR REPLACE INTO page_visits (user_id, page_id, visited_at) VALUES (?, ?, ?)", [
    userId,
    pageId,
    visitedAt,
  ]);
  for (const day of days)
    await exec(
      "INSERT INTO page_viewer_daily (page_id, day, user_id, workspace_id) VALUES (?, ?, ?, 'ws-default')",
      [pageId, day, userId],
    );
}

async function notify(
  id: string,
  userId: string,
  kind: string,
  pageId: string | null,
  extra: {
    actor?: string;
    payload?: unknown;
    readAt?: string | null;
    at?: string;
    ws?: string;
  } = {},
) {
  await exec(
    "INSERT INTO notifications (id, user_id, kind, payload_json, page_id, actor_id, read_at, workspace_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      id,
      userId,
      kind,
      JSON.stringify(extra.payload ?? {}),
      pageId,
      extra.actor ?? null,
      extra.readAt ?? null,
      extra.ws ?? "ws-default",
      extra.at ?? "2026-11-16T08:00:00.000Z",
    ],
  );
}

/** A Tasks database in the open teamspace: Due (date), Owner (person), Status, Done. */
async function seedTasks() {
  await seedPage(env, "tasks", { teamspaceId: "ts", kind: "database", title: "Tasks" });
  await exec(
    "INSERT INTO databases (page_id, title_property_id, created_at, updated_at) VALUES ('tasks', 'title', '2026', '2026')",
  );
  for (const [id, name, type] of [
    ["due", "Due", "date"],
    ["owner", "Owner", "person"],
    ["status", "Status", "status"],
    ["done", "Done", "checkbox"],
  ])
    await exec(
      "INSERT INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES (?, 'tasks', ?, ?, '{}', '2026', '2026')",
      [id, name, type],
    );
  for (const [id, name, group] of [
    ["opt-todo", "Not started", "todo"],
    ["opt-done", "Done", "complete"],
  ])
    await exec(
      `INSERT INTO select_options (id, property_id, name, "group", created_at, updated_at) VALUES (?, 'status', ?, ?, '2026', '2026')`,
      [id, name, group],
    );
}

async function task(
  id: string,
  due: string,
  owners: string[],
  extra: { status?: string; done?: boolean; end?: string; teamspace?: string } = {},
) {
  await seedPage(env, id, {
    parentType: "database",
    parentId: "tasks",
    databaseId: "tasks",
    teamspaceId: extra.teamspace ?? "ts",
    title: id,
  });
  await exec(
    "INSERT INTO property_values (page_id, property_id, value_json, value_date, value_date_end, updated_at) VALUES (?, 'due', ?, ?, ?, '2026')",
    [id, JSON.stringify({ start: due }), due, extra.end ?? null],
  );
  await exec(
    "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES (?, 'owner', ?, '2026')",
    [id, JSON.stringify(owners)],
  );
  if (extra.status)
    await exec(
      "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES (?, 'status', ?, '2026')",
      [id, JSON.stringify(extra.status)],
    );
  if (extra.done !== undefined)
    await exec(
      "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES (?, 'done', ?, '2026')",
      [id, JSON.stringify(extra.done)],
    );
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "thomas", "owner");
  await seedUser(env, "ada", "admin");
  await seedUser(env, "kit");
  await seedTeamspace(env, "ts");
  await seedTeamspace(env, "ts-private", { access: "private", members: { ada: "owner" } });
  await seedPage(env, "standup", { teamspaceId: "ts", title: "Stand-up" });
  await seedPage(env, "roadmap", { teamspaceId: "ts", title: "Roadmap" });
  // Ada's own private page: nobody else can open it.
  await seedPage(env, "secret", { createdBy: "ada", title: "Secret" });
});

describe("Jump back in", () => {
  it("ranks by frecency with the weekday habit, and only pages the viewer can open", async () => {
    await visit("thomas", "standup", `${daysAgo(7)}T09:00:00.000Z`, [
      daysAgo(7),
      daysAgo(14),
      daysAgo(21),
    ]);
    await visit("thomas", "roadmap", `${daysAgo(1)}T15:00:00.000Z`, [daysAgo(1)]);
    // Visited before losing access: not listed.
    await visit("thomas", "secret", "2026-11-16T08:59:00.000Z", [TODAY]);
    // Someone else's visits don't count for Thomas.
    await visit("kit", "roadmap", "2026-11-16T08:00:00.000Z", [daysAgo(2), daysAgo(3)]);
    const pages = await jumpBackIn(user("thomas"), "ws-default", NOW);
    expect(pages.map((p) => p.id)).toEqual(["standup", "roadmap"]);
    expect(pages[0]!.weekdayHabit).toBe(3);
    expect(pages[1]!.days).toEqual([daysAgo(1)]);
  });

  it("stays in its workspace", async () => {
    await seedWorkspace(env, "ws-other");
    await seedPage(env, "elsewhere", { workspaceId: "ws-other", createdBy: "thomas" });
    await visit("thomas", "elsewhere", "2026-11-16T08:00:00.000Z", []);
    expect(await jumpBackIn(user("thomas"), "ws-default", NOW)).toEqual([]);
  });
});

describe("Needs you", () => {
  it("lists rows assigned to you that are due today or overdue, not done ones", async () => {
    await seedTasks();
    await task("due-today", "2026-11-16T00:00:00.000Z", ["thomas"]);
    await task("overdue", "2026-11-12T00:00:00.000Z", ["thomas", "ada"]);
    await task("long-overdue", "2026-10-20T00:00:00.000Z", ["thomas"]);
    await task("tomorrow", "2026-11-17T00:00:00.000Z", ["thomas"]);
    await task("adas", "2026-11-16T00:00:00.000Z", ["ada"]);
    await task("finished", "2026-11-16T00:00:00.000Z", ["thomas"], { status: "opt-done" });
    await task("in-progress", "2026-11-16T00:00:00.000Z", ["thomas"], { status: "opt-todo" });
    await task("ticked", "2026-11-15T00:00:00.000Z", ["thomas"], { done: true });
    await task("unticked", "2026-11-15T00:00:00.000Z", ["thomas"], { done: false });
    await task("range", "2026-11-10T00:00:00.000Z", ["thomas"], {
      end: "2026-11-16T00:00:00.000Z",
    });
    const items = await needsYou(user("thomas"), "ws-default", opts);
    const due = items.filter((i) => i.group === "due");
    expect(due.map((i) => [i.pageId, i.due!.state])).toEqual([
      ["range", "today"],
      ["due-today", "today"],
      ["in-progress", "today"],
      ["unticked", "overdue"],
      ["overdue", "overdue"],
    ]);
    expect(due[0]!.due!.database).toBe("Tasks");
    expect(due[0]!.due!.propertyName).toBe("Due");
  });

  it("groups unread mentions and replies by page, newest first", async () => {
    await notify("n1", "thomas", "mention", "roadmap", {
      actor: "ada",
      at: "2026-11-16T07:00:00.000Z",
      payload: { snippet: "first" },
    });
    await notify("n2", "thomas", "comment_reply", "roadmap", {
      actor: "kit",
      at: "2026-11-16T08:00:00.000Z",
      payload: { snippet: "latest", commentId: "c9" },
    });
    await notify("n3", "thomas", "mention", "standup", { actor: "ada", readAt: "2026-11-16" });
    await notify("n4", "thomas", "mention", "secret", { actor: "ada" });
    await notify("n5", "thomas", "some_future_kind", "roadmap", { actor: "ada" });
    await notify("n6", "thomas", "mention", "roadmap", { actor: "ada", ws: "ws-other" });
    const items = await needsYou(user("thomas"), "ws-default", opts);
    expect(items).toHaveLength(1);
    const [row] = items;
    expect(row!.group).toBe("mention");
    expect(row!.notificationIds.sort()).toEqual(["n1", "n2"]);
    expect(row!.actors).toEqual(["kit", "ada"]);
    expect(row!.snippet).toBe("latest");
    expect(row!.href).toBe("/roadmap#comment-c9");
  });

  it("lists pending access requests the viewer can still approve", async () => {
    for (const [id, page, who, status] of [
      ["req-1", "roadmap", "kit", "pending"],
      ["req-2", "standup", "kit", "granted"],
      ["req-3", "secret", "kit", "pending"],
    ])
      await exec(
        "INSERT INTO access_requests (id, page_id, user_id, message, status, created_at, updated_at) VALUES (?, ?, ?, 'please', ?, '2026', '2026')",
        [id, page, who, status],
      );
    await notify("a1", "thomas", "access_request", "roadmap", {
      actor: "kit",
      payload: { requestId: "req-1" },
      readAt: "2026-11-15T09:00:00.000Z",
    });
    await notify("a2", "thomas", "access_request", "standup", {
      actor: "kit",
      payload: { requestId: "req-2" },
    });
    // Thomas can't open Ada's private page, so it isn't his to answer.
    await notify("a3", "thomas", "access_request", "secret", {
      actor: "kit",
      payload: { requestId: "req-3" },
    });
    const items = await needsYou(user("thomas"), "ws-default", opts);
    expect(items.map((i) => i.key)).toEqual(["access:req-1"]);
    expect(items[0]!.request).toEqual({ id: "req-1", name: "kit", guest: false });
    expect(items[0]!.snippet).toBe("please");
    // Read more than a week ago: it has had its chance on Home.
    await exec("UPDATE notifications SET read_at = '2026-11-01T00:00:00.000Z' WHERE id = 'a1'");
    expect(await needsYou(user("thomas"), "ws-default", opts)).toEqual([]);
  });

  it("lists unanswered requests to join a teamspace", async () => {
    await notify("j1", "thomas", "access_request", null, {
      actor: "kit",
      payload: { teamspaceId: "ts-private" },
    });
    let items = await needsYou(user("thomas"), "ws-default", opts);
    expect(items.map((i) => [i.key, i.title, i.href])).toEqual([
      ["join:ts-private:kit", "ts-private", "/w/easel/inbox"],
    ]);
    await exec(
      "INSERT INTO teamspace_members (teamspace_id, user_id, role, created_at, updated_at) VALUES ('ts-private', 'kit', 'editor', '2026', '2026')",
    );
    items = await needsYou(user("thomas"), "ws-default", opts);
    expect(items).toEqual([]);
  });

  it("lists unread reminders and inline reminders still to come today", async () => {
    await notify("r1", "thomas", "date_reminder", "standup");
    await exec(
      "INSERT INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id) VALUES ('roadmap', 'b', 'k1', 'thomas', '2026-11-16T15:00:00.000Z', 'ws-default')",
    );
    await exec(
      "INSERT INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id) VALUES ('roadmap', 'b', 'k2', 'thomas', '2026-11-17T15:00:00.000Z', 'ws-default')",
    );
    await exec(
      "INSERT INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id) VALUES ('standup', 'b', 'k3', 'kit', '2026-11-16T15:00:00.000Z', 'ws-default')",
    );
    const items = await needsYou(user("thomas"), "ws-default", opts);
    expect(items.map((i) => [i.key, i.remindAt ?? null])).toEqual([
      ["reminder:standup", null],
      ["reminder:roadmap", "2026-11-16T15:00:00.000Z"],
    ]);
  });

  it("is empty for someone with nothing waiting", async () => {
    expect(await needsYou(user("kit"), "ws-default", opts)).toEqual([]);
    expect(await jumpBackIn(user("kit"), "ws-default", NOW)).toEqual([]);
  });
});

describe("shares", () => {
  it("lists a shared row due today for a member outside its teamspace", async () => {
    await seedTasks();
    await exec("UPDATE teamspaces SET access = 'private' WHERE id = 'ts'");
    await task("shared-task", "2026-11-16T00:00:00.000Z", ["kit"]);
    expect((await needsYou(user("kit"), "ws-default", opts)).map((i) => i.pageId)).toEqual([]);
    await seedShare(env, "shared-task", "user", "kit", "view");
    const { localClear } = await import("@/server/cache/local");
    const { bumpPermissionVersion } = await import("@/server/permissions");
    await bumpPermissionVersion();
    localClear();
    expect((await needsYou(user("kit"), "ws-default", opts)).map((i) => i.pageId)).toEqual([
      "shared-task",
    ]);
  });
});
