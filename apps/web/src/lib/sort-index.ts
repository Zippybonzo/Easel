const GAP = 1024;
const MIN_GAP = 1e-6;

export function between(prev: number | null, next: number | null): number {
  if (prev == null && next == null) return GAP;
  if (prev == null) return next! - GAP;
  if (next == null) return prev + GAP;
  return (prev + next) / 2;
}

export function needsRenumber(prev: number | null, next: number | null): boolean {
  if (prev == null || next == null) return false;
  return Math.abs(next - prev) < MIN_GAP;
}

export function renumber<T>(items: T[]): { item: T; sortIndex: number }[] {
  return items.map((item, i) => ({ item, sortIndex: (i + 1) * GAP }));
}

export function positionFor(sorted: number[], targetIndex: number): number {
  const prev = targetIndex > 0 ? sorted[targetIndex - 1]! : null;
  const next = targetIndex < sorted.length ? sorted[targetIndex]! : null;
  return between(prev ?? null, next ?? null);
}
