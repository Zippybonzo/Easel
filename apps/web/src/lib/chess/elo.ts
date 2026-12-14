import { PROVISIONAL_GAMES, RATING_FLOOR, START_RATING } from "./types";

/**
 * Elo, the way FIDE does it: expected score `1 / (1 + 10^((opponent − you) / 400))`, and a
 * change of `K × (score − expected)`, rounded. K is 40 for a player's first 30 games, 20
 * afterwards, and 10 once they have reached 2400. A rating never drops below RATING_FLOOR.
 */

export function expectedScore(rating: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - rating) / 400));
}

export function kFactor(games: number, rating: number): number {
  if (games < 30) return 40;
  if (rating >= 2400) return 10;
  return 20;
}

export type Player = { rating: number; games: number };

/** The change for one player: `score` is 1 for a win, 0.5 for a draw, 0 for a loss. */
export function ratingChange(player: Player, opponent: Player, score: 0 | 0.5 | 1): number {
  const raw =
    kFactor(player.games, player.rating) * (score - expectedScore(player.rating, opponent.rating));
  const rounded = Math.round(raw);
  // The floor: never let a loss take someone below it (nor turn a loss into a gain).
  const next = Math.max(RATING_FLOOR, player.rating + rounded);
  return next - player.rating;
}

export function ratingChanges(
  white: Player,
  black: Player,
  result: "1-0" | "0-1" | "1/2-1/2",
): { white: number; black: number } {
  const ws = result === "1-0" ? 1 : result === "0-1" ? 0 : 0.5;
  const bs = (1 - ws) as 0 | 0.5 | 1;
  return {
    white: ratingChange(white, black, ws),
    black: ratingChange(black, white, bs),
  };
}

export const isProvisional = (games: number): boolean => games < PROVISIONAL_GAMES;
export const DEFAULT_PLAYER: Player = { rating: START_RATING, games: 0 };
