"use client";

import { cn } from "@/lib/cn";
import { Chess, type Move, type Square } from "chess.js";
import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

/**
 * The chessboard: draws a position, and lets the side to move pick a piece (a click, a tap, or
 * a drag) and a square. Legal moves come from chess.js, so only those can be made; a pawn that
 * reaches the last rank asks what to become. It never decides anything itself: `onMove` is
 * handed the move and the server has the last word.
 */

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
type Piece = { type: "p" | "n" | "b" | "r" | "q" | "k"; color: "w" | "b" };

// The solid glyphs for both sides (so the shapes match), painted white or black. The
// variation selector keeps phones from swapping in colour emoji for the pawn.
export const GLYPH: Record<Piece["type"], string> = {
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟︎",
};

const PROMOTIONS: { type: "q" | "r" | "b" | "n"; label: string }[] = [
  { type: "q", label: "Queen" },
  { type: "r", label: "Rook" },
  { type: "b", label: "Bishop" },
  { type: "n", label: "Knight" },
];

function parseFen(fen: string): (Piece | null)[][] {
  const rows = fen.split(" ")[0]!.split("/");
  return rows.map((row) => {
    const out: (Piece | null)[] = [];
    for (const ch of row) {
      if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) out.push(null);
      else
        out.push({
          type: ch.toLowerCase() as Piece["type"],
          color: ch === ch.toLowerCase() ? "b" : "w",
        });
    }
    return out;
  });
}

const squareName = (file: number, rank: number) => `${FILES[file]}${8 - rank}` as Square;

export type BoardProps = {
  fen: string;
  orientation: "white" | "black";
  /** The side that may move on this board right now, or null to just look. */
  movable: "white" | "black" | null;
  lastMove: { from: string; to: string } | null;
  /** An arrow to draw (the engine's suggestion), from one square to another. */
  arrow?: { from: string; to: string } | null;
  /** A small mark on a square, such as how good the move that landed there was. */
  badge?: { square: string; label: string; tone: string } | null;
  onMove: (move: { from: string; to: string; promotion?: "q" | "r" | "b" | "n" }) => void;
  disabled?: boolean;
  className?: string;
};

