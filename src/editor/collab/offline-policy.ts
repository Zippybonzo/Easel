export const PAGE_CAP_BYTES = 8 * 1024 * 1024;
export const TOTAL_CAP_BYTES = 50 * 1024 * 1024;
export const COMPACT_AFTER_UPDATES = 200;

export type OfflineEntry = {
  pageId: string;
  bytes: number;
  touched: number;
  readOnly: boolean;
  /** When this copy last matched the server (it had synced and saved since). */
  synced?: number;
};

export const totalBytes = (entries: readonly OfflineEntry[]): number =>
  entries.reduce((sum, entry) => sum + entry.bytes, 0);

export const exceedsPageCap = (bytes: number, cap = PAGE_CAP_BYTES): boolean => bytes > cap;

export const shouldCompact = (updatesSinceSnapshot: number, threshold = COMPACT_AFTER_UPDATES) =>
  updatesSinceSnapshot >= threshold;

export function planEviction(
  entries: readonly OfflineEntry[],
  keep: string,
  cap = TOTAL_CAP_BYTES,
): string[] {
  let total = totalBytes(entries);
  if (total <= cap) return [];
  const candidates = entries
    .filter((entry) => entry.pageId !== keep)
    .sort((a, b) => a.touched - b.touched || a.pageId.localeCompare(b.pageId));
  const evicted: string[] = [];
  for (const entry of candidates) {
    if (total <= cap) break;
    total -= entry.bytes;
    evicted.push(entry.pageId);
  }
  return evicted;
}
