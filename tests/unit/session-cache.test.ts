import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv, seedUser } from "./support/harness";

const { createSession, readSession } = await import("@/server/auth/session");

let env: TestEnv;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  env = installTestEnv();
  await seedUser(env, "u1", "member");
});

afterEach(() => vi.useRealTimers());

describe("session read cache", () => {
  it("re-reads KV every minute per isolate even under steady traffic", async () => {
    const { id } = await createSession("u1", {});
    const kvGet = vi.spyOn(env.SESSIONS, "get");
    for (let i = 0; i < 9; i++) {
      expect((await readSession(id))?.user.id).toBe("u1");
      vi.advanceTimersByTime(20_000);
    }
    expect(kvGet.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(kvGet.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("drops a session signed out in another isolate within a minute", async () => {
    const { id } = await createSession("u1", {});
    expect(await readSession(id)).not.toBeNull();
    await env.SESSIONS.delete(`sess2:${id}`);
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(20_000);
      await readSession(id);
    }
    expect(await readSession(id)).toBeNull();
  });
});
