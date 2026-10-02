import { afterEach, describe, expect, it, vi } from "vitest";

async function freshCopy() {
  vi.resetModules();
  return import("@/server/cache/local");
}

describe("isolate-local cache", () => {
  afterEach(async () => (await import("@/server/cache/local")).localClear());

  it("is one store per isolate, shared by every bundled copy of the module", async () => {
    const worker = await freshCopy();
    const next = await freshCopy();
    expect(worker).not.toBe(next);

    worker.localSet("perm:u1:p1", "edit", 30_000);
    expect(next.localGet("perm:u1:p1")).toBe("edit");

    next.localDeletePrefix("perm:u1:");
    expect(worker.localGet("perm:u1:p1")).toBeUndefined();
  });

  it("single-flights a read across copies", async () => {
    const worker = await freshCopy();
    const next = await freshCopy();
    let calls = 0;
    const load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return "ws-1";
    };
    const [a, b] = await Promise.all([
      worker.localCached("pws:p1", 60_000, load),
      next.localCached("pws:p1", 60_000, load),
    ]);
    expect([a, b]).toEqual(["ws-1", "ws-1"]);
    expect(calls).toBe(1);
  });

  it("still expires entries", async () => {
    vi.useFakeTimers();
    try {
      const cache = await freshCopy();
      cache.localSet("k", 1, 1_000);
      vi.advanceTimersByTime(1_001);
      expect(cache.localGet("k")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
