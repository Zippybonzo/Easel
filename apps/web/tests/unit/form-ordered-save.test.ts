import { createOrderedSaver } from "@/forms/ordered-save";
import { describe, expect, it, vi } from "vitest";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("createOrderedSaver", () => {
  it("never overlaps requests and the newest document is sent last", async () => {
    vi.useFakeTimers();
    const gates: ReturnType<typeof deferred>[] = [];
    const sent: string[] = [];
    let inflight = 0;
    let maxInflight = 0;
    const saver = createOrderedSaver<string>(async (v) => {
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      sent.push(v);
      const g = deferred();
      gates.push(g);
      await g.promise;
      inflight--;
    }, 100);

    saver.save("a");
    await vi.advanceTimersByTimeAsync(100);
    saver.save("b");
    await vi.advanceTimersByTimeAsync(100);
    saver.save("c");
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual(["a"]); // b and c wait behind the slow first request
    gates[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["a", "c"]); // only the latest follows
    gates[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(maxInflight).toBe(1);
    vi.useRealTimers();
  });

  it("keeps going after a failure and reports it", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const send = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(undefined);
    const saver = createOrderedSaver<number>(send, 50, onError);
    saver.save(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(onError).toHaveBeenCalledTimes(1);
    saver.save(2);
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenLastCalledWith(2);
    vi.useRealTimers();
  });

  it("flush sends the waiting edit immediately", async () => {
    vi.useFakeTimers();
    const send = vi.fn().mockResolvedValue(undefined);
    const saver = createOrderedSaver<string>(send, 800);
    saver.save("draft");
    await saver.flush();
    expect(send).toHaveBeenCalledWith("draft");
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
