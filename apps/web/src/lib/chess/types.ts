import type { ChatPerson } from "@/lib/chat/types";

/** Chess in Easel Chat: the shapes the server (src/server/chat/chess.ts) and the board share. */

export type ChessStatus = "pending" | "active" | "finished" | "declined" | "cancelled" | "expired";
export type ChessColor = "white" | "black";
export type ChessClock = {
  kind: "fischer" | "daily";
  /** Fischer: each side's starting bank. Daily: the time allowed for every move. */
  baseMs: number;
  /** Fischer: added after each move. */
  incMs: number;
};

export type ChessResult = "1-0" | "0-1" | "1/2-1/2";
export type ChessReason =
  | "checkmate"
  | "resignation"
  | "stalemate"
  | "insufficient"
  | "repetition"
  | "fifty-move"
  | "agreement"
  | "timeout"
  | "aborted"
  | "abandoned";

export type ChessGame = {
  id: string;
  roomId: string;
  messageId: string | null;
  status: ChessStatus;
  challengerId: string;
  /** The person challenged, or null for an open challenge. */
  opponentId: string | null;
  challengerColor: ChessColor | "random";
  rated: boolean;
  whiteId: string | null;
  blackId: string | null;
  fen: string;
  /** Every move so far, in SAN. */
  moves: string[];
  /** Half-moves played; a move names the `ply` it was made from, so a stale one is refused. */
  ply: number;
  /** Changes with every update of the game; clients poll with it and are told "unchanged". */
  rev: number;
  drawOfferBy: string | null;
  result: ChessResult | null;
  reason: ChessReason | null;
  /** Ratings when the game began, and how far they moved when it finished (rated games). */
  whiteRating: number | null;
  blackRating: number | null;
  whiteDelta: number | null;
  blackDelta: number | null;
  /** The time control, or null for no clock. */
  clock: ChessClock | null;
  /** Fischer banks as of the last move (the side to move's is still running: use `deadlineAt`). */
  whiteMs: number | null;
  blackMs: number | null;
  /** When the side to move runs out of time (epoch ms), while the game is on and clocked. */
  deadlineAt: number | null;
  /** The server's clock when this was read (epoch ms), so a browser can count down in step. */
  serverNow: number;
  createdAt: string;
  startedAt: string | null;
  lastMoveAt: string | null;
  finishedAt: string | null;
};

/** One of your games under way, for "your move" lists. */
export type ChessTurn = {
  gameId: string;
  roomId: string;
  messageId: string | null;
  opponentId: string;
  /** Whether it is your move. */
  yourMove: boolean;
  deadlineAt: number | null;
  clock: ChessClock | null;
  serverNow: number;
};

export type ChessGamePayload = { game: ChessGame; people: Record<string, ChatPerson> };

export type ChessTurns = {
  games: ChessTurn[];
  people: Record<string, ChatPerson>;
};

export type ChessAction =
  | { action: "accept" }
  | { action: "decline" }
  | { action: "cancel" }
  | { action: "move"; from: string; to: string; promotion?: "q" | "r" | "b" | "n"; ply: number }
  | { action: "resign" }
  | { action: "abort" }
  | { action: "offerDraw" }
  | { action: "acceptDraw" }
  | { action: "declineDraw" };

export type ChessStanding = {
  userId: string;
  rank: number;
  rating: number;
  peak: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** Fewer than PROVISIONAL_GAMES games: the rating is still settling. */
  provisional: boolean;
};

export type ChessLeaderboard = {
  standings: ChessStanding[];
  me: ChessStanding | null;
  people: Record<string, ChatPerson>;
};

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
export const START_RATING = 1200;
export const RATING_FLOOR = 100;
export const PROVISIONAL_GAMES = 10;
/** A challenge nobody took lapses after this long. */
export const CHALLENGE_TTL_MS = 24 * 60 * 60 * 1000;
/** A game neither side has moved in for this long ends, unrated. There are no clocks. */
export const ABANDON_AFTER_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_OPEN_CHALLENGES = 5;
export const MAX_ACTIVE_GAMES = 10;
