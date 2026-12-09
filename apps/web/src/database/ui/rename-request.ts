/**
 * A property just made from the new-property menu asks for its own menu to open with the name
 * input focused and selected, so the name can be typed over at once. As with the autofill
 * request, the property's menu may mount only after the refreshed schema arrives, so the
 * request waits briefly for it.
 */

const WAIT_MS = 10_000;

let pending: { propertyId: string; at: number } | null = null;
const listeners = new Set<(propertyId: string) => void>();

export function requestRename(propertyId: string): void {
  pending = { propertyId, at: Date.now() };
  for (const listener of listeners) listener(propertyId);
}

/** True once, for the menu that takes the request. */
export function takeRenameRequest(propertyId: string): boolean {
  if (!pending || pending.propertyId !== propertyId || Date.now() - pending.at > WAIT_MS)
    return false;
  pending = null;
  return true;
}

export function onRenameRequest(listener: (propertyId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
