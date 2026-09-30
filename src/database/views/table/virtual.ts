export type Span = { start: number; end: number };

export function rowSpan(span: Span, count: number, printing: boolean): Span {
  if (!printing) return span;
  return { start: 0, end: Math.max(0, count) };
}

export function prefixOffsets(sizes: ArrayLike<number>): Float64Array {
  const out = new Float64Array(sizes.length + 1);
  for (let i = 0; i < sizes.length; i++) out[i + 1] = out[i]! + sizes[i]!;
  return out;
}

export function indexAt(offsets: ArrayLike<number>, y: number): number {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  if (y <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function visibleSpan(
  offsets: ArrayLike<number>,
  from: number,
  to: number,
  overscan = 0,
): Span {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const total = offsets[count]!;
  const a = Math.min(Math.max(0, from), total);
  const b = Math.min(Math.max(0, to), total);
  if (b <= a) {
    if (to <= 0) return { start: 0, end: Math.min(count, overscan) };
    return { start: Math.max(0, count - overscan), end: count };
  }
  const first = indexAt(offsets, a);
  const last = indexAt(offsets, b - 0.001);
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + 1 + overscan) };
}

export type ColumnWindow = {
  start: number;
  end: number;
  before: number;
  after: number;
  virtual: boolean;
};

export function columnWindow(input: {
  widths: number[];
  frozen: number;
  scrollLeft: number;
  viewport: number;
  origin?: number;
  threshold?: number;
  overscanPx?: number;
}): ColumnWindow {
  const { widths } = input;
  const frozen = Math.max(0, Math.min(input.frozen, widths.length));
  const threshold = input.threshold ?? 30;
  if (widths.length <= threshold || input.viewport <= 0)
    return { start: frozen, end: widths.length, before: 0, after: 0, virtual: false };
  const offsets = prefixOffsets(widths);
  const origin = input.origin ?? 0;
  const overscan = input.overscanPx ?? 480;
  const frozenRight = offsets[frozen]!;
  const from = Math.max(frozenRight, input.scrollLeft - origin - overscan);
  const to = input.scrollLeft - origin + input.viewport + overscan;
  let start = frozen;
  while (start < widths.length - 1 && offsets[start + 1]! <= from) start++;
  let end = start;
  while (end < widths.length && offsets[end]! < to) end++;
  end = Math.max(end, Math.min(widths.length, start + 1));
  return {
    start,
    end,
    before: offsets[start]! - frozenRight,
    after: offsets[widths.length]! - offsets[end]!,
    virtual: true,
  };
}

export function stickyLefts(widths: number[], frozen: number, origin = 0): number[] {
  const out: number[] = [];
  let left = origin;
  for (let i = 0; i < Math.min(frozen, widths.length); i++) {
    out.push(left);
    left += widths[i]!;
  }
  return out;
}

export function scrollToReveal(input: {
  start: number;
  end: number;
  viewStart: number;
  viewEnd: number;
  padStart?: number;
  padEnd?: number;
}): number {
  const padStart = input.padStart ?? 0;
  const padEnd = input.padEnd ?? 0;
  if (input.start < input.viewStart + padStart) return input.start - padStart - input.viewStart;
  if (input.end > input.viewEnd - padEnd) {
    const delta = input.end - (input.viewEnd - padEnd);
    return Math.min(delta, input.start - padStart - input.viewStart);
  }
  return 0;
}

export function sameSpan(a: Span, b: Span): boolean {
  return a.start === b.start && a.end === b.end;
}
