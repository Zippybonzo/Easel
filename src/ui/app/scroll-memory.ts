/**
 * Where you were on each screen, so Back and Forward put you there again rather than at the
 * top. The shell keeps one entry per path (path + search) and mirrors them to sessionStorage, so
 * a reload keeps them too.
 */

export const SCROLL_MEMORY_KEY = "easel-scroll";
export const SCROLL_MEMORY_LIMIT = 60;
/**
 * How long a restore waits for a page that renders late (editor, database rows) to grow. Any
 * scroll, click or key press ends the wait at once, so this can allow for a cold fetch.
 */
export const RESTORE_WINDOW_MS = 2000;

export type ScrollMemory = Map<string, number>;

export function parseScrollMemory(raw: string | null): ScrollMemory {
  const memory: ScrollMemory = new Map();
  if (!raw) return memory;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return memory;
    for (const entry of parsed) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
      const top = Number(entry[1]);
      if (Number.isFinite(top) && top > 0) memory.set(entry[0], Math.round(top));
    }
  } catch {}
  return memory;
}

export function serializeScrollMemory(memory: ScrollMemory, limit = SCROLL_MEMORY_LIMIT): string {
  return JSON.stringify([...memory.entries()].slice(-limit));
}

/** Records a position; the newest path moves to the end, and the oldest fall off past `limit`. */
export function rememberScroll(
  memory: ScrollMemory,
  key: string,
  top: number,
  limit = SCROLL_MEMORY_LIMIT,
): ScrollMemory {
  memory.delete(key);
  if (top > 0) memory.set(key, Math.round(top));
  while (memory.size > limit) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
  return memory;
}

/** A link to a block or a comment scrolls to it, which beats where you were. */
export const hashTakesOver = (hash: string) =>
  hash.startsWith("#block-") || hash.startsWith("#comment-");

/** The furthest the scroller can go towards `target` right now. */
export const clampScroll = (target: number, scrollHeight: number, clientHeight: number) =>
  Math.max(0, Math.min(target, scrollHeight - clientHeight));

/** Whether the page is tall enough yet to land exactly on `target`. */
export const canReach = (target: number, scrollHeight: number, clientHeight: number) =>
  scrollHeight - clientHeight >= target;
