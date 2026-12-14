import { Chess } from "chess.js";
import type { ChessReason, ChessResult } from "./types";

/**
 * The rules of the game are chess.js's (a long-tested move generator and rule set); this file
 * only wraps it for how Easel stores a game: a list of SAN moves from the starting position,
 * replayed on demand. Replaying keeps the history chess.js needs for threefold repetition and
 * costs nothing at chat scale.
 */

const SQUARE = /^[a-h][1-8]$/;
export const isSquare = (s: unknown): s is string => typeof s === "string" && SQUARE.test(s);

/** The position after these moves; throws if one of them is not legal. */
export function replay(moves: string[]): Chess {
  const chess = new Chess();
  for (const san of moves) chess.move(san);
  return chess;
}

export type Outcome = { over: false } | { over: true; result: ChessResult; reason: ChessReason };

/** Whether the game has ended on the board, and how. Draws by repetition and the 50-move rule are automatic. */
export function outcomeOf(chess: Chess): Outcome {
  if (chess.isCheckmate()) {
    // The side to move is the one who has been mated.
    return { over: true, result: chess.turn() === "w" ? "0-1" : "1-0", reason: "checkmate" };
  }
  if (chess.isStalemate()) return { over: true, result: "1/2-1/2", reason: "stalemate" };
  if (chess.isInsufficientMaterial())
    return { over: true, result: "1/2-1/2", reason: "insufficient" };
  if (chess.isThreefoldRepetition()) return { over: true, result: "1/2-1/2", reason: "repetition" };
  if (chess.isDrawByFiftyMoves()) return { over: true, result: "1/2-1/2", reason: "fifty-move" };
  if (chess.isDraw()) return { over: true, result: "1/2-1/2", reason: "fifty-move" };
  return { over: false };
}

export type MoveInput = { from: string; to: string; promotion?: string };

export type Played =
  | { ok: true; san: string; chess: Chess; outcome: Outcome }
  | { ok: false; error: string };

/** Plays one move on top of `moves`, or says why it can't be. Never throws. */
export function play(moves: string[], input: MoveInput): Played {
  if (!isSquare(input.from) || !isSquare(input.to)) return { ok: false, error: "Not a square" };
  if (input.promotion !== undefined && !/^[qrbn]$/.test(input.promotion))
    return { ok: false, error: "Promote to a queen, rook, bishop or knight" };
  let chess: Chess;
  try {
    chess = replay(moves);
  } catch {
    return { ok: false, error: "This game’s record is damaged" };
  }
  try {
    const move = chess.move({
      from: input.from,
      to: input.to,
      ...(input.promotion ? { promotion: input.promotion } : {}),
    });
    return { ok: true, san: move.san, chess, outcome: outcomeOf(chess) };
  } catch {
    return { ok: false, error: "That move isn’t legal" };
  }
}

/** Who moves next, for a position after `ply` half-moves. */
export const turnOfPly = (ply: number): "white" | "black" => (ply % 2 === 0 ? "white" : "black");

/** The last move as squares, for highlighting; null before the first. */
export function lastMoveOf(moves: string[]): { from: string; to: string } | null {
  if (!moves.length) return null;
  try {
    const chess = replay(moves.slice(0, -1));
    const move = chess.move(moves[moves.length - 1]!);
    return { from: move.from, to: move.to };
  } catch {
    return null;
  }
}

/** A PGN for copying, with the players' names and the result. */
export function toPgn(input: {
  moves: string[];
  white: string;
  black: string;
  result: ChessResult | null;
  date: string;
}): string {
  const chess = new Chess();
  chess.setHeader("Event", "Easel Chat");
  chess.setHeader("Site", "Easel");
  chess.setHeader("Date", input.date.slice(0, 10).replaceAll("-", "."));
  chess.setHeader("White", input.white);
  chess.setHeader("Black", input.black);
  chess.setHeader("Result", input.result ?? "*");
  try {
    for (const san of input.moves) chess.move(san);
  } catch {}
  return chess.pgn();
}
