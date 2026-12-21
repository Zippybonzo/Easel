"use client";

import type { ChatPerson } from "@/lib/chat/types";
import type { ChessGame, ChessGamePayload } from "@/lib/chess/types";
import { ApiError, apiGet } from "@/lib/fetcher";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Chess games on screen, shared by every card that shows one. A game arrives three ways, and
 * the newest `rev` always wins:
 *
 * - pushed over the room's socket (`{ t: "chess" }`), instantly, when people are connected;
 * - polled (`GET …/activities/chess/:id?rev=`), which is what keeps it live without WebSockets:
 *   every 2 seconds while a game is being played and its card is on screen, every 10 while a
 *   socket has been delivering, every 5 for a challenge, never for a finished game;
 * - the answer to something you did.
 */

const games = new Map<string, ChessGame>();
const missing = new Set<string>();
const listeners = new Set<() => void>();
const skews = new Map<string, number>();
let lastPushAt = 0;

const notify = () => {
  for (const l of listeners) l();
};

export function pushGame(game: ChessGame, via: "socket" | "poll" | "action" = "poll"): void {
  if (via === "socket") lastPushAt = Date.now();
  // How far the server's clock is from ours, so a countdown agrees with the one that decides.
  if (game.serverNow) skews.set(game.id, game.serverNow - Date.now());
  const current = games.get(game.id);
  if (current && current.rev >= game.rev) return;
  games.set(game.id, game);
  missing.delete(game.id);
  notify();
}

/** Milliseconds to add to this browser's clock to get the server's, for a game's countdown. */
export const clockSkew = (id: string): number => skews.get(id) ?? 0;

export const peekGame = (id: string): ChessGame | undefined => games.get(id);

/** Called by the room when its socket delivers a game. */
export function receiveGame(game: ChessGame): void {
  pushGame(game, "socket");
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const POLL_ACTIVE_MS = 2_000;
export const POLL_ACTIVE_WITH_SOCKET_MS = 10_000;
export const POLL_PENDING_MS = 5_000;
export const POLL_HIDDEN_MS = 20_000;
export const POLL_DAILY_MS = 6_000;

export function pollDelay(
  game: ChessGame | undefined,
  now: number,
  tabVisible: boolean,
  lastPush: number,
): number | null {
  if (game && game.status !== "active" && game.status !== "pending") return null;
  if (!tabVisible) return POLL_HIDDEN_MS;
  if (!game || game.status === "pending") return POLL_PENDING_MS;
  // A game played by the day doesn't need a look every two seconds.
  if (game.clock?.kind === "daily") return POLL_DAILY_MS;
  return now - lastPush < 20_000 ? POLL_ACTIVE_WITH_SOCKET_MS : POLL_ACTIVE_MS;
}

/**
 * The game for a card. `watch` is whether the card is on screen: polling only runs for cards
 * someone can see, so an old room full of live-looking cards costs nothing.
 */
export function useChessGame(
  roomId: string,
  gameId: string,
  opts: { watch: boolean; learn: (people: Record<string, ChatPerson>) => void },
): { game: ChessGame | null; missing: boolean; refresh: () => Promise<void> } {
  // Each card follows its own game, so a move in one doesn't re-render every board in the room.
  const game = useSyncExternalStore(
    subscribe,
    () => games.get(gameId) ?? null,
    () => null,
  );
  const gone = useSyncExternalStore(
    subscribe,
    () => missing.has(gameId),
    () => false,
  );
  const learn = useRef(opts.learn);
  learn.current = opts.learn;

  const refresh = useCallback(async () => {
    try {
      const have = games.get(gameId);
      const res = await apiGet<ChessGamePayload | { unchanged: true; rev: number }>(
        `/api/chat/rooms/${roomId}/activities/chess/${gameId}${have ? `?rev=${have.rev}` : ""}`,
      );
      if ("unchanged" in res) return;
      learn.current(res.people);
      pushGame(res.game, "poll");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && !games.has(gameId)) {
        missing.add(gameId);
        notify();
      }
    }
  }, [roomId, gameId]);

  useEffect(() => {
    if (!opts.watch) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await refresh();
      if (stopped) return;
      const delay = pollDelay(
        games.get(gameId),
        Date.now(),
        document.visibilityState === "visible",
        lastPushAt,
      );
      if (delay === null) return;
      // A little jitter, so a room of spectators doesn't all ask in the same instant.
      timer = setTimeout(loop, delay + Math.random() * 400);
    };
    // A card whose game is already known and finished never asks.
    const known = games.get(gameId);
    if (!known || known.status === "active" || known.status === "pending") void loop();
    const wake = () => {
      if (document.visibilityState !== "visible" || stopped) return;
      clearTimeout(timer);
      void loop();
    };
    document.addEventListener("visibilitychange", wake);
    // A game that changes status through a push (accepted, finished) needs the loop to restart
    // or stop; re-check cheaply whenever the store changes.
    const unsubscribe = subscribe(() => {
      const g = games.get(gameId);
      if (g && g.status !== "active" && g.status !== "pending") clearTimeout(timer);
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      document.removeEventListener("visibilitychange", wake);
    };
  }, [opts.watch, gameId, refresh]);

  return { game, missing: gone && !game, refresh };
}

/** For tests. */
export const _reset = () => {
  games.clear();
  skews.clear();
  missing.clear();
  lastPushAt = 0;
};
