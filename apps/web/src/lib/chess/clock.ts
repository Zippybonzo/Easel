import type { ChessClock, ChessColor } from "./types";

/**
 * Chess clocks, for games played live or by the day. Nothing ticks on the server: a game keeps
 * when the side to move's time runs out (`deadlineAt`) and anyone looking at it (or the sweep
 * that runs every ten minutes) settles a flagged game on the spot.
 *
 * - **Fischer** (`10+0`, `15+10`, `30+0`): each side has a bank of time that runs only on its
 *   turn, and a move adds the increment.
 * - **Daily** (`1d`, `3d`, `7d`): each move has this long, from the opponent's last move, and
 *   the clock starts over every move. The pace of a correspondence game.
 */

export const CLOCK_PRESETS = {
  none: null,
  "10+0": { kind: "fischer", baseMs: 10 * 60_000, incMs: 0 },
  "15+10": { kind: "fischer", baseMs: 15 * 60_000, incMs: 10_000 },
  "30+0": { kind: "fischer", baseMs: 30 * 60_000, incMs: 0 },
  "1d": { kind: "daily", baseMs: 24 * 3_600_000, incMs: 0 },
  "3d": { kind: "daily", baseMs: 3 * 24 * 3_600_000, incMs: 0 },
  "7d": { kind: "daily", baseMs: 7 * 24 * 3_600_000, incMs: 0 },
} as const satisfies Record<string, ChessClock | null>;

export type ClockPreset = keyof typeof CLOCK_PRESETS;
export const CLOCK_PRESET_IDS = Object.keys(CLOCK_PRESETS) as [ClockPreset, ...ClockPreset[]];
export const DEFAULT_CLOCK: ClockPreset = "3d";

export const CLOCK_LABELS: Record<ClockPreset, string> = {
  none: "No clock",
  "10+0": "Rapid · 10 minutes",
  "15+10": "Rapid · 15 minutes + 10 s",
  "30+0": "Classical · 30 minutes",
  "1d": "Daily · 1 day per move",
  "3d": "Daily · 3 days per move",
  "7d": "Daily · 7 days per move",
};

export function presetOfClock(clock: ChessClock | null): ClockPreset {
  if (!clock) return "none";
  for (const id of CLOCK_PRESET_IDS) {
    const p = CLOCK_PRESETS[id];
    if (p && p.kind === clock.kind && p.baseMs === clock.baseMs && p.incMs === clock.incMs)
      return id;
  }
  return "none";
}

export type ClockState = {
  whiteMs: number | null;
  blackMs: number | null;
  /** When the side to move's clock started running (epoch ms). */
  turnStartedAt: number | null;
  /** When the side to move runs out of time (epoch ms). */
  deadlineAt: number | null;
};

/** A game's clock the moment it starts: white's clock is running. */
export function startClock(clock: ChessClock | null, now: number): ClockState {
  if (!clock) return { whiteMs: null, blackMs: null, turnStartedAt: null, deadlineAt: null };
  return {
    whiteMs: clock.kind === "fischer" ? clock.baseMs : null,
    blackMs: clock.kind === "fischer" ? clock.baseMs : null,
    turnStartedAt: now,
    deadlineAt: now + clock.baseMs,
  };
}

/** Whether the side to move has run out of time. */
export const flagged = (state: Pick<ClockState, "deadlineAt">, now: number): boolean =>
  state.deadlineAt !== null && now >= state.deadlineAt;

/**
 * The clock after `mover` plays a move at `now`. The caller has already checked the mover is
 * not flagged. Fischer: their bank loses what the move took and gains the increment, and the
 * opponent's bank starts running. Daily: the opponent gets a whole move's time.
 */
export function afterMove(
  clock: ChessClock,
  state: ClockState,
  mover: ChessColor,
  now: number,
): ClockState {
  if (clock.kind === "daily")
    return { ...state, turnStartedAt: now, deadlineAt: now + clock.baseMs };
  const elapsed = Math.max(0, now - (state.turnStartedAt ?? now));
  const bank = (mover === "white" ? state.whiteMs : state.blackMs) ?? clock.baseMs;
  const left = Math.max(0, bank - elapsed) + clock.incMs;
  const whiteMs = mover === "white" ? left : (state.whiteMs ?? clock.baseMs);
  const blackMs = mover === "black" ? left : (state.blackMs ?? clock.baseMs);
  return {
    whiteMs,
    blackMs,
    turnStartedAt: now,
    deadlineAt: now + (mover === "white" ? blackMs : whiteMs),
  };
}

/**
 * What a side's clock shows. The side to move counts down (`deadlineAt − now`); in a Fischer
 * game the other side shows its bank, and in a daily game nothing runs for them.
 */
export function remainingMs(
  clock: ChessClock | null,
  state: ClockState,
  side: ChessColor,
  toMove: ChessColor,
  now: number,
): number | null {
  if (!clock || state.deadlineAt === null) return null;
  if (side === toMove) return Math.max(0, state.deadlineAt - now);
  return clock.kind === "fischer"
    ? side === "white"
      ? state.whiteMs
      : state.blackMs
    : clock.baseMs;
}

/** "9:41", "0:07.4" under ten seconds, "2d 4h", "5h 12m". */
export function formatClock(ms: number): string {
  const total = Math.max(0, ms);
  if (total >= 86_400_000) {
    const d = Math.floor(total / 86_400_000);
    const h = Math.floor((total % 86_400_000) / 3_600_000);
    return h ? `${d}d ${h}h` : `${d}d`;
  }
  if (total >= 3_600_000) {
    const h = Math.floor(total / 3_600_000);
    const m = Math.floor((total % 3_600_000) / 60_000);
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  const m = Math.floor(total / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  if (total < 10_000) return `0:${String(s).padStart(2, "0")}.${Math.floor((total % 1000) / 100)}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Whether a clock reading should look urgent. */
export const isLow = (clock: ChessClock, ms: number): boolean =>
  clock.kind === "fischer" ? ms < 30_000 : ms < 3_600_000;

/**
 * Whether `color` could still checkmate with what is on the board (FIDE: a flag falling when
 * the other side cannot mate is a draw). Any pawn, rook or queen can; a lone minor piece or
 * nothing cannot; two or more minor pieces can (even if not by force).
 */
export function canMate(fen: string, color: ChessColor): boolean {
  const board = fen.split(" ")[0] ?? "";
  const mine = color === "white" ? /[PNBRQ]/g : /[pnbrq]/g;
  const pieces = board.match(mine) ?? [];
  if (pieces.some((p) => /[pPrRqQ]/.test(p))) return true;
  return pieces.length >= 2;
}
