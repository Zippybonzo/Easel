export type CellPos = { r: number; c: number };
export type GridRange = { r0: number; r1: number; c0: number; c1: number };

export type MoveKey =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Tab"
  | "ShiftTab"
  | "Enter"
  | "ShiftEnter"
  | "Home"
  | "End";

export const rangeOf = (a: CellPos, b: CellPos): GridRange => ({
  r0: Math.min(a.r, b.r),
  r1: Math.max(a.r, b.r),
  c0: Math.min(a.c, b.c),
  c1: Math.max(a.c, b.c),
});

export const inRange = (range: GridRange | null, r: number, c: number): boolean =>
  !!range && r >= range.r0 && r <= range.r1 && c >= range.c0 && c <= range.c1;

export const rangeHeight = (range: GridRange) => range.r1 - range.r0 + 1;
export const rangeWidth = (range: GridRange) => range.c1 - range.c0 + 1;
export const rangeCells = (range: GridRange) => rangeHeight(range) * rangeWidth(range);
export const isSingleCell = (range: GridRange) => range.r0 === range.r1 && range.c0 === range.c1;
export const samePos = (a: CellPos, b: CellPos) => a.r === b.r && a.c === b.c;

export const clampPos = (pos: CellPos, rows: number, cols: number): CellPos => ({
  r: Math.max(0, Math.min(rows - 1, pos.r)),
  c: Math.max(0, Math.min(cols - 1, pos.c)),
});

export const clampRange = (range: GridRange, rows: number, cols: number): GridRange => ({
  r0: Math.max(0, Math.min(rows - 1, range.r0)),
  r1: Math.max(0, Math.min(rows - 1, range.r1)),
  c0: Math.max(0, Math.min(cols - 1, range.c0)),
  c1: Math.max(0, Math.min(cols - 1, range.c1)),
});

export function movePos(
  pos: CellPos,
  key: MoveKey,
  rows: number,
  cols: number,
  options: { jump?: boolean } = {},
): CellPos {
  if (rows <= 0 || cols <= 0) return pos;
  const { r, c } = clampPos(pos, rows, cols);
  const jump = !!options.jump;
  switch (key) {
    case "ArrowUp":
      return { r: jump ? 0 : Math.max(0, r - 1), c };
    case "ArrowDown":
    case "Enter":
      return { r: jump ? rows - 1 : Math.min(rows - 1, r + 1), c };
    case "ShiftEnter":
      return { r: Math.max(0, r - 1), c };
    case "ArrowLeft":
      return { r, c: jump ? 0 : Math.max(0, c - 1) };
    case "ArrowRight":
      return { r, c: jump ? cols - 1 : Math.min(cols - 1, c + 1) };
    case "Home":
      return { r: jump ? 0 : r, c: 0 };
    case "End":
      return { r: jump ? rows - 1 : r, c: cols - 1 };
    case "Tab":
      if (c < cols - 1) return { r, c: c + 1 };
      return r < rows - 1 ? { r: r + 1, c: 0 } : { r, c };
    case "ShiftTab":
      if (c > 0) return { r, c: c - 1 };
      return r > 0 ? { r: r - 1, c: cols - 1 } : { r, c };
  }
}

export function moveKeyOf(event: {
  key: string;
  shiftKey: boolean;
}): MoveKey | null {
  switch (event.key) {
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight":
    case "Home":
    case "End":
      return event.key;
    case "Tab":
      return event.shiftKey ? "ShiftTab" : "Tab";
    case "Enter":
      return event.shiftKey ? "ShiftEnter" : "Enter";
    default:
      return null;
  }
}

export function toggleRowSelection(
  order: string[],
  selected: ReadonlySet<string>,
  id: string,
  anchor: string | null,
  shift: boolean,
): Set<string> {
  const next = new Set(selected);
  const to = order.indexOf(id);
  const from = anchor ? order.indexOf(anchor) : -1;
  if (shift && from >= 0 && to >= 0) {
    const on = !selected.has(id) || !selected.has(anchor!);
    const [lo, hi] = from < to ? [from, to] : [to, from];
    for (let i = lo; i <= hi; i++) {
      if (on) next.add(order[i]!);
      else next.delete(order[i]!);
    }
    return next;
  }
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function tileMatrix<T>(matrix: T[][], target: GridRange | null): T[][] {
  if (!target || !matrix.length) return matrix;
  const h = matrix.length;
  const w = Math.max(...matrix.map((row) => row.length));
  const th = rangeHeight(target);
  const tw = rangeWidth(target);
  if ((h === th && w === tw) || th < h || tw < w || th % h || tw % w) return matrix;
  const out: T[][] = [];
  for (let i = 0; i < th; i++) {
    const src = matrix[i % h]!;
    const row: T[] = [];
    for (let j = 0; j < tw; j++) row.push(src[j % w] ?? (src[0] as T));
    out.push(row);
  }
  return out;
}

export function isPrintableKey(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): boolean {
  return event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
}
