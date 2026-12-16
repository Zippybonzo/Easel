"use client";

import { analyse, engineSupported, shutdownEngine } from "@/lib/chess/engine";
import {
  type Eval,
  GRADES,
  GRADE_LABEL,
  type Grade,
  type Review,
  type Scored,
  buildReview,
  evalCp,
  formatEval,
  keyMoments,
  terminalEval,
  winPercent,
} from "@/lib/chess/review";
import { cn } from "@/lib/cn";
import { Skeleton } from "@/ui/skeleton";
import { Chess } from "chess.js";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

/** Every position of a game, so any move can be looked back at. Index n is "after n plies". */
export type Frame = { fen: string; last: { from: string; to: string } | null };

export const GRADE_MARK: Record<Grade, string> = {
  best: "✓",
  excellent: "✓",
  good: "",
  inaccuracy: "?!",
  mistake: "?",
  blunder: "??",
};

/** Score a position the engine can't be asked about (mate, stalemate, a dead draw), or null. */
function terminalOf(fen: string): Scored | null {
  try {
    const c = new Chess(fen);
    if (c.isCheckmate())
      return { eval: terminalEval({ checkmate: true, whiteToMove: c.turn() === "w" }), best: null };
    if (c.isDraw() || c.isStalemate()) return { eval: { cp: 0, mate: null }, best: null };
  } catch {
    /* fall through to the engine */
  }
  return null;
}

/** "e2e4" → { from: "e2", to: "e4" }. */
export const uciSquares = (uci: string | null | undefined) =>
  uci && uci.length >= 4 ? { from: uci.slice(0, 2), to: uci.slice(2, 4) } : null;

