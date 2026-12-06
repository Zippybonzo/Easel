import {
  LINE_HEIGHT,
  STICKY_FONT,
  type Scene,
  type Shape,
  type ShapeType,
  TEXT_FONT,
  sortShapes,
} from "./model";

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type View = { x: number; y: number; zoom: number };

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export const clampZoom = (zoom: number): number =>
  Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(zoom) ? zoom : 1));

/* ---------------------------------------------------------------- viewport ---- */

/** View maps world → screen as screen = (world - view.xy) * zoom. */
export const screenToWorld = (view: View, p: Point): Point => ({
  x: p.x / view.zoom + view.x,
  y: p.y / view.zoom + view.y,
});

export const worldToScreen = (view: View, p: Point): Point => ({
  x: (p.x - view.x) * view.zoom,
  y: (p.y - view.y) * view.zoom,
});

/** Zoom by `factor` keeping the world point under `screen` fixed. */
export function zoomAt(view: View, factor: number, screen: Point): View {
  const zoom = clampZoom(view.zoom * factor);
  const anchor = screenToWorld(view, screen);
  return { zoom, x: anchor.x - screen.x / zoom, y: anchor.y - screen.y / zoom };
}

export const panBy = (view: View, dxScreen: number, dyScreen: number): View => ({
  ...view,
  x: view.x - dxScreen / view.zoom,
  y: view.y - dyScreen / view.zoom,
});

/** A view that shows `bounds` centred in a viewport of `width`×`height`, never above 1×. */
export function fitView(bounds: Rect | null, width: number, height: number, padding = 32): View {
  if (!bounds || width <= 0 || height <= 0) return { x: -width / 2, y: -height / 2, zoom: 1 };
  const availableW = Math.max(1, width - padding * 2);
  const availableH = Math.max(1, height - padding * 2);
  const zoom = clampZoom(
    Math.min(1, availableW / Math.max(bounds.w, 1), availableH / Math.max(bounds.h, 1)),
  );
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  return { zoom, x: cx - width / 2 / zoom, y: cy - height / 2 / zoom };
}

/* -------------------------------------------------------------- rectangles ---- */

export const rectFromPoints = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});

export const rectsIntersect = (a: Rect, b: Rect): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

export const rectContains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;

export function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x1 = Number.POSITIVE_INFINITY;
  let y1 = Number.POSITIVE_INFINITY;
  let x2 = Number.NEGATIVE_INFINITY;
  let y2 = Number.NEGATIVE_INFINITY;
  for (const r of rects) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Geometry of a line, arrow, rectangle or ellipse dragged from `a` to `b`. */
export function dragShape(
  type: ShapeType,
  a: Point,
  b: Point,
): Pick<Shape, "x" | "y" | "w" | "h" | "points"> {
  if (type === "line" || type === "arrow")
    return { x: a.x, y: a.y, w: 0, h: 0, points: [0, 0, b.x - a.x, b.y - a.y] };
  const r = rectFromPoints(a, b);
  return { x: r.x, y: r.y, w: r.w, h: r.h, points: [] };
}

/** Shift-constrain: square boxes, and lines snapped to 45° steps. */
export function constrain(origin: Point, p: Point, mode: "box" | "angle"): Point {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  if (mode === "box") {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: origin.x + Math.sign(dx || 1) * side, y: origin.y + Math.sign(dy || 1) * side };
  }
  const length = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: origin.x + Math.cos(angle) * length, y: origin.y + Math.sin(angle) * length };
}

/* -------------------------------------------------------------------- text ---- */

const charWidth = (font: number) => font * 0.56;

