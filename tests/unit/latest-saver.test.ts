import { latestSaver } from "@/ui/app/latest-saver";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("latestSaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends only the last value once typing pauses", async () => {
    const sent: string[] = [];
    const saver = latestSaver<string>(async (v) => void sent.push(v), 500);
    saver.set("a");
    saver.set("ab");
    await vi.advanceTimersByTimeAsync(400);
    saver.set("abc");
    await vi.advanceTimersByTimeAsync(499);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual(["abc"]);
  });

  it("flush sends a waiting value at once, and nothing when there is none", async () => {
    const send = vi.fn(async () => {});
    const saver = latestSaver<string>(send, 500);
    await saver.flush();
    expect(send).not.toHaveBeenCalled();
    saver.set("x");
    expect(saver.pending()).toBe(true);
    await saver.flush(true);
    expect(send).toHaveBeenCalledWith("x", { keepalive: true });
    expect(saver.pending()).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps requests in order even when an earlier one is slow", async () => {
    const done: string[] = [];
    const saver = latestSaver<string>(
      (v) =>
        new Promise<void>((resolve) =>
          setTimeout(
            () => {
              done.push(v);
              resolve();
            },
            v === "first" ? 2000 : 10,
          ),
        ),
      100,
    );
    saver.set("first");
    await vi.advanceTimersByTimeAsync(100);
    saver.set("second");
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).toEqual(["first", "second"]);
  });

  it("reports a failed save and keeps going", async () => {
    const onError = vi.fn();
    const sent: string[] = [];
    const saver = latestSaver<string>(
      async (v) => {
        if (v === "bad") throw new Error("nope");
        sent.push(v);
      },
      10,
      onError,
    );
    saver.set("bad");
    await vi.advanceTimersByTimeAsync(10);
    saver.set("good");
    await vi.advanceTimersByTimeAsync(10);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(["good"]);
  });

  it("cancel drops a waiting value", async () => {
    const send = vi.fn(async () => {});
    const saver = latestSaver<string>(send, 10);
    saver.set("x");
    saver.cancel();
    await vi.advanceTimersByTimeAsync(50);
    expect(send).not.toHaveBeenCalled();
  });
});
