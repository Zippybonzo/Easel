import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, rows, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { markRead, markUnread, unreadCount } = await import("@/server/db/queries/notifications");

let env: TestEnv;

const add = (id: string, readAt: string | null) =>
  env.DB.prepare(
    `INSERT INTO notifications (id, user_id, workspace_id, kind, payload_json, created_at, read_at)
     VALUES (?, 'kit', 'ws-default', 'mention', '{}', '2026-01-01T00:00:00.000Z', ?)`,
  )
    .bind(id, readAt)
    .run();

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "kit");
});

describe("mark all as read", () => {
  it("reports exactly the notifications it changed, so Undo restores only those", async () => {
    await add("a", null);
    await add("b", "2026-01-02T00:00:00.000Z");
    await add("c", null);
    const marked = await markRead("kit", "ws-default");
    expect([...marked].sort()).toEqual(["a", "c"]);
    expect(await unreadCount("kit", "ws-default")).toBe(0);
    await markUnread("kit", "ws-default", marked);
    const left = await rows<{ id: string; read_at: string | null }>(
      env,
      "SELECT id, read_at FROM notifications ORDER BY id",
    );
    expect(left.map((r) => [r.id, r.read_at === null])).toEqual([
      ["a", true],
      ["b", false],
      ["c", true],
    ]);
  });

  it("an explicit list returns nothing and touches only those", async () => {
    await add("a", null);
    await add("c", null);
    expect(await markRead("kit", "ws-default", ["a"])).toEqual([]);
    expect(await unreadCount("kit", "ws-default")).toBe(1);
  });
});