/** Greedy word wrap using an average glyph width; deterministic on server and client. */
export function wrapText(text: string, width: number, font: number): string[] {
  const max = Math.max(1, Math.floor(width / charWidth(font)));
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (!word) continue;
      if ((line + word).length <= max) {
        line += word;
        continue;
      }
      if (line.trim()) lines.push(line.trimEnd());
      line = /^\s+$/.test(word) ? "" : word;
      while (line.length > max) {
        lines.push(line.slice(0, max));
        line = line.slice(max);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** Size of a free-text label from its content. */
export function measureText(text: string, font = TEXT_FONT): { w: number; h: number } {
  const lines = (text || " ").split("\n");
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 1);
  return {
    w: Math.ceil(longest * charWidth(font) + 8),
    h: Math.ceil(lines.length * font * LINE_HEIGHT + 8),
  };
}

export const textFont = (shape: Shape): number =>
  shape.type === "sticky" ? STICKY_FONT : Math.max(TEXT_FONT, shape.size * 4 + 8);

/* ------------------------------------------------------------------ bounds ---- */

function pointsBounds(points: number[]): Rect {
  let x1 = Number.POSITIVE_INFINITY;
  let y1 = Number.POSITIVE_INFINITY;
  let x2 = Number.NEGATIVE_INFINITY;
  let y2 = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < points.length; i += 2) {
    x1 = Math.min(x1, points[i]!);
    y1 = Math.min(y1, points[i + 1]!);
    x2 = Math.max(x2, points[i]!);
    y2 = Math.max(y2, points[i + 1]!);
  }
  if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const strokeWidth = (shape: Shape): number =>
  shape.type === "highlighter" ? shape.size * 4 : shape.size;

/** World-space bounds including half the stroke, so selection boxes hug the ink. */
export function shapeBounds(shape: Shape): Rect {
  if (shape.points.length && shape.type !== "rect" && shape.type !== "ellipse") {
    const box = pointsBounds(shape.points);
    const pad = strokeWidth(shape) / 2 + (shape.type === "arrow" ? shape.size * 3 : 0);
    return {
      x: shape.x + box.x - pad,
      y: shape.y + box.y - pad,
      w: box.w + pad * 2,
      h: box.h + pad * 2,
    };
  }
  const pad = shape.type === "rect" || shape.type === "ellipse" ? shape.size / 2 : 0;
  return { x: shape.x - pad, y: shape.y - pad, w: shape.w + pad * 2, h: shape.h + pad * 2 };
}

export function sceneBounds(scene: Scene | Shape[]): Rect | null {
  return unionRects((Array.isArray(scene) ? scene : Object.values(scene)).map(shapeBounds));
}

/* ------------------------------------------------------------- hit testing ---- */

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq))
    : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function nearPolyline(shape: Shape, p: Point, reach: number): boolean {
  const pts = shape.points;
  if (pts.length === 2)
    return Math.hypot(p.x - shape.x - pts[0]!, p.y - shape.y - pts[1]!) <= reach;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const a = { x: shape.x + pts[i]!, y: shape.y + pts[i + 1]! };
    const b = { x: shape.x + pts[i + 2]!, y: shape.y + pts[i + 3]! };
    if (distanceToSegment(p, a, b) <= reach) return true;
  }
  return false;
}

/** Does point `p` (world units) touch `shape`? `tolerance` is extra reach in world units. */
export function hitTest(shape: Shape, p: Point, tolerance = 4): boolean {
  const reach = strokeWidth(shape) / 2 + tolerance;
  switch (shape.type) {
    case "pen":
    case "highlighter":
    case "line":
    case "arrow":
      return nearPolyline(shape, p, reach);
    case "text":
    case "sticky": {
      const b = shapeBounds(shape);
      return rectContains(
        { x: b.x - tolerance, y: b.y - tolerance, w: b.w + tolerance * 2, h: b.h + tolerance * 2 },
        { x: p.x, y: p.y, w: 0, h: 0 },
      );
    }
    case "rect": {
      const inside =
        p.x >= shape.x - reach &&
        p.x <= shape.x + shape.w + reach &&
        p.y >= shape.y - reach &&
        p.y <= shape.y + shape.h + reach;
      if (!inside) return false;
      if (shape.fill) return true;
      const innerX = p.x > shape.x + reach && p.x < shape.x + shape.w - reach;
      const innerY = p.y > shape.y + reach && p.y < shape.y + shape.h - reach;
      return !(innerX && innerY);
    }
    case "ellipse": {
      const rx = shape.w / 2;
      const ry = shape.h / 2;
      const cx = shape.x + rx;
      const cy = shape.y + ry;
      if (rx < 1 || ry < 1) return Math.hypot(p.x - cx, p.y - cy) <= reach + Math.max(rx, ry);
      const outer = ((p.x - cx) / (rx + reach)) ** 2 + ((p.y - cy) / (ry + reach)) ** 2;
      if (outer > 1) return false;
      if (shape.fill || rx <= reach || ry <= reach) return true;
      const inner = ((p.x - cx) / (rx - reach)) ** 2 + ((p.y - cy) / (ry - reach)) ** 2;
      return inner >= 1;
    }
  }
}

