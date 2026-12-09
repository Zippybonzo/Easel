import type { MentionPair } from "./mentions";

/** A room's unsent words and the mentions picked in them. */
export type Draft = { text: string; pairs: MentionPair[] };

/** localStorage keys for chat drafts are `${CHAT_DRAFT_PREFIX}${roomId}`. */
export const CHAT_DRAFT_PREFIX = "easel:chat-draft:";

/** Unsent words survive switching rooms (in memory) and reloads (in this browser). */
export const drafts = new Map<string, Draft>();

export const draftKey = (roomId: string) => `${CHAT_DRAFT_PREFIX}${roomId}`;

/**
 * Forgets every chat draft in this browser: the in-memory copies and the stored ones. Called on
 * sign-out so the next person on a shared browser doesn't see them.
 */
export function clearChatDrafts(): void {
  drafts.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(CHAT_DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Storage blocked (private mode): nothing was persisted to clear.
  }
}
