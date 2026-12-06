import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WORKSPACE, type TestEnv, installTestEnv, seedUser } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { setEnvOverride } = await import("@/server/cf");
const { visibleUpdates } = await import("@/server/db/queries/updates");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  // Five entries made in the very same instant, then one older.
  for (const id of ["e1", "e2", "e3", "e4", "e5"])
    await env.DB.prepare(
      "INSERT INTO activity (id, workspace_id, actor_id, kind, created_at) VALUES (?, ?, 'ann', 'member.joined', '2026-11-13T10:00:00.000Z')",
    )
      .bind(id, DEFAULT_WORKSPACE)
      .run();
  await env.DB.prepare(
    "INSERT INTO activity (id, workspace_id, actor_id, kind, created_at) VALUES ('old', ?, 'ann', 'member.joined', '2026-11-12T10:00:00.000Z')",
  )
    .bind(DEFAULT_WORKSPACE)
    .run();
});

afterEach(() => setEnvOverride(null));

describe("updates paging", () => {
  it("never skips entries made in the same instant at a page boundary", async () => {
    const ctx = {
      user: { id: "ann" } as any,
      workspace: { id: DEFAULT_WORKSPACE, settingsJson: null },
      role: "owner" as const,
    };
    const seen: string[] = [];
    let before: string | null = null;
    for (let pages = 0; pages < 10; pages++) {
      const page = await visibleUpdates(ctx, { limit: 2, before });
      seen.push(...page.entries.map((e) => e.id));
      before = page.nextBefore;
      if (!before) break;
    }
    expect([...seen].sort()).toEqual(["e1", "e2", "e3", "e4", "e5", "old"]);
    expect(new Set(seen).size).toBe(6);
  });
});