/** Topmost shape under `p`, or null. */
export function shapeAt(scene: Scene, p: Point, tolerance = 4): Shape | null {
  const ordered = sortShapes(scene);
  for (let i = ordered.length - 1; i >= 0; i--)
    if (hitTest(ordered[i]!, p, tolerance)) return ordered[i]!;
  return null;
}

/** Ids of every shape the marquee fully encloses (or merely touches, when `touch`). */
export function shapesInRect(scene: Scene, rect: Rect, touch = false): string[] {
  return sortShapes(scene)
    .filter((shape) => {
      const b = shapeBounds(shape);
      return touch ? rectsIntersect(rect, b) : rectContains(rect, b);
    })
    .map((shape) => shape.id);
}

/** Every shape the eraser's path from `a` to `b` touches. */
export function erasedBy(scene: Scene, a: Point, b: Point, radius: number): string[] {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(radius, 1)));
  const hit = new Set<string>();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    for (const shape of Object.values(scene))
      if (!hit.has(shape.id) && hitTest(shape, p, radius)) hit.add(shape.id);
  }
  return [...hit];
}

/* --------------------------------------------------------------- smoothing ---- */

/** Ramer–Douglas–Peucker on a flat point list. Keeps endpoints. */
export function simplifyPoints(points: number[], tolerance: number): number[] {
  const count = points.length / 2;
  if (count <= 2 || tolerance <= 0) return points.slice();
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: [number, number][] = [[0, count - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const a = { x: points[first * 2]!, y: points[first * 2 + 1]! };
    const b = { x: points[last * 2]!, y: points[last * 2 + 1]! };
    let worst = -1;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = distanceToSegment({ x: points[i * 2]!, y: points[i * 2 + 1]! }, a, b);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index !== -1 && worst > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) if (keep[i]) out.push(points[i * 2]!, points[i * 2 + 1]!);
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A smooth SVG path through the points: quadratic curves whose control points are the
 * samples and whose ends are the midpoints between them (the classic "midpoint" spline).
 */
export function smoothPath(points: number[], ox = 0, oy = 0): string {
  const n = points.length / 2;
  if (n === 0) return "";
  const px = (i: number) => round(points[i * 2]! + ox);
  const py = (i: number) => round(points[i * 2 + 1]! + oy);
  if (n === 1) return `M${px(0)} ${py(0)}l0.01 0`;
  if (n === 2) return `M${px(0)} ${py(0)}L${px(1)} ${py(1)}`;
  let d = `M${px(0)} ${py(0)}`;
  for (let i = 1; i < n - 1; i++) {
    const mx = round((points[i * 2]! + points[(i + 1) * 2]!) / 2 + ox);
    const my = round((points[i * 2 + 1]! + points[(i + 1) * 2 + 1]!) / 2 + oy);
    d += `Q${px(i)} ${py(i)} ${mx} ${my}`;
  }
  d += `L${px(n - 1)} ${py(n - 1)}`;
  return d;
}

/** Turn raw absolute pointer samples into a stored pen shape's origin + relative points. */
export function finishStroke(
  raw: number[],
  tolerance: number,
): { x: number; y: number; points: number[] } {
  const simplified = simplifyPoints(raw, tolerance);
  const x = round(simplified[0] ?? 0);
  const y = round(simplified[1] ?? 0);
  const points: number[] = [];
  for (let i = 0; i + 1 < simplified.length; i += 2)
    points.push(round(simplified[i]! - x), round(simplified[i + 1]! - y));
  return { x, y, points };
}

/** Arrow head as two short wings at (x2, y2), pointing away from (x1, y1). */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.max(8, size * 4);
  const spread = Math.PI / 7;
  const a = {
    x: x2 - length * Math.cos(angle - spread),
    y: y2 - length * Math.sin(angle - spread),
  };
  const b = {
    x: x2 - length * Math.cos(angle + spread),
    y: y2 - length * Math.sin(angle + spread),
  };
  return `M${round(a.x)} ${round(a.y)}L${round(x2)} ${round(y2)}L${round(b.x)} ${round(b.y)}`;
}
