import {
  CLOCK_PRESETS,
  afterMove,
  canMate,
  flagged,
  formatClock,
  isLow,
  presetOfClock,
  remainingMs,
  startClock,
} from "@/lib/chess/clock";
import { describe, expect, it } from "vitest";

const fischer = CLOCK_PRESETS["15+10"];
const daily = CLOCK_PRESETS["3d"];

describe("clock math", () => {
  it("starts white's clock running with full banks", () => {
    expect(startClock(fischer, 1000)).toEqual({
      whiteMs: 900_000,
      blackMs: 900_000,
      turnStartedAt: 1000,
      deadlineAt: 901_000,
    });
    expect(startClock(null, 1000).deadlineAt).toBeNull();
    expect(startClock(daily, 0)).toMatchObject({ whiteMs: null, deadlineAt: 259_200_000 });
  });

  it("charges the mover, adds the increment and starts the other side", () => {
    const s0 = startClock(fischer, 0);
    const s1 = afterMove(fischer, s0, "white", 5000);
    expect(s1.whiteMs).toBe(900_000 - 5000 + 10_000);
    expect(s1.blackMs).toBe(900_000);
    expect(s1.deadlineAt).toBe(5000 + 900_000);
    const s2 = afterMove(fischer, s1, "black", 8000);
    expect(s2.blackMs).toBe(900_000 - 3000 + 10_000);
    expect(s2.deadlineAt).toBe(8000 + s2.whiteMs!);
  });

  it("never goes negative and resets a daily clock every move", () => {
    const s = afterMove(CLOCK_PRESETS["10+0"], startClock(CLOCK_PRESETS["10+0"], 0), "white", 9e9);
    expect(s.whiteMs).toBe(0);
    const d = afterMove(daily, startClock(daily, 0), "white", 100_000);
    expect(d.deadlineAt).toBe(100_000 + daily.baseMs);
  });

  it("knows when the flag has fallen", () => {
    expect(flagged({ deadlineAt: 100 }, 99)).toBe(false);
    expect(flagged({ deadlineAt: 100 }, 100)).toBe(true);
    expect(flagged({ deadlineAt: null }, 1e12)).toBe(false);
  });

  it("reads each side's clock", () => {
    const s = afterMove(fischer, startClock(fischer, 0), "white", 0);
    expect(remainingMs(fischer, s, "black", "black", 1000)).toBe(899_000);
    expect(remainingMs(fischer, s, "white", "black", 1000)).toBe(910_000);
    const d = startClock(daily, 0);
    expect(remainingMs(daily, d, "black", "white", 0)).toBe(daily.baseMs);
    expect(remainingMs(null, d, "white", "white", 0)).toBeNull();
  });

  it("names presets back from stored clocks", () => {
    expect(presetOfClock(fischer)).toBe("15+10");
    expect(presetOfClock(null)).toBe("none");
    expect(presetOfClock({ kind: "daily", baseMs: 5, incMs: 0 })).toBe("none");
  });

  it("formats times", () => {
    expect(formatClock(9 * 60_000 + 41_000)).toBe("9:41");
    expect(formatClock(7_400)).toBe("0:07.4");
    expect(formatClock(5 * 3_600_000 + 12 * 60_000)).toBe("5h 12m");
    expect(formatClock(2 * 86_400_000 + 4 * 3_600_000)).toBe("2d 4h");
    expect(formatClock(3 * 86_400_000)).toBe("3d");
    expect(formatClock(-5)).toBe("0:00.0");
  });

  it("flags urgency by time control", () => {
    expect(isLow(fischer, 20_000)).toBe(true);
    expect(isLow(fischer, 60_000)).toBe(false);
    expect(isLow(daily, 30 * 60_000)).toBe(true);
    expect(isLow(daily, 5 * 3_600_000)).toBe(false);
  });
});

describe("canMate", () => {
  it("is false for a bare king or a single minor piece", () => {
    expect(canMate("8/8/8/4k3/8/8/8/K7 b - - 0 1", "white")).toBe(false);
    expect(canMate("8/8/8/4k3/8/8/8/KN6 b - - 0 1", "white")).toBe(false);
    expect(canMate("8/8/8/4k3/8/8/8/KB6 b - - 0 1", "white")).toBe(false);
  });
  it("is true with a pawn, rook, queen or two minors", () => {
    expect(canMate("8/8/8/4k3/8/8/P7/K7 b - - 0 1", "white")).toBe(true);
    expect(canMate("8/8/8/4k3/8/8/8/KR6 b - - 0 1", "white")).toBe(true);
    expect(canMate("8/8/8/4k3/8/8/8/KQ6 b - - 0 1", "white")).toBe(true);
    expect(canMate("8/8/8/4k3/8/8/8/KNN5 b - - 0 1", "white")).toBe(true);
    expect(canMate("8/8/8/4k3/8/8/8/KNB5 b - - 0 1", "white")).toBe(true);
  });
  it("looks at the right colour", () => {
    expect(canMate("8/8/8/4k3/8/8/8/KN6 b - - 0 1", "black")).toBe(false);
    expect(canMate("8/8/8/4kq2/8/8/8/KN6 b - - 0 1", "black")).toBe(true);
  });
});
