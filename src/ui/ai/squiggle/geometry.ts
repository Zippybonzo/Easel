/**
 * The shape of Easel Agent's squiggle, as plain maths so the still mark can render on the server
 * and the live one can redraw it every frame from the same numbers.
 *
 * The line is a looping cursive stroke (a prolate cycloid under an envelope, so it starts and
 * ends flat and loops in the middle). It fits whatever frame it is drawn in: in a square it makes
 * a couple of loops, and in a wide strip it stretches and loops more, so the same squiggle can be
 * an avatar, a mark beside a word or a line under a prompt.
 */

export type Point = readonly [number, number];

export type SquiggleFrame = {
  /** Frame width and height in px; the viewBox is the same, so strokes are in px too. */
  width: number;
  height: number;
};

/** A gentle, ever-changing offset so a live squiggle never sits perfectly still. */
export type Drift = {
  /** Seconds since the squiggle started moving. 0 is the canonical, still pose. */
  time: number;
  /** Per-instance phase, so two squiggles on screen don't sway in step. */
  phase: number;
};

const TAU = Math.PI * 2;

type Pose = {
  turns: number;
  loop: number;
  span: number;
  bow: number;
  tilt: number;
  /** How sharply the loops swell towards the middle (higher keeps the ends flatter). */
  swell: number;
  /** How much it may sway: a long strip tilting even slightly would leave its frame. */
  sway: number;
};

/**
 * The squiggle's form for a frame. Three, like a typeface's optical sizes:
 *   small    one clear loop with a tail either side, so it still reads at 12–18px
 *   square   a big loop and a small curl, the agent's face
 *   strip    a hand-drawn wavy line the full width of the frame, for working lines
 */
function pose(frame: SquiggleFrame): Pose {
  const aspect = frame.width / frame.height;
  if (aspect >= 3) {
    const a = Math.min(80, aspect);
    return { turns: a * 0.42, loop: 0.3, span: a, bow: 0, tilt: 0, swell: 0.35, sway: 0 };
  }
  const a = Math.max(1, aspect);
  const wide = Math.min(1, (a - 1) / 2);
  if (Math.min(frame.width, frame.height) <= 18)
    return {
      turns: 1.62 + (a - 1) * 0.9,
      loop: 0.42 - wide * 0.08,
      span: 0.82 + (a - 1),
      bow: 0.06,
      tilt: -0.12 * (1 - wide),
      swell: 0.7,
      sway: 1,
    };
  return {
    turns: 2.35 + (a - 1) * 0.95,
    loop: 0.34 - wide * 0.06,
    span: 0.92 + (a - 1),
    // A small bow, so the line feels drawn by a hand rather than plotted.
    bow: 0.1 - wide * 0.06,
    tilt: -0.16 * (1 - wide),
    swell: 0.8,
    sway: 1,
  };
}

function centerline(frame: SquiggleFrame, drift: Drift): Point[] {
  const p = pose(frame);
  const { time, phase } = drift;
  // Slow, small, and never in sync: the loops breathe, the line sways, the start wanders.
  const breathe =
    1 + p.sway * (0.06 * Math.sin(time * 0.9 + phase) + 0.03 * Math.sin(time * 1.7 + phase * 2));
  const sway = p.sway * 0.045 * Math.sin(time * 0.55 + phase * 1.3);
  const roll = 0.35 * Math.sin(time * 0.4 + phase * 0.7);
  const cos = Math.cos(p.tilt + sway);
  const sin = Math.sin(p.tilt + sway);
  // Enough samples for every turn to stay round.
  const samples = Math.max(72, Math.ceil(p.turns * 18));
  const points: Point[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const theta = TAU * p.turns * t + roll - Math.PI / 2;
    const r = p.loop * breathe * Math.sin(Math.PI * t) ** p.swell;
    const x = p.span * (t - 0.5) - r * Math.cos(theta);
    const y = -r * Math.sin(theta) - p.bow * Math.sin(Math.PI * t) + p.bow * 0.5;
    points.push([x * cos - y * sin, x * sin + y * cos]);
  }
  return points;
}

/** Stroke width for a frame: sturdy when small, finer as it grows. */
export function strokeFor(frame: SquiggleFrame): number {
  const short = Math.min(frame.width, frame.height);
  if (frame.width / frame.height >= 3) return Math.max(1.5, Math.min(2.4, short * 0.2));
  return Math.max(1.45, Math.min(4.2, short * 0.1 + 0.1));
}

type Fit = { scale: number; dx: number; dy: number };

const fits = new Map<string, Fit>();

/**
 * Scale and offset that put the still pose inside the frame with room for the stroke and for the
 * drift, worked out once per frame shape so a moving squiggle never rescales itself.
 */
function fitFor(frame: SquiggleFrame, stroke: number): Fit {
  const key = `${frame.width}x${frame.height}:${stroke}`;
  const cached = fits.get(key);
  if (cached) return cached;
  const points = centerline(frame, { time: 0, phase: 0 });
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  // Room for half the stroke on each side, plus a little for the breathing loops.
  const pad = stroke / 2 + 0.5;
  const w = (maxX - minX) * 1.08;
  const h = (maxY - minY) * 1.1;
  const scale = Math.min((frame.width - pad * 2) / w, (frame.height - pad * 2) / h);
  const fit = {
    scale,
    dx: frame.width / 2 - ((minX + maxX) / 2) * scale,
    dy: frame.height / 2 - ((minY + maxY) / 2) * scale,
  };
  if (fits.size > 64) fits.clear();
  fits.set(key, fit);
  return fit;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The squiggle as an SVG path: a smooth curve through the samples (quadratic segments through
 * the midpoints, which keeps every join tangent-continuous).
 */
export function squigglePath(frame: SquiggleFrame, drift: Drift = { time: 0, phase: 0 }): string {
  const stroke = strokeFor(frame);
  const { scale, dx, dy } = fitFor(frame, stroke);
  const pts = centerline(frame, drift).map(([x, y]) => [x * scale + dx, y * scale + dy] as const);
  const first = pts[0]!;
  let d = `M${r2(first[0])} ${r2(first[1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const n = pts[i + 1]!;
    d += `Q${r2(p[0])} ${r2(p[1])} ${r2((p[0] + n[0]) / 2)} ${r2((p[1] + n[1]) / 2)}`;
  }
  const last = pts[pts.length - 1]!;
  d += `L${r2(last[0])} ${r2(last[1])}`;
  return d;
}

const stills = new Map<string, string>();

/** The still pose, cached: marks in menus and lists draw the same path again and again. */
export function stillPath(frame: SquiggleFrame): string {
  const key = `${frame.width}x${frame.height}`;
  let d = stills.get(key);
  if (!d) {
    d = squigglePath(frame);
    if (stills.size > 64) stills.clear();
    stills.set(key, d);
  }
  return d;
}

// ---------------------------------------------------------------------------------------------
// The working sweep: purple runs along the line from its start to its tip, and grey follows it.

/** One full sweep, in seconds. */
export const SWEEP_SECONDS = 1.9;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/**
 * Where the purple run is, as fractions of the line's length, `u` of the way through a sweep.
 * The head leaves first and the tail sets off once the head is well on its way, so the purple
 * grows from the start, travels, and drains out of the tip.
 */
export function sweepAt(u: number): { from: number; to: number } {
  const head = easeInOut(clamp01(u / 0.62));
  const tail = easeInOut(clamp01((u - 0.34) / 0.66));
  return { from: tail, to: head };
}
