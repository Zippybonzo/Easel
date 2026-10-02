// Pixel hinting for icon outlines. Phosphor puts every straight edge on an 8-unit grid, so at
// the 16px design size an edge sits either on a pixel boundary (crisp on 1x screens) or half
// way across a pixel (a two-pixel grey smear). Shifting a glyph by half a pixel swaps the two,
// and costs nothing on 2x screens, where both are whole device pixels. `pixelHint` measures
// how much straight edge falls on each and returns the shift, in px, that puts more of it on
// pixel boundaries.

type Edge = { axis: 0 | 1; at: number; length: number };

const TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g;
const ARITY: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

export function straightEdges(d: string): Edge[] {
  const tokens = d.match(TOKEN) ?? [];
  const edges: Edge[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let command = "";
  let i = 0;
  const line = (nx: number, ny: number) => {
    if (nx === x && ny !== y) edges.push({ axis: 0, at: x, length: Math.abs(ny - y) });
    if (ny === y && nx !== x) edges.push({ axis: 1, at: y, length: Math.abs(nx - x) });
    x = nx;
    y = ny;
  };
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i]!)) command = tokens[i++]!;
    const upper = command.toUpperCase();
    const relative = command !== upper;
    if (upper === "Z") {
      line(startX, startY);
      command = "";
      continue;
    }
    const arity = ARITY[upper];
    if (arity === undefined) throw new Error(`unsupported path command ${command}`);
    const args = tokens.slice(i, i + arity).map(Number);
    if (args.length < arity || args.some(Number.isNaN)) break;
    i += arity;
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    if (upper === "M") {
      x = args[0]! + ox;
      y = args[1]! + oy;
      startX = x;
      startY = y;
      command = relative ? "l" : "L";
    } else if (upper === "L") line(args[0]! + ox, args[1]! + oy);
    else if (upper === "H") line(args[0]! + ox, y);
    else if (upper === "V") line(x, args[0]! + oy);
    else {
      x = args[arity - 2]! + ox;
      y = args[arity - 1]! + oy;
    }
  }
  return edges;
}

const near = (value: number, target: number, cell: number) => {
  const r = ((value % cell) + cell) % cell;
  return Math.min(Math.abs(r - target), cell - Math.abs(r - target)) < cell / 32;
};

/** Half-pixel shift [x, y] that moves most straight edges onto pixel boundaries at 16px. */
export function pixelHint(paths: readonly string[], grid = 256): [number, number] {
  const cell = grid / 16;
  const score = [
    [0, 0],
    [0, 0],
  ] as [[number, number], [number, number]];
  for (const d of paths)
    for (const edge of straightEdges(d)) {
      if (near(edge.at, 0, cell)) score[edge.axis][0] += edge.length;
      else if (near(edge.at, cell / 2, cell)) score[edge.axis][1] += edge.length;
    }
  return [score[0][1] > score[0][0] ? 0.5 : 0, score[1][1] > score[1][0] ? 0.5 : 0];
}
