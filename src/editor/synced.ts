const ATTR = "data-easel-synced";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type SyncedRef = { pageId: string; blockId: string };

export function syncedClipboardHtml(ref: SyncedRef, label: string): string {
  const safe = label.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<div ${ATTR}="${ref.pageId}:${ref.blockId}">${safe}</div>`;
}

export function parseSyncedClipboard(html: string | null | undefined): SyncedRef | null {
  const match = new RegExp(`${ATTR}="([^":]+):([^"]+)"`).exec(html ?? "");
  if (!match) return null;
  const pageId = match[1]!;
  const blockId = match[2]!;
  if (!ID.test(pageId) || !ID.test(blockId)) return null;
  return { pageId, blockId };
}

export function withoutIds<T>(blocks: T[]): T[] {
  return (blocks ?? []).map((block) => {
    if (!block || typeof block !== "object") return block;
    const { id: _id, children, ...rest } = block as Record<string, unknown>;
    void _id;
    return {
      ...rest,
      children: Array.isArray(children) ? withoutIds(children) : [],
    } as T;
  });
}

export const syncedPlacesLabel = (places: number): string =>
  places > 1 ? `Editing in ${places} places` : "Synced block";
