/**
 * The shape of the AI squiggle, as plain maths so the mark renders the same on the server and in
 * the browser.
 *
 * One hand-drawn stroke: a hook in from the top left, a loop on the left, a loop at the bottom,
 * a tall loop up on the right and a tail out, drawn as a smooth curve through a few dozen points
 * and fitted to its frame.
 */

export type Point = readonly [number, number];

export type SquiggleFrame = {
  /** Frame width and height in px; the viewBox is the same, so strokes are in px too. */
  width: number;
  height: number;
};

/**
 * The stroke, on a 512 grid, in drawing order. Points sit about a loop's quarter-turn apart so
 * the curve through them stays round.
 */
const GLYPH: readonly Point[] = [
  [24, 112],
  [56, 66],
  [104, 46],
  [158, 64],
  [196, 114],
  [206, 182],
  [184, 262],
  [140, 320],
  [92, 322],
  [66, 270],
  [80, 196],
  [138, 150],
  [214, 148],
  [284, 186],
  [320, 256],
  [324, 338],
  [296, 424],
  [240, 478],
  [180, 476],
  [158, 422],
  [196, 354],
  [282, 296],
  [370, 232],
  [420, 172],
  [440, 104],
  [424, 42],
  [380, 26],
  [348, 62],
  [352, 128],
  [388, 186],
  [438, 222],
  [490, 236],
];

/** Catmull-Rom through the points, as cubic Bézier segments: [start, c1, c2, end] each. */
function segments(points: Point[]): [Point, Point, Point, Point][] {
  const out: [Point, Point, Point, Point][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    out.push([
      p1,
      [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6],
      [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6],
      p2,
    ]);
  }
  return out;
}

/** Points along the curve, for measuring its extent. */
function trace(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const [a, b, c, d] of segments(points))
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      out.push([
        u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
        u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1],
      ]);
    }
  return out;
}

/** Stroke width for a frame: sturdy when small, finer as it grows. */
export function strokeFor(frame: SquiggleFrame): number {
  const short = Math.min(frame.width, frame.height);
  // Tiny (the squiggle off the agent's shoulder) needs a finer line or the loops fill in.
  if (short < 12) return Math.max(0.9, short * 0.12);
  return Math.max(1.4, Math.min(4, short * 0.085 + 0.2));
}

type Fit = { scale: number; dx: number; dy: number };

const fits = new Map<string, Fit>();

/** Scale and offset that put the glyph inside the frame with room for the stroke. */
function fitFor(frame: SquiggleFrame, stroke: number): Fit {
  const key = `${frame.width}x${frame.height}:${stroke}`;
  const cached = fits.get(key);
  if (cached) return cached;
  const points = trace([...GLYPH]);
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
  // Room for half the stroke on each side.
  const pad = stroke / 2 + 0.5;
  const w = (maxX - minX) * 1.04;
  const h = (maxY - minY) * 1.04;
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

/** The squiggle as an SVG path: cubic segments through the glyph's points. */
function squigglePath(frame: SquiggleFrame): string {
  const { scale, dx, dy } = fitFor(frame, strokeFor(frame));
  const at = ([x, y]: Point) => `${r2(x * scale + dx)} ${r2(y * scale + dy)}`;
  const parts = segments([...GLYPH]);
  let d = `M${at(parts[0]![0])}`;
  for (const [, b, c, e] of parts) d += `C${at(b)} ${at(c)} ${at(e)}`;
  return d;
}

const stills = new Map<string, string>();

/** The squiggle for a frame, cached: marks in menus and lists draw the same path again and again. */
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
