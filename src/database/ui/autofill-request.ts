/**
 * A property just made with autofill on (the new-property menu's AI section) asks for its own
 * menu to open on the Autofill panel, where the instruction goes and “Fill all rows” is. The
 * property's menu mounts only once the refreshed schema arrives, so the request waits for it
 * briefly rather than being an event that fires before anyone listens.
 */

const WAIT_MS = 10_000;

let pending: { propertyId: string; at: number } | null = null;
/** The latest request, kept after a menu takes it, for the view that makes room for its column. */
let latest: { propertyId: string; at: number } | null = null;
const listeners = new Set<(propertyId: string) => void>();

export function requestAutofillPanel(propertyId: string): void {
  pending = { propertyId, at: Date.now() };
  latest = pending;
  for (const listener of listeners) listener(propertyId);
}

/** True once, for the menu that takes the request. */
export function takeAutofillRequest(propertyId: string): boolean {
  if (!pending || pending.propertyId !== propertyId || Date.now() - pending.at > WAIT_MS)
    return false;
  pending = null;
  return true;
}

/** The property just asked for, taken or not: its view brings the column into sight. */
export function recentAutofillRequest(): string | null {
  if (!latest || Date.now() - latest.at > WAIT_MS) return null;
  return latest.propertyId;
}

export function onAutofillRequest(listener: (propertyId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
