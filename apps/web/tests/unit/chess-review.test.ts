import {
  buildReview,
  evalCp,
  formatEval,
  gradeOf,
  keyMoments,
  moveAccuracy,
  terminalEval,
  winLoss,
  winPercent,
} from "@/lib/chess/review";
import { describe, expect, it } from "vitest";

const cp = (n: number) => ({ cp: n, mate: null });

describe("chess review maths", () => {
  it("maps scores to win chances", () => {
    expect(winPercent(cp(0))).toBeCloseTo(50, 5);
    expect(winPercent(cp(100))).toBeGreaterThan(58);
    expect(winPercent(cp(-100))).toBeLessThan(42);
    expect(winPercent({ cp: null, mate: 3 })).toBe(100);
    expect(winPercent({ cp: null, mate: -1 })).toBe(0);
    expect(winPercent(terminalEval({ checkmate: true, whiteToMove: true }))).toBe(0);
    expect(winPercent(terminalEval({ checkmate: false, whiteToMove: true }))).toBe(50);
  });

  it("prefers nearer mates and formats scores", () => {
    expect(evalCp({ cp: null, mate: 2 })).toBeGreaterThan(evalCp({ cp: null, mate: 5 }));
    expect(formatEval(cp(143))).toBe("+1.4");
    expect(formatEval(cp(-30))).toBe("−0.3");
    expect(formatEval(cp(0))).toBe("0.0");
    expect(formatEval({ cp: null, mate: -2 })).toBe("−M2");
    expect(formatEval(terminalEval({ checkmate: true, whiteToMove: false }))).toBe("1-0");
  });

  it("measures what a move cost the mover", () => {
    expect(winLoss(cp(0), cp(-300), "white")).toBeGreaterThan(20);
    expect(winLoss(cp(0), cp(-300), "black")).toBe(0);
    expect(winLoss(cp(50), cp(200), "white")).toBe(0);
  });

  it("grades by win chance lost, best move first", () => {
    expect(gradeOf(30, true)).toBe("best");
    expect(gradeOf(1, false)).toBe("excellent");
    expect(gradeOf(3, false)).toBe("good");
    expect(gradeOf(7, false)).toBe("inaccuracy");
    expect(gradeOf(15, false)).toBe("mistake");
    expect(gradeOf(40, false)).toBe("blunder");
    expect(moveAccuracy(0)).toBe(100);
    expect(moveAccuracy(50)).toBeLessThan(20);
  });

  it("reviews a short game", () => {
    // 1. e4 (best) e5?? (blunder: black drops to +3) 2. Nf3 (best by the engine's own pick)
    const scored = [
      { eval: cp(20), best: "e2e4" },
      { eval: cp(20), best: "e7e5" },
      { eval: cp(320), best: "g1f3" },
      { eval: cp(320), best: null },
    ];
    const played = [
      { from: "e2", to: "e4" },
      { from: "e7", to: "e5" },
      { from: "g1", to: "f3" },
    ];
    // Black actually played something else: make move 2 differ from the best.
    played[1] = { from: "a7", to: "a6" };
    const r = buildReview(scored, played);
    expect(r.moves.map((m) => m.grade)).toEqual(["best", "blunder", "best"]);
    expect(r.moves[1]!.better).toBe("e7e5");
    expect(r.accuracy.white).toBe(100);
    expect(r.accuracy.black).toBeLessThan(45);
    expect(r.counts.black.blunder).toBe(1);
    expect(keyMoments(r).map((m) => m.ply)).toEqual([2]);
  });
});