/** The engine's running opinion of one position, for the eval bar. Off, it does nothing. */
export function useLiveEval(fen: string, enabled: boolean) {
  const [state, setState] = useState<{
    scored: Scored | null;
    depth: number;
    done: boolean;
    error: boolean;
  }>({ scored: null, depth: 0, done: false, error: false });
  useEffect(() => {
    if (!enabled) return;
    const term = terminalOf(fen);
    if (term) {
      setState({ scored: term, depth: 0, done: true, error: false });
      return;
    }
    if (!engineSupported()) {
      setState((s) => ({ ...s, error: true }));
      return;
    }
    const ctl = new AbortController();
    setState((s) => ({ ...s, done: false, error: false }));
    // Let a fast scrub through the moves settle before asking.
    const t = setTimeout(() => {
      let last = 0;
      analyse(fen, {
        depth: 18,
        signal: ctl.signal,
        onInfo: (p) => {
          const now = performance.now();
          if (now - last < 120 && p.depth < 18) return;
          last = now;
          setState({ scored: p, depth: p.depth, done: false, error: false });
        },
      })
        .then((r) => {
          if (r) setState({ scored: r, depth: r.depth ?? 0, done: true, error: false });
        })
        .catch((e) => {
          if (e?.name !== "AbortError") setState((s) => ({ ...s, error: true }));
        });
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [fen, enabled]);
  return state;
}

type ReviewState =
  | { status: "idle" }
  | { status: "running"; done: number; total: number }
  | { status: "done"; scored: Scored[]; review: Review }
  | { status: "error"; message: string };

const cache = new Map<string, { scored: Scored[]; review: Review }>();
const REVIEW_DEPTH = 13;

/** Analyses every position of a game, one after the other, then grades each move. */
export function useGameReview(key: string, frames: Frame[]) {
  const [state, setState] = useState<ReviewState>(() => {
    const hit = cache.get(key);
    return hit ? { status: "done", ...hit } : { status: "idle" };
  });
  const ctl = useRef<AbortController | null>(null);
  const framesRef = useRef(frames);
  framesRef.current = frames;

  useEffect(() => {
    const hit = cache.get(key);
    setState(hit ? { status: "done", ...hit } : { status: "idle" });
    return () => ctl.current?.abort();
  }, [key]);

  useEffect(() => () => shutdownEngine(), []);

  const start = useCallback(() => {
    const all = framesRef.current;
    if (all.length < 2) return;
    if (!engineSupported()) {
      setState({ status: "error", message: "This browser can’t run the engine" });
      return;
    }
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setState({ status: "running", done: 0, total: all.length });
    (async () => {
      const scored: Scored[] = [];
      for (let i = 0; i < all.length; i++) {
        const fen = all[i]!.fen;
        const s =
          terminalOf(fen) ?? (await analyse(fen, { depth: REVIEW_DEPTH, signal: c.signal }));
        scored.push(s ?? { eval: { cp: 0, mate: null }, best: null });
        setState({ status: "running", done: i + 1, total: all.length });
      }
      const played = all.slice(1).map((f) => f.last!);
      const review = buildReview(scored, played);
      cache.set(key, { scored, review });
      setState({ status: "done", scored, review });
    })().catch((e) => {
      if (e?.name === "AbortError") return;
      setState({ status: "error", message: "The engine stopped. Try again" });
    });
  }, [key]);

  const cancel = useCallback(() => {
    ctl.current?.abort();
    setState({ status: "idle" });
  }, []);

  return { state, start, cancel };
}

/** "e2e4" in the position `fen` → "e4" (SAN), or null if it can't be read. For labels only. */
export function uciToSan(fen: string | null | undefined, uci: string | null | undefined) {
  if (!fen || !uci || uci.length < 4) return null;
  try {
    const c = new Chess(fen);
    return (
      c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined })?.san ??
      null
    );
  } catch {
    return null;
  }
}

/** formatEval, without the "−0.0" a hair's-breadth score would show. */
export const showEval = (e: Eval) => formatEval(e).replace(/^[+−](0\.0)$/, "$1");

/** "9." before White's move, "9…" before Black's: the number of the move made at `ply`. */
export const moveNumber = (ply: number) => `${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}`;

/** The bar beside the board: White's share fills from White's side, with the score at its end. */
export function EvalBar({
  score,
  orientation,
  thinking,
  className,
}: {
  score: Eval | null;
  orientation: "white" | "black";
  thinking?: boolean;
  className?: string;
}) {
  const win = score ? winPercent(score) : 50;
  // Keep a sliver of each colour so neither side ever disappears completely.
  const white = Math.max(2.5, Math.min(97.5, win));
  const label = score ? showEval(score) : "";
  // The side the number sits on already says who is ahead, so the sign is left off here.
  const short = label.replace(/^[+−]/, "");
  const whiteAhead = score ? evalCp(score) >= 0 : true;
  const spoken = !score
    ? "Engine evaluation loading"
    : label === "0.0" || !label
      ? "Engine evaluation: level"
      : `Engine evaluation ${label}, ${whiteAhead ? "White" : "Black"} ahead`;
  return (
    <div
      className={cn("easel-eval-bar", orientation === "black" && "is-flipped", className)}
      role="img"
      aria-label={spoken}
      data-thinking={thinking ? "" : undefined}
    >
      <div className="easel-eval-fill" style={{ transform: `scaleY(${white / 100})` }} />
      <span className="easel-eval-mid" aria-hidden />
      {short ? (
        <span className={cn("easel-eval-num", whiteAhead ? "is-white" : "is-black")} aria-hidden>
          {short}
        </span>
      ) : null}
    </div>
  );
}

/**
 * A graph of the game: White's winning chances over every move. Click or drag to jump to a
 * move; hovering shows which move a point is. The marks on top are plain HTML so they stay
 * round however wide the graph is drawn.
 */
export function EvalGraph({
  scored,
  at,
  onPick,
  review,
  moves,
}: {
  scored: Scored[];
  at: number;
  onPick: (ply: number) => void;
  review: Review;
  moves?: string[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 300;
  const H = 100;
  const n = Math.max(1, scored.length - 1);
  const xPct = (i: number) => (i / n) * 100;
  const yPct = (i: number) => 100 - winPercent(scored[Math.min(i, scored.length - 1)]!.eval);
  const line = scored
    .map((_, i) => `${i ? "L" : "M"}${((xPct(i) / 100) * W).toFixed(2)} ${yPct(i).toFixed(2)}`)
    .join("");
  const area = `${line}L${W} ${H}L0 ${H}Z`;
  const indexAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = (e.clientX - r.left) / r.width;
    return Math.max(0, Math.min(n, Math.round(t * n)));
  };
  const grade = (i: number) => (i > 0 ? (review.moves[i - 1]?.grade ?? null) : null);
  const describe = (i: number) => {
    const s = scored[i];
    const score = s ? showEval(s.eval) || "level" : "";
    if (i === 0) return `Start · ${score}`;
    const g = grade(i);
    const mark = g && g !== "best" && g !== "excellent" ? GRADE_MARK[g] : "";
    return `${moveNumber(i)} ${moves?.[i - 1] ?? ""}${mark} · ${score}`;
  };
  const step = (d: number) => onPick(Math.max(0, Math.min(n, at + d)));
  const tip = hover ?? null;
  const tipLeft = tip === null ? 0 : xPct(tip);
  return (
    <div
      className="easel-eval-graph"
      role="slider"
      tabIndex={0}
      aria-label="Game graph: White’s winning chances, move by move"
      aria-valuemin={0}
      aria-valuemax={n}
      aria-valuenow={at}
      aria-valuetext={describe(at)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onPick(indexAt(e));
      }}
      onPointerMove={(e) => {
        const i = indexAt(e);
        setHover(i);
        if (e.buttons) onPick(i);
      }}
      onPointerLeave={() => setHover(null)}
      onKeyDown={(e) => {
        const keys: Record<string, () => void> = {
          ArrowLeft: () => step(-1),
          ArrowDown: () => step(-1),
          ArrowRight: () => step(1),
          ArrowUp: () => step(1),
          Home: () => onPick(0),
          End: () => onPick(n),
        };
        const k = keys[e.key];
        if (!k) return;
        // The full-screen view also listens for arrows; one step per key press.
        e.preventDefault();
        e.stopPropagation();
        k();
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <path className="easel-eval-area" d={area} />
        <line className="easel-eval-zero" x1="0" x2={W} y1={H / 2} y2={H / 2} />
        <path className="easel-eval-line" d={line} />
      </svg>
      {tip !== null && tip !== at ? (
        <span className="easel-eval-hover" style={{ left: `${tipLeft}%` }} aria-hidden />
      ) : null}
      <span className="easel-eval-cursor" style={{ left: `${xPct(at)}%` }} aria-hidden>
        <span className="easel-eval-cursor-dot" style={{ top: `${yPct(at)}%` }} />
      </span>
      {review.moves
        .filter((m) => m.grade === "blunder" || m.grade === "mistake")
        .map((m) => (
          <span
            key={m.ply}
            className={cn("easel-eval-mark", `is-${m.grade}`, m.ply === at && "is-on")}
            style={{ left: `${xPct(m.ply)}%`, top: `${yPct(m.ply)}%` }}
            aria-hidden
          />
        ))}
      {tip !== null ? (
        <span
          className="easel-eval-tip"
          style={{
            left: `${tipLeft}%`,
            transform: `translateX(${tipLeft < 18 ? "0" : tipLeft > 82 ? "-100%" : "-50%"})`,
          }}
          aria-hidden
        >
          {describe(tip)}
        </span>
      ) : null}
    </div>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 10 10" width="0.95em" height="0.95em" aria-hidden className="block">
      <path
        d="M2.4 5.3 4.3 7.2 7.8 3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The small coloured chip that names how a move was graded. Always shown beside its label. */
export function GradeChip({ grade, className }: { grade: Grade; className?: string }) {
  const mark = GRADE_MARK[grade];
  return (
    <span
      className={cn("easel-grade", `is-${grade}`, className)}
      title={GRADE_LABEL[grade]}
      aria-hidden
    >
      {mark === "✓" ? <CheckGlyph /> : mark || "•"}
    </span>
  );
}

/** What fills the review's place while the engine works through the game. */
export function ReviewProgress({
  done,
  total,
  onStop,
}: {
  done: number;
  total: number;
  onStop: () => void;
}) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="easel-review-loading">
      <div className="easel-review-progress">
        <span className="easel-review-spark" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-secondary)]">
          Reviewing the game
        </span>
        <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {done} / {total}
        </span>
        <button type="button" className="easel-review-stop" onClick={onStop}>
          Stop
        </button>
      </div>
      <div
        className="easel-review-track"
        role="progressbar"
        aria-label="Reviewing the game"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className="easel-review-fill" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
      <div className="easel-review-ghost" aria-hidden>
        <div className="grid grid-cols-2 gap-2">
          <Skeleton className="h-[54px]" radius={8} />
          <Skeleton className="h-[54px]" radius={8} />
        </div>
        <Skeleton className="h-[64px]" radius={8} />
        <Skeleton className="h-[12px] w-3/4" radius={4} />
        <Skeleton className="h-[12px] w-1/2" radius={4} />
      </div>
    </div>
  );
}

const Swatch = ({ color }: { color: "white" | "black" }) => (
  <span className={cn("easel-chess-swatch", color === "white" ? "is-white" : "is-black")} />
);

/** Accuracy for both players, the graph, how each side's moves were graded, and where it turned. */
export function ReviewSummary({
  scored,
  review,
  at,
  onPick,
  names,
  moves,
}: {
  scored: Scored[];
  review: Review;
  at: number;
  onPick: (ply: number) => void;
  names: { white: string; black: string };
  moves?: string[];
}) {
  const moments = useMemo(() => keyMoments(review, 5), [review]);
  const sides = ["white", "black"] as const;
  const id = useId();
  return (
    <div className="easel-review">
      <section className="easel-review-sec" aria-labelledby={`${id}-acc`}>
        <h3 className="easel-review-h" id={`${id}-acc`}>
          Accuracy
        </h3>
        <div className="easel-review-acc">
          {sides.map((c) => {
            const [whole, dec] = review.accuracy[c].toFixed(1).split(".");
            return (
              <div key={c} className="easel-review-side">
                <span className="easel-review-who">
                  <Swatch color={c} />
                  <span className="min-w-0 truncate">{names[c]}</span>
                </span>
                <span className="easel-review-pct">
                  {whole}
                  <span className="easel-review-dec">.{dec}</span>
                </span>
              </div>
            );
          })}
        </div>
      </section>
      <EvalGraph scored={scored} at={at} onPick={onPick} review={review} moves={moves} />
      <table className="easel-review-counts">
        <thead>
          <tr>
            <th scope="col" className="easel-review-h">
              Moves
            </th>
            {sides.map((c) => (
              <th key={c} scope="col" title={names[c]}>
                <Swatch color={c} />
                <span className="sr-only">{names[c]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {GRADES.filter((g) => g !== "good" && g !== "excellent").map((g) => (
            <tr key={g}>
              <th scope="row">
                <GradeChip grade={g} />
                {GRADE_LABEL[g]}
              </th>
              {sides.map((c) => (
                <td key={c} className={cn(!review.counts[c][g] && "is-zero")}>
                  {review.counts[c][g]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <section className="easel-review-sec" aria-labelledby={`${id}-turn`}>
        <h3 className="easel-review-h" id={`${id}-turn`}>
          Turning points
        </h3>
        {moments.length ? (
          <ol className="easel-review-moments">
            {moments.map((m) => (
              <li key={m.ply}>
                <button
                  type="button"
                  className="easel-review-moment"
                  aria-current={m.ply === at}
                  onClick={() => onPick(m.ply)}
                >
                  <GradeChip grade={m.grade} />
                  <span className="easel-review-mnum">{moveNumber(m.ply)}</span>
                  <span className="easel-review-msan">{moves?.[m.ply - 1] ?? ""}</span>
                  <span className="easel-review-mwho">
                    {m.color === "white" ? names.white : names.black} ·{" "}
                    {GRADE_LABEL[m.grade].toLowerCase()}
                  </span>
                  <span className="easel-review-mloss" title="Winning chances given away">
                    −{Math.round(m.loss)}%
                  </span>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="easel-review-clean">A clean game: no mistakes or blunders.</p>
        )}
      </section>
    </div>
  );
}
