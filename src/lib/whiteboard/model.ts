/**
 * Whiteboard scene model. Pure data and reducers, shared by the editor canvas, the Yjs
 * binding and the server-side export. Shapes keep colour *names*, never CSS values, so a
 * board re-themes itself (default ink is black on light pages and white on dark ones).
 */

export const WB_COLORS = [
  "default",
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
] as const;
export type WbColor = (typeof WB_COLORS)[number];

/** Stroke widths offered by the toolbar, in world units. */
export const WB_SIZES = [2, 4, 8] as const;

export const SHAPE_TYPES = [
  "pen",
  "highlighter",
  "line",
  "arrow",
  "rect",
  "ellipse",
  "text",
  "sticky",
] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

/**
 * Every shape is positioned by (x, y). Pens, lines and arrows keep their points relative
 * to that origin as a flat [x0, y0, x1, y1, …] list, so moving a stroke rewrites two
 * numbers instead of every point. Boxes (rect, ellipse, text, sticky) use w/h.
 */
export type Shape = {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  w: number;
  h: number;
  points: number[];
  color: WbColor;
  size: number;
  fill: boolean;
  text: string;
  z: number;
};

export type Scene = Record<string, Shape>;

export const MAX_POINTS = 4000;
export const MAX_TEXT = 4000;
export const MAX_COORD = 1_000_000;
export const STICKY_SIZE = 180;
export const TEXT_FONT = 16;
export const STICKY_FONT = 15;
export const LINE_HEIGHT = 1.35;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const num = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(-MAX_COORD, Math.min(MAX_COORD, value))
    : fallback;

export const isColor = (value: unknown): value is WbColor =>
  typeof value === "string" && (WB_COLORS as readonly string[]).includes(value);

export const isShapeType = (value: unknown): value is ShapeType =>
  typeof value === "string" && (SHAPE_TYPES as readonly string[]).includes(value);

/** Validates a shape that arrived from the network or storage; returns null when unusable. */
export function sanitizeShape(raw: unknown, idHint?: string): Shape | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id : idHint;
  if (!id || !isShapeType(raw.type)) return null;
  const points = Array.isArray(raw.points)
    ? raw.points.slice(0, MAX_POINTS).map((p) => num(p))
    : [];
  if (points.length % 2) points.pop();
  const type = raw.type;
  if ((type === "pen" || type === "highlighter") && points.length < 2) return null;
  if ((type === "line" || type === "arrow") && points.length !== 4) return null;
  return {
    id,
    type,
    x: num(raw.x),
    y: num(raw.y),
    w: Math.abs(num(raw.w)),
    h: Math.abs(num(raw.h)),
    points,
    color: isColor(raw.color) ? raw.color : "default",
    size: Math.max(1, Math.min(48, num(raw.size, 2))),
    fill: raw.fill === true,
    text: typeof raw.text === "string" ? raw.text.slice(0, MAX_TEXT) : "",
    z: num(raw.z),
  };
}

export const newShapeId = (): string => {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  // Lower-case base36, deliberately not 26 characters, so the page document's file-claim
  // scanner never mistakes a shape id for a file id.
  return `s${Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("")}`;
};

export function makeShape(partial: Partial<Shape> & Pick<Shape, "type">): Shape {
  return {
    id: partial.id ?? newShapeId(),
    type: partial.type,
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    w: partial.w ?? 0,
    h: partial.h ?? 0,
    points: partial.points ?? [],
    color: partial.color ?? "default",
    size: partial.size ?? 2,
    fill: partial.fill ?? false,
    text: partial.text ?? "",
    z: partial.z ?? 0,
  };
}

