/**
 * Game review maths: turns engine evaluations into win chances, a grade for every move and an
 * accuracy for each side. Pure and framework-free so it can be tested; the engine itself lives
 * in engine.ts. Evaluations are always from White's point of view.
 */

export type Eval = { cp: number | null; mate: number | null };

export type Grade = "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder";

export const GRADES: Grade[] = ["best", "excellent", "good", "inaccuracy", "mistake", "blunder"];

export const GRADE_LABEL: Record<Grade, string> = {
  best: "Best",
  excellent: "Excellent",
  good: "Good",
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

/** One position's result: the score and the engine's favourite move there (UCI, e.g. "e2e4"). */
export type Scored = { eval: Eval; best: string | null; pv?: string[]; depth?: number };

/** Centipawns the bar and graph can draw: a mate counts as a huge score, nearer mates bigger. */
export function evalCp(e: Eval): number {
  if (e.mate === 0) return 0;
  if (e.mate !== null) return (e.mate > 0 ? 1 : -1) * (10000 - Math.min(Math.abs(e.mate), 99) * 50);
  return e.cp ?? 0;
}

/** White's chance of winning, 0 to 100 (Lichess's curve, which matches how people play). */
export function winPercent(e: Eval): number {
  if (e.mate !== null) return e.mate > 0 ? 100 : e.mate < 0 ? 0 : 50;
  if (e.cp !== null && Math.abs(e.cp) >= 10000) return e.cp > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, e.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** "+1.4", "−0.3", "M3", "−M2": the number shown on the bar. */
export function formatEval(e: Eval): string {
  if (e.mate !== null) {
    if (e.mate === 0) return "";
    return `${e.mate < 0 ? "−" : ""}M${Math.abs(e.mate)}`;
  }
  if (e.cp !== null && Math.abs(e.cp) >= 10000) return e.cp > 0 ? "1-0" : "0-1";
  const pawns = Math.abs((e.cp ?? 0) / 100);
  const s = pawns >= 10 ? pawns.toFixed(0) : pawns.toFixed(1);
  const cp = e.cp ?? 0;
  return Number(s) === 0 ? "0.0" : `${cp < 0 ? "−" : "+"}${s}`;
}

/** The score of a finished game's last position, which the engine can't be asked about. */
export function terminalEval(opts: { checkmate: boolean; whiteToMove: boolean }): Eval {
  // Mate in 0 has no sign, so a mated side is a huge score for the other one instead.
  if (opts.checkmate) return { cp: opts.whiteToMove ? -20000 : 20000, mate: null };
  return { cp: 0, mate: null };
}

/** What a move cost the player who made it, in win chance points (never negative). */
export function winLoss(before: Eval, after: Eval, mover: "white" | "black"): number {
  const b = winPercent(before);
  const a = winPercent(after);
  const loss = mover === "white" ? b - a : a - b;
  return Math.max(0, loss);
}

export function gradeOf(loss: number, isBest: boolean): Grade {
  if (isBest) return "best";
  if (loss < 2) return "excellent";
  if (loss < 5) return "good";
  if (loss < 10) return "inaccuracy";
  if (loss < 20) return "mistake";
  return "blunder";
}

/** Accuracy of one move, 0 to 100, from how much win chance it gave away. */
export function moveAccuracy(loss: number): number {
  const a = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669 + 1;
  return Math.max(0, Math.min(100, a));
}

export type MoveReview = {
  ply: number; // 1-based: the move that leads to position `ply`
  color: "white" | "black";
  grade: Grade;
  loss: number;
  /** The engine's best move from the position before this one, when it wasn't played. */
  better: string | null;
  swing: number; // change in White's win chance
};

export type Review = {
  moves: MoveReview[];
  accuracy: { white: number; black: number };
  counts: Record<"white" | "black", Record<Grade, number>>;
};

const emptyCounts = (): Record<Grade, number> => ({
  best: 0,
  excellent: 0,
  good: 0,
  inaccuracy: 0,
  mistake: 0,
  blunder: 0,
});

/**
 * `scored[i]` is the analysis of the position after i plies (0 is the start), and `played[i]`
 * the move that led from position i to i+1 as { from, to }.
 */
export function buildReview(scored: Scored[], played: { from: string; to: string }[]): Review {
  const moves: MoveReview[] = [];
  const counts = { white: emptyCounts(), black: emptyCounts() };
  const sums = { white: 0, black: 0 };
  const n = { white: 0, black: 0 };
  for (let i = 0; i < played.length && i + 1 < scored.length; i++) {
    const color = i % 2 === 0 ? "white" : "black";
    const before = scored[i]!;
    const after = scored[i + 1]!;
    const mv = played[i]!;
    const isBest = !!before.best && before.best.slice(0, 4) === `${mv.from}${mv.to}`;
    const loss = isBest ? 0 : winLoss(before.eval, after.eval, color);
    const grade = gradeOf(loss, isBest);
    counts[color][grade]++;
    sums[color] += moveAccuracy(loss);
    n[color]++;
    moves.push({
      ply: i + 1,
      color,
      grade,
      loss,
      better: isBest ? null : before.best,
      swing: winPercent(after.eval) - winPercent(before.eval),
    });
  }
  const avg = (c: "white" | "black") => (n[c] ? sums[c] / n[c] : 100);
  return { moves, accuracy: { white: avg("white"), black: avg("black") }, counts };
}

/** The plies where the most was won or lost, worst first: where the game turned. */
export function keyMoments(review: Review, limit = 4): MoveReview[] {
  return review.moves
    .filter((m) => m.grade === "mistake" || m.grade === "blunder")
    .sort((a, b) => b.loss - a.loss)
    .slice(0, limit)
    .sort((a, b) => a.ply - b.ply);
}