export function ChessBoard({
  fen,
  orientation,
  movable,
  lastMove,
  arrow,
  badge,
  onMove,
  disabled,
  className,
}: BoardProps) {
  const grid = useMemo(() => parseFen(fen), [fen]);
  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return null;
    }
  }, [fen]);
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);
  const [drag, setDrag] = useState<{ from: Square; x: number; y: number; piece: Piece } | null>(
    null,
  );
  const boardRef = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);

  // A new position clears whatever was half-done.
  useEffect(() => {
    setSelected(null);
    setPromotion(null);
    setDrag(null);
  }, [fen]);

  const turn = chess?.turn() === "w" ? "white" : "black";
  const mayMove = !disabled && movable !== null && movable === turn && !!chess;

  const legal = useMemo(() => {
    const map = new Map<string, Move[]>();
    if (!chess || !mayMove) return map;
    for (const m of chess.moves({ verbose: true })) {
      const list = map.get(m.from) ?? [];
      list.push(m);
      map.set(m.from, list);
    }
    return map;
  }, [chess, mayMove]);

  const targets = selected ? (legal.get(selected) ?? []) : [];
  const inCheckSquare = useMemo(() => {
    if (!chess?.inCheck()) return null;
    const color = chess.turn();
    for (let r = 0; r < 8; r++)
      for (let f = 0; f < 8; f++) {
        const p = grid[r]![f];
        if (p?.type === "k" && p.color === color) return squareName(f, r);
      }
    return null;
  }, [chess, grid]);

  const attempt = (from: Square, to: Square) => {
    const options = (legal.get(from) ?? []).filter((m) => m.to === to);
    if (!options.length) return false;
    if (options.some((m) => m.promotion)) {
      setPromotion({ from, to });
      return true;
    }
    setSelected(null);
    onMove({ from, to });
    return true;
  };

  const squareAt = (clientX: number, clientY: number): Square | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const col = Math.floor(x * 8);
    const row = Math.floor(y * 8);
    return orientation === "white" ? squareName(col, row) : squareName(7 - col, 7 - row);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (promotion) return;
    const sq = squareAt(event.clientX, event.clientY);
    if (!sq) return;
    dragged.current = false;
    if (selected && selected !== sq && attempt(selected, sq)) return;
    if (legal.has(sq)) {
      setSelected(sq);
      const f = FILES.indexOf(sq[0] as (typeof FILES)[number]);
      const r = 8 - Number(sq[1]);
      const piece = grid[r]![f];
      if (piece && event.pointerType !== "touch") {
        boardRef.current?.setPointerCapture(event.pointerId);
        setDrag({ from: sq, x: event.clientX, y: event.clientY, piece });
      }
    } else setSelected(null);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    dragged.current = true;
    setDrag({ ...drag, x: event.clientX, y: event.clientY });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const from = drag.from;
    setDrag(null);
    boardRef.current?.releasePointerCapture(event.pointerId);
    if (!dragged.current) return; // a plain click: the piece stays selected
    const to = squareAt(event.clientX, event.clientY);
    if (to && to !== from && attempt(from, to)) return;
    // Dropped nowhere useful: let go of the piece.
    if (to !== from) setSelected(null);
  };

  const cells: { sq: Square; file: number; rank: number; piece: Piece | null }[] = [];
  for (let r = 0; r < 8; r++)
    for (let f = 0; f < 8; f++) {
      const file = orientation === "white" ? f : 7 - f;
      const rank = orientation === "white" ? r : 7 - r;
      cells.push({ sq: squareName(file, rank), file, rank, piece: grid[rank]![file] ?? null });
    }

  // How far the piece that just moved travelled, so it can slide in.
  const slide = (sq: string) => {
    if (!lastMove || lastMove.to !== sq) return undefined;
    const col = (s: string) => FILES.indexOf(s[0] as (typeof FILES)[number]);
    const row = (s: string) => 8 - Number(s[1]);
    const sign = orientation === "white" ? 1 : -1;
    return {
      "--dx": `${(col(lastMove.from) - col(lastMove.to)) * 100 * sign}%`,
      "--dy": `${(row(lastMove.from) - row(lastMove.to)) * 100 * sign}%`,
    } as React.CSSProperties;
  };

  return (
    <div className={cn("easel-chess-wrap", className)}>
      <div
        ref={boardRef}
        className={cn("easel-chess-board", mayMove && "is-live", drag && "is-dragging")}
        role="grid"
        aria-label="Chessboard"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        {cells.map(({ sq, file, rank, piece }, i) => {
          const dark = (file + rank) % 2 === 1;
          const target = targets.find((m) => m.to === sq);
          const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
          const col = i % 8;
          const row = Math.floor(i / 8);
          return (
            <div
              key={sq}
              role="gridcell"
              data-square={sq}
              aria-label={`${sq}${piece ? ` ${piece.color === "w" ? "white" : "black"} ${PIECE_NAMES[piece.type]}` : ""}`}
              className={cn(
                "easel-chess-sq",
                dark ? "is-dark" : "is-light",
                isLast && "is-last",
                selected === sq && "is-selected",
                inCheckSquare === sq && "is-check",
                target && (piece ? "is-capture" : "is-target"),
                mayMove && legal.has(sq) && "is-movable",
              )}
            >
              {col === 0 ? <span className="easel-chess-coord is-rank">{sq[1]}</span> : null}
              {row === 7 ? <span className="easel-chess-coord is-file">{sq[0]}</span> : null}
              {piece && !(drag && drag.from === sq) ? (
                <span
                  className={cn(
                    "easel-chess-piece",
                    piece.color === "w" ? "is-white" : "is-black",
                    lastMove?.to === sq && "is-sliding",
                  )}
                  style={slide(sq)}
                  aria-hidden
                >
                  {GLYPH[piece.type]}
                </span>
              ) : null}
              {target && !piece ? <span className="easel-chess-dot" aria-hidden /> : null}
              {badge && badge.square === sq ? (
                <span
                  key={`${badge.tone}${badge.label}`}
                  className={cn("easel-chess-gradebadge", `is-${badge.tone}`)}
                  aria-hidden
                >
                  {badge.label === "✓" ? (
                    <svg viewBox="0 0 10 10" width="62%" height="62%" aria-hidden>
                      <path
                        d="M2.3 5.3 4.3 7.3 7.9 3.1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  ) : (
                    badge.label
                  )}
                </span>
              ) : null}
            </div>
          );
        })}
        {arrow ? (
          <Arrow
            key={`${arrow.from}${arrow.to}`}
            from={arrow.from}
            to={arrow.to}
            orientation={orientation}
          />
        ) : null}
        {drag ? (
          <span
            className={cn(
              "easel-chess-piece easel-chess-ghost",
              drag.piece.color === "w" ? "is-white" : "is-black",
            )}
            style={{ left: drag.x, top: drag.y }}
            aria-hidden
          >
            {GLYPH[drag.piece.type]}
          </span>
        ) : null}
        {promotion ? (
          <div className="easel-chess-promote" role="dialog" aria-label="Promote pawn to">
            <div className="easel-chess-promote-card">
              <div className="text-[12px] text-[var(--text-secondary)]">Promote to</div>
              <div className="flex gap-1.5">
                {PROMOTIONS.map((p) => (
                  <button
                    key={p.type}
                    type="button"
                    title={p.label}
                    aria-label={p.label}
                    className="easel-chess-promote-btn"
                    onClick={() => {
                      const move = promotion;
                      setPromotion(null);
                      setSelected(null);
                      onMove({ from: move.from, to: move.to, promotion: p.type });
                    }}
                  >
                    <span
                      className={cn(
                        "easel-chess-piece is-static",
                        turn === "white" ? "is-white" : "is-black",
                      )}
                    >
                      {GLYPH[p.type]}
                    </span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                onClick={() => {
                  setPromotion(null);
                  setSelected(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const PIECE_NAMES: Record<Piece["type"], string> = {
  k: "king",
  q: "queen",
  r: "rook",
  b: "bishop",
  n: "knight",
  p: "pawn",
};

/** An arrow across the board, drawn in a 0–8 box so it scales with the board. */
function Arrow({
  from,
  to,
  orientation,
}: { from: string; to: string; orientation: "white" | "black" }) {
  const centre = (sq: string) => {
    const f = FILES.indexOf(sq[0] as (typeof FILES)[number]);
    const r = 8 - Number(sq[1]);
    return orientation === "white"
      ? { x: f + 0.5, y: r + 0.5 }
      : { x: 7 - f + 0.5, y: 7 - r + 0.5 };
  };
  const a = centre(from);
  const b = centre(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  // Start a little off the centre so the piece that moves stays readable, and stop the tip
  // short of the far centre so it points at the square rather than covering it.
  const tail = 0.18;
  const tipBack = 0.12;
  const head = 0.4;
  const w = 0.27;
  const ax = a.x + ux * tail;
  const ay = a.y + uy * tail;
  const tx = b.x - ux * tipBack;
  const ty = b.y - uy * tipBack;
  // The shaft stops where the head begins; a knight's L is drawn as the straight line too.
  const sx = tx - ux * head;
  const sy = ty - uy * head;
  const px = -uy;
  const py = ux;
  return (
    <svg className="easel-chess-arrow" viewBox="0 0 8 8" aria-hidden>
      <g>
        <line
          x1={ax}
          y1={ay}
          x2={sx + ux * 0.02}
          y2={sy + uy * 0.02}
          strokeWidth="0.15"
          strokeLinecap="round"
        />
        <polygon
          points={`${tx},${ty} ${sx + px * w},${sy + py * w} ${sx - px * w},${sy - py * w}`}
          strokeWidth="0.04"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
