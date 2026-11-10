import {
  FADE_AFTER_MS,
  FADE_OVER_MS,
  SNAP_DISTANCE,
  createSmoother,
  cursorOpacity,
  smoothStep,
} from "@/collab/smoothing";
import { describe, expect, it } from "vitest";

describe("smoothStep", () => {
  it("moves toward the target without overshooting", () => {
    let pos = { x: 0, y: 0 };
    for (let i = 0; i < 30; i++) {
      const next = smoothStep(pos, { x: 100, y: 40 }, 16);
      expect(next.x).toBeGreaterThanOrEqual(pos.x);
      expect(next.x).toBeLessThanOrEqual(100);
      pos = next;
    }
    expect(pos.x).toBeGreaterThan(95);
  });

  it("is about 90% there after 150ms regardless of frame rate", () => {
    const at = (frame: number) => {
      let pos = { x: 0, y: 0 };
      for (let t = 0; t < 150; t += frame) pos = smoothStep(pos, { x: 100, y: 0 }, frame);
      return pos.x;
    };
    expect(at(16)).toBeGreaterThan(88);
    expect(Math.abs(at(8) - at(32))).toBeLessThan(2);
  });

  it("snaps on a large jump and holds still with no time elapsed", () => {
    expect(smoothStep({ x: 0, y: 0 }, { x: SNAP_DISTANCE + 10, y: 0 }, 16)).toEqual({
      x: SNAP_DISTANCE + 10,
      y: 0,
    });
    const here = { x: 5, y: 5 };
    expect(smoothStep(here, { x: 50, y: 50 }, 0)).toBe(here);
  });
});

describe("cursorOpacity", () => {
  it("fades out after inactivity", () => {
    expect(cursorOpacity(0)).toBe(1);
    expect(cursorOpacity(FADE_AFTER_MS)).toBe(1);
    expect(cursorOpacity(FADE_AFTER_MS + FADE_OVER_MS / 2)).toBeCloseTo(0.5);
    expect(cursorOpacity(FADE_AFTER_MS + FADE_OVER_MS)).toBe(0);
  });
});

describe("createSmoother", () => {
  it("places a new peer at its target, glides on later samples, and settles", () => {
    const s = createSmoother();
    s.setTarget(1, { x: 10, y: 10 }, 0);
    expect(s.tick(0).get(1)).toMatchObject({ x: 10, y: 10, settled: true });
    s.setTarget(1, { x: 110, y: 10 }, 100);
    const first = s.tick(116).get(1)!;
    expect(first.x).toBeGreaterThan(10);
    expect(first.x).toBeLessThan(110);
    expect(first.settled).toBe(false);
    let last = first;
    for (let t = 132; t < 600; t += 16) last = s.tick(t).get(1)!;
    expect(last).toMatchObject({ x: 110, settled: true });
  });

  it("fades a still cursor and forgets peers that left", () => {
    const s = createSmoother();
    s.setTarget(1, { x: 0, y: 0 }, 0);
    s.setTarget(2, { x: 0, y: 0 }, 0);
    expect(s.nextFadeIn(0)).toBe(FADE_AFTER_MS);
    expect(s.tick(FADE_AFTER_MS + FADE_OVER_MS + 1).get(1)!.opacity).toBe(0);
    s.retain(new Set([2]));
    expect(s.size).toBe(1);
    s.setTarget(2, null, 0);
    expect(s.size).toBe(0);
  });
});
