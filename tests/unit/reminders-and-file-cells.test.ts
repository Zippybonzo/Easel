import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, rows, seedPage, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { sendDueReminders } = await import("@/server/cron");

let env: TestEnv;

async function datedRow(
  pageId: string,
  start: Date,
  reminder: { unit: string; amount: number } | null,
) {
  await seedPage(env, pageId, { createdBy: "alice" });
  await env.DB.prepare(
    "INSERT OR IGNORE INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES ('due', 'db', 'Due', 'date', '{}', '2026', '2026')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO property_values (page_id, property_id, value_json, value_date, updated_at) VALUES (?, 'due', ?, ?, '2026')",
  )
    .bind(pageId, JSON.stringify({ start: start.toISOString(), reminder }), start.toISOString())
    .run();
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
});

describe("date reminders", () => {
  it("fire a day ahead for a 'one day before' reminder", async () => {
    await datedRow("tomorrow", new Date(Date.now() + 86_400_000), { unit: "day", amount: 1 });
    expect(await sendDueReminders()).toBe(1);
    expect(await rows(env, "SELECT user_id, kind FROM notifications")).toEqual([
      { user_id: "alice", kind: "date_reminder" },
    ]);
  });

  it("fire a week ahead for a 'one week before' reminder, once", async () => {
    await datedRow("next-week", new Date(Date.now() + 7 * 86_400_000), { unit: "week", amount: 1 });
    expect(await sendDueReminders()).toBe(1);
    expect(await sendDueReminders()).toBe(0);
  });

  it("stay quiet before the reminder is due and for dates without one", async () => {
    await datedRow("later", new Date(Date.now() + 3 * 86_400_000), { unit: "day", amount: 1 });
    await datedRow("plain", new Date(Date.now() + 30 * 60_000), null);
    expect(await sendDueReminders()).toBe(0);
  });
});

describe("file cells", () => {
  it("never store a file from another workspace, even on internal writes", async () => {
    const { seedWorkspace } = await import("./support/harness");
    const { setPropertyValues } = await import("@/server/db/queries/values");
    await seedWorkspace(env, "ws-b");
    await seedPage(env, "db", { kind: "database", createdBy: "alice" });
    await seedPage(env, "row", {
      parentType: "database",
      parentId: "db",
      databaseId: "db",
      createdBy: "alice",
    });
    await env.DB.prepare(
      "INSERT INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES ('att', 'db', 'Files', 'files', '{}', '2026', '2026')",
    ).run();
    for (const [id, ws] of [
      ["file-a", "ws-default"],
      ["file-b", "ws-b"],
    ])
      await env.DB.prepare(
        "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, workspace_id, created_at, updated_at) VALUES (?, ?, 'f.png', 'image/png', 3, 'x', 'alice', 'ready', ?, '2026', '2026')",
      )
        .bind(id, `k-${id}`, ws)
        .run();
    await setPropertyValues("row", "db", { att: ["file-a", "file-b"] }, "alice");
    expect(
      await rows(
        env,
        "SELECT value_json FROM property_values WHERE page_id = 'row' AND property_id = 'att'",
      ),
    ).toEqual([{ value_json: JSON.stringify(["file-a"]) }]);
  });
});
