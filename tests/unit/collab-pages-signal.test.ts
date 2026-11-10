import { createFlushScheduler, createSignalReducer } from "@/collab/pages-signal";
import { PAGES_CHANGED_MAX_IDS, createChangeBuffer } from "@/server/collab/pages-changed";
import { describe, expect, it } from "vitest";

describe("sidebar changed-signal reducer", () => {
  it("folds bursts into one batch and starts clean", () => {
    const r = createSignalReducer();
    expect(r.pending).toBe(false);
    r.add({ ids: ["a"], parents: ["p"] });
    r.add({ ids: ["a", "b"], parents: ["p", "q"] });
    expect(r.pending).toBe(true);
    expect(r.take()).toEqual({ ids: ["a", "b"], parents: ["p", "q"], all: false });
    expect(r.pending).toBe(false);
    r.add({ all: true });
    expect(r.take().all).toBe(true);
  });
});

describe("createFlushScheduler", () => {
  const fake = () => {
    let now = 0;
    let next = 1;
    const timers = new Map<number, { at: number; fn: () => void }>();
    return {
      timers: {
        set: (fn: () => void, ms: number) => {
          timers.set(next, { at: now + ms, fn });
          return next++;
        },
        clear: (h: unknown) => void timers.delete(h as number),
        now: () => now,
      },
      advance(ms: number) {
        const end = now + ms;
        for (;;) {
          const due = [...timers.entries()]
            .filter(([, t]) => t.at <= end)
            .sort((a, b) => a[1].at - b[1].at)[0];
          if (!due) break;
          now = due[1].at;
          timers.delete(due[0]);
          due[1].fn();
        }
        now = end;
      },
    };
  };

  it("waits for quiet, then flushes once", () => {
    const clock = fake();
    let flushed = 0;
    const s = createFlushScheduler(() => flushed++, 300, 1500, clock.timers);
    s.poke();
    clock.advance(200);
    s.poke();
    clock.advance(200);
    expect(flushed).toBe(0);
    clock.advance(200);
    expect(flushed).toBe(1);
  });

  it("flushes a continuous burst at the ceiling", () => {
    const clock = fake();
    let flushed = 0;
    const s = createFlushScheduler(() => flushed++, 300, 1000, clock.timers);
    for (let t = 0; t < 2000; t += 100) {
      s.poke();
      clock.advance(100);
    }
    expect(flushed).toBeGreaterThanOrEqual(1);
  });
});

describe("server change buffer", () => {
  it("merges per workspace and collapses a flood into 'all'", () => {
    const b = createChangeBuffer();
    b.add("ws1", ["a"], ["p"]);
    b.add("ws1", ["b"], [null, "p"]);
    b.add("ws2", ["z"], []);
    const out = b.drain();
    expect(out.get("ws1")).toEqual({ ids: ["a", "b"], parents: ["p"], all: false });
    expect(out.get("ws2")?.ids).toEqual(["z"]);
    expect(b.size).toBe(0);
    b.add(
      "ws1",
      Array.from({ length: PAGES_CHANGED_MAX_IDS + 1 }, (_, i) => `p${i}`),
      [],
    );
    expect(b.drain().get("ws1")).toEqual({ ids: [], parents: [], all: true });
  });
});
