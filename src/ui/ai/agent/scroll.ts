import type { ChatMessage } from "./conversation-store";

/**
 * When a conversation follows its reply down the page, and when it lets go. Kept apart from the
 * view so the rules can be tested without a browser.
 */

/** Closer than this to the end counts as being at the end. */
export const PIN_DISTANCE = 48;
/** Further than this from the end, the way back is offered. */
export const AWAY_DISTANCE = 160;

/** The scroll position's distance from the end of the content. */
export const distanceFromEnd = (el: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}) => el.scrollHeight - el.scrollTop - el.clientHeight;

/**
 * What a scroll gesture means. Content growing under a reader does not scroll, so a position
 * that is no longer near the end is always the person's own doing: following stops at once.
 */
export function readScroll(distance: number): { pinned: boolean; away: boolean } {
  return { pinned: distance < PIN_DISTANCE, away: distance > AWAY_DISTANCE };
}

/**
 * Whether the list changing should bring the view back to the end regardless of where the
 * reader is: a different thread, or a message of their own just sent. A reply starting, or a
 * message slipping in above one still being written, must not pull someone away from what they
 * scrolled up to read.
 */
export function shouldSnapToEnd(
  before: { threadId: string | null; messages: ChatMessage[] },
  after: { threadId: string | null; messages: ChatMessage[] },
): boolean {
  if (before.threadId !== after.threadId && before.messages.length === 0) return true;
  if (after.messages.length === before.messages.length && before.threadId === after.threadId)
    return false;
  if (!before.messages.length) return true;
  // Wholesale replacement (another conversation opened in the same view). Older messages
  // brought in above ("Show earlier") keep what was first, so they don't count.
  const firstBefore = before.messages[0]?.id;
  if (firstBefore !== after.messages[0]?.id && !after.messages.some((m) => m.id === firstBefore))
    return true;
  const known = new Set(before.messages.map((m) => m.id));
  const added = after.messages.filter((m) => !known.has(m.id));
  // Only what the reader typed themselves snaps; an interjection is theirs too, and shows
  // directly above the growing reply, so it counts.
  return added.some((m) => m.role === "user" && m.id.startsWith("u-"));
}