/** Paint order: z, then id so every peer agrees on ties. */
export function sortShapes(scene: Scene | Shape[]): Shape[] {
  const list = Array.isArray(scene) ? [...scene] : Object.values(scene);
  return list.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function nextZ(scene: Scene): number {
  let max = 0;
  for (const shape of Object.values(scene)) if (shape.z > max) max = shape.z;
  return Math.floor(max) + 1;
}

export type SceneOp =
  | { type: "put"; shapes: Shape[] }
  | { type: "delete"; ids: string[] }
  | { type: "move"; ids: string[]; dx: number; dy: number }
  | { type: "clear" };

export function translateShape(shape: Shape, dx: number, dy: number): Shape {
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

/** Pure reducer; the Yjs binding mirrors it shape by shape so peers merge cleanly. */
export function applySceneOp(scene: Scene, op: SceneOp): Scene {
  switch (op.type) {
    case "put": {
      const next = { ...scene };
      for (const shape of op.shapes) next[shape.id] = shape;
      return next;
    }
    case "delete": {
      if (!op.ids.some((id) => id in scene)) return scene;
      const next = { ...scene };
      for (const id of op.ids) delete next[id];
      return next;
    }
    case "move": {
      if (!op.dx && !op.dy) return scene;
      const next = { ...scene };
      for (const id of op.ids) {
        const shape = next[id];
        if (shape) next[id] = translateShape(shape, op.dx, op.dy);
      }
      return next;
    }
    case "clear":
      return Object.keys(scene).length ? {} : scene;
  }
}

/** Expands a SceneOp into the per-shape writes a Y.Map needs: [id, shape | null]. */
export function opWrites(scene: Scene, op: SceneOp): [string, Shape | null][] {
  switch (op.type) {
    case "put":
      return op.shapes.map((shape) => [shape.id, shape]);
    case "delete":
      return op.ids.filter((id) => id in scene).map((id) => [id, null]);
    case "move":
      if (!op.dx && !op.dy) return [];
      return op.ids
        .filter((id) => scene[id])
        .map((id) => [id, translateShape(scene[id]!, op.dx, op.dy)]);
    case "clear":
      return Object.keys(scene).map((id) => [id, null]);
  }
}

/* ------------------------------------------------------------------ colours ---- */

export type Palette = { ink: Record<WbColor, string>; tint: Record<WbColor, string> };

/** Static palettes (mirroring src/ui/tokens.css) for exports that have no CSS variables. */
export const PALETTES: Record<"light" | "dark", Palette & { bg: string }> = {
  light: {
    bg: "#ffffff",
    ink: {
      default: "#37352f",
      gray: "#787774",
      red: "#d44c47",
      orange: "#d9730d",
      yellow: "#cb912f",
      green: "#448361",
      blue: "#337ea9",
      purple: "#9065b0",
      pink: "#c14c8a",
    },
    tint: {
      default: "#f1f1ef",
      gray: "#f1f1ef",
      red: "#fdebec",
      orange: "#fbecdd",
      yellow: "#fbf3db",
      green: "#edf3ec",
      blue: "#e7f3f8",
      purple: "#f6f3f9",
      pink: "#faf1f5",
    },
  },
  dark: {
    bg: "#191919",
    ink: {
      default: "rgba(255, 255, 255, 0.81)",
      gray: "#9b9b9b",
      red: "#df5452",
      orange: "#c77d48",
      yellow: "#ca9849",
      green: "#529e72",
      blue: "#5e87c9",
      purple: "#9d68d3",
      pink: "#d15796",
    },
    tint: {
      default: "#2f2f2f",
      gray: "#2f2f2f",
      red: "#522e2a",
      orange: "#5c3b23",
      yellow: "#564328",
      green: "#243d30",
      blue: "#143a4e",
      purple: "#3c2d49",
      pink: "#4e2c3c",
    },
  },
};

/** Ink resolved through the theme tokens: "default" follows --text-primary. */
export const inkVar = (color: WbColor): string =>
  color === "default" ? "var(--text-primary)" : `var(--color-text-${color})`;

/** Fill tint for filled shapes and stickies ("default" is a neutral gray; tokens have no default tint). */
export const tintVar = (color: WbColor): string =>
  `var(--color-bg-${color === "default" ? "gray" : color})`;

/** A "default" sticky note is yellow, like paper. */
export const stickyTint = (color: WbColor): WbColor => (color === "default" ? "yellow" : color);

export type ColorResolver = { ink: (c: WbColor) => string; tint: (c: WbColor) => string };

export const cssColors: ColorResolver = { ink: inkVar, tint: tintVar };

export const paletteColors = (palette: Palette): ColorResolver => ({
  ink: (c) => palette.ink[c],
  tint: (c) => palette.tint[c],
});

/** Ids of every whiteboard block in a block tree. */
export function whiteboardBlockIds(blocks: unknown, out = new Set<string>()): Set<string> {
  if (!Array.isArray(blocks)) return out;
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const { id, type, children } = block as { id?: unknown; type?: unknown; children?: unknown };
    if (type === "whiteboard" && typeof id === "string") out.add(id);
    whiteboardBlockIds(children, out);
  }
  return out;
}
