import { readStorage, writeStorage } from "@/lib/storage";

/**
 * What the person has typed into a prompt and not sent, kept per conversation. The panel
 * closing, another thread opening or a navigation unmounts the composer; the words wait here
 * until they come back. Memory first, mirrored to this tab's session storage so a refresh keeps
 * them too. Nothing is stored for an empty box.
 */

const KEY = "easel-ai-drafts";
const MAX_DRAFTS = 40;
const MAX_LENGTH = 20_000;

/** A draft belongs to a thread, or to the not-yet-started chat (with a given agent, if any). */
export const draftKey = (threadId: string | null, agentId: string | null): string =>
  threadId ?? `new:${agentId ?? ""}`;

export const isNewDraftKey = (key: string) => key.startsWith("new:");

let drafts: Map<string, string> | null = null;

function table(): Map<string, string> {
  if (drafts) return drafts;
  drafts = new Map();
  try {
    const raw = readStorage(KEY, "session");
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(parsed))
      for (const entry of parsed)
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string")
          drafts.set(entry[0], entry[1]);
  } catch {
    // Unreadable storage is the same as none.
  }
  return drafts;
}

let timer: ReturnType<typeof setTimeout> | null = null;
function persistSoon() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    writeStorage(KEY, JSON.stringify([...table()]), "session");
  }, 400);
}

export function loadDraft(key: string): string {
  return table().get(key) ?? "";
}

export function saveDraft(key: string, text: string): void {
  const map = table();
  if (!text.trim()) {
    if (map.delete(key)) persistSoon();
    return;
  }
  // Re-inserting moves it to the end, so the oldest drafts are the ones to go.
  map.delete(key);
  map.set(key, text.slice(0, MAX_LENGTH));
  while (map.size > MAX_DRAFTS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  persistSoon();
}

export const clearDraft = (key: string) => saveDraft(key, "");

/** A draft moves to a thread's key when a new chat becomes one. */
export function moveDraft(from: string, to: string): void {
  if (from === to) return;
  const text = loadDraft(from);
  clearDraft(from);
  if (text) saveDraft(to, text);
}

/** For tests: forget everything held in memory. */
export function resetDrafts(): void {
  drafts = null;
  if (timer) clearTimeout(timer);
  timer = null;
}
