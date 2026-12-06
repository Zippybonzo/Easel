/**
 * Client-side smoothing for remote pointers. Peers send a position at most ten times a second;
 * drawing those samples directly looks like stepping. Each cursor instead chases its latest
 * target with an exponential ease (about 150ms to settle), snaps when the jump is large (a
 * peer who scrolled or switched views), and fades after it has been still for a while.
 * Pure functions and a small state machine, so the maths is testable without a DOM.
 */

export type Vec = { x: number; y: number };

/** Time constant of the ease: ~95% of the way there after 3 tau (about 150ms). */
export const SMOOTH_TAU_MS = 50;
/** Further than this (px) and the cursor jumps instead of gliding. */
export const SNAP_DISTANCE = 600;
/** Still this long and a cursor starts to fade; it is gone FADE_OVER_MS later. */
export const FADE_AFTER_MS = 8_000;
export const FADE_OVER_MS = 2_000;
/** Close enough to stop animating. */
export const SETTLE_EPSILON = 0.25;

export function smoothStep(
  current: Vec,
  target: Vec,
  dtMs: number,
  tau = SMOOTH_TAU_MS,
  snap = SNAP_DISTANCE,
): Vec {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  if (Math.hypot(dx, dy) > snap) return { ...target };
  if (dtMs <= 0) return current;
  const alpha = 1 - Math.exp(-dtMs / tau);
  return { x: current.x + dx * alpha, y: current.y + dy * alpha };
}

export function cursorOpacity(idleMs: number): number {
  if (idleMs <= FADE_AFTER_MS) return 1;
  return Math.max(0, 1 - (idleMs - FADE_AFTER_MS) / FADE_OVER_MS);
}

export type Smoothed = { x: number; y: number; opacity: number; settled: boolean };

type Track = { pos: Vec; target: Vec; lastMoved: number };

export function createSmoother(tau = SMOOTH_TAU_MS, snap = SNAP_DISTANCE) {
  const tracks = new Map<number, Track>();
  let lastTick: number | null = null;
  return {
    /** A new sample for one peer; `null` removes it. */
    setTarget(id: number, target: Vec | null, now: number) {
      if (!target) {
        tracks.delete(id);
        return;
      }
      const track = tracks.get(id);
      if (!track) tracks.set(id, { pos: { ...target }, target: { ...target }, lastMoved: now });
      else if (track.target.x !== target.x || track.target.y !== target.y) {
        track.target = { ...target };
        track.lastMoved = now;
      }
    },
    /** Drop peers that are no longer present. */
    retain(ids: Set<number>) {
      for (const id of tracks.keys()) if (!ids.has(id)) tracks.delete(id);
    },
    tick(now: number): Map<number, Smoothed> {
      const dt = lastTick === null ? 0 : now - lastTick;
      lastTick = now;
      const out = new Map<number, Smoothed>();
      for (const [id, track] of tracks) {
        track.pos = smoothStep(track.pos, track.target, dt, tau, snap);
        const settled =
          Math.hypot(track.target.x - track.pos.x, track.target.y - track.pos.y) < SETTLE_EPSILON;
        if (settled) track.pos = { ...track.target };
        out.set(id, {
          x: track.pos.x,
          y: track.pos.y,
          opacity: cursorOpacity(now - track.lastMoved),
          settled,
        });
      }
      return out;
    },
    /** Milliseconds until the next change of opacity, or null when nothing will fade. */
    nextFadeIn(now: number): number | null {
      let next: number | null = null;
      for (const track of tracks.values()) {
        const idle = now - track.lastMoved;
        const wait =
          idle < FADE_AFTER_MS
            ? FADE_AFTER_MS - idle
            : idle < FADE_AFTER_MS + FADE_OVER_MS
              ? 0
              : null;
        if (wait !== null && (next === null || wait < next)) next = wait;
      }
      return next;
    },
    resetClock() {
      lastTick = null;
    },
    get size() {
      return tracks.size;
    },
  };
}
