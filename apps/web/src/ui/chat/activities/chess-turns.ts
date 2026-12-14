"use client";

import type { ChatPerson } from "@/lib/chat/types";
import type { ChessGame, ChessTurn, ChessTurns } from "@/lib/chess/types";
import { apiGet } from "@/lib/fetcher";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Your chess games under way and whose move each is: the badge on the Activities button and the
 * "Your move" list. It asks once when something mounts that wants it, again when a game changes
 * or the hub says it is your move, and every minute while you have a game and the tab is
 * visible (a clock can run out with nobody touching anything). With no games it never polls.
 */

export const CHESS_TURN_EVENT = "easel:chess-turn";

type Snapshot = { games: ChessTurn[]; people: Record<string, ChatPerson>; loaded: boolean };
let snapshot: Snapshot = { games: [], people: {}, loaded: false };
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;
let subscribers = 0;

const emit = () => {
  for (const l of listeners) l();
};

export async function refreshTurns(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await apiGet<ChessTurns>("/api/chat/activities/chess/mine");
      snapshot = { games: res.games, people: res.people, loaded: true };
      emit();
    } catch {
      // Offline or signed out: keep what we had.
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** A game the server just told us about moved: keep the list in step without asking. */
export function noteGame(game: ChessGame, me: string): void {
  if (!snapshot.loaded) return;
  const have = snapshot.games.find((g) => g.gameId === game.id);
  const mine = game.whiteId === me || game.blackId === me;
  if (!mine) return;
  if (game.status !== "active") {
    if (have) {
      snapshot = { ...snapshot, games: snapshot.games.filter((g) => g.gameId !== game.id) };
      emit();
    }
    return;
  }
  const color = game.whiteId === me ? "white" : "black";
  const yourMove = (game.ply % 2 === 0 ? "white" : "black") === color;
  if (!have) {
    void refreshTurns();
    return;
  }
  if (have.yourMove === yourMove && have.deadlineAt === game.deadlineAt) return;
  snapshot = {
    ...snapshot,
    games: snapshot.games.map((g) =>
      g.gameId === game.id
        ? { ...g, yourMove, deadlineAt: game.deadlineAt, serverNow: game.serverNow }
        : g,
    ),
  };
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useChessTurns(): Snapshot & { yourMoveCount: number } {
  const snap = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
  useEffect(() => {
    subscribers++;
    if (!snapshot.loaded) void refreshTurns();
    const onTurn = () => void refreshTurns();
    window.addEventListener(CHESS_TURN_EVENT, onTurn);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && snapshot.games.length) void refreshTurns();
    }, 60_000);
    const wake = () => {
      if (document.visibilityState === "visible" && snapshot.games.length) void refreshTurns();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      subscribers--;
      clearInterval(timer);
      window.removeEventListener(CHESS_TURN_EVENT, onTurn);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);
  return { ...snap, yourMoveCount: snap.games.filter((g) => g.yourMove).length };
}

/** For tests. */
export const _resetTurns = () => {
  snapshot = { games: [], people: {}, loaded: false };
  inflight = null;
  subscribers = 0;
};
