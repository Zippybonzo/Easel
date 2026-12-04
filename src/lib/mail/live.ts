/**
 * Live Mail updates, shared by the browser and the Worker (docs/mail.md, "Live updates").
 *
 * A member's open Mail tabs hold hibernatable WebSockets on their `MailStream` Durable Object,
 * which records itself in `room_occupancy` under `mailChannel(...)` while any are connected.
 * Whatever has news for the member reads that row first, so mail that arrives while nobody is
 * looking never wakes the object at all.
 */

/** The `room_occupancy` row a member's `MailStream` keeps while any of their tabs is connected. */
export const mailChannel = (workspaceId: string, userId: string) => `mail:${workspaceId}:${userId}`;

/**
 * How often a tab says "ping". The runtime answers it for the object (an auto-response), so
 * keeping the connection open never wakes it or bills its duration.
 */
export const MAIL_PING_MS = 30_000;

/**
 * A tab hidden this long lets its socket go. A forgotten background tab then costs nothing at
 * all (no pings, and events skip the object once the occupancy row is gone); it catches up
 * when it is looked at again.
 */
export const MAIL_HIDDEN_LINGER_MS = 5 * 60_000;

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

/** Exponential backoff between reconnects (the first retry waits 1s), capped at 30s. */
export function mailReconnectDelay(retry: number): number {
  const attempt = Math.max(0, Math.floor(retry));
  return Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** attempt);
}

/**
 * Whether a tab should hold a socket right now: always while visible, and for a while after
 * being hidden so flicking between tabs doesn't reconnect. (A network that blocks WebSockets
 * never gets one; the minute sync tick refreshes instead.)
 */
export function mailSocketAwake(input: {
  visible: boolean;
  /** When the tab was last hidden (ms), or null if it has been visible since. */
  hiddenSince: number | null;
  now: number;
}): boolean {
  if (input.visible || input.hiddenSince === null) return true;
  return input.now - input.hiddenSince < MAIL_HIDDEN_LINGER_MS;
}
