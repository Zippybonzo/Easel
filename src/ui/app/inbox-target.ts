import { type InboxItem, parseJsonField } from "@/lib/inbox";

/** The comment a mention or reply notification is about, when it carries one. */
export type InboxComment = { commentId: string; threadId: string | null };

export function inboxComment(
  item: Pick<InboxItem, "page_id" | "payload_json">,
): InboxComment | null {
  if (!item.page_id) return null;
  const payload = parseJsonField(item.payload_json);
  if (!payload || typeof payload !== "object") return null;
  const { commentId, threadId } = payload as { commentId?: unknown; threadId?: unknown };
  if (typeof commentId !== "string" || !commentId) return null;
  return { commentId, threadId: typeof threadId === "string" && threadId ? threadId : null };
}

/** Where a row opens: the exact comment when there is one, otherwise the page or Home. */
export function inboxHref(item: Pick<InboxItem, "page_id" | "payload_json">, home: string): string {
  if (!item.page_id) return home;
  const comment = inboxComment(item);
  if (comment) return `/${item.page_id}#comment-${comment.commentId}`;
  // A mention in the page itself carries the block it's in; the editor scrolls to and flashes it.
  const payload = parseJsonField(item.payload_json) as { blockId?: unknown } | null;
  const blockId = payload && typeof payload === "object" ? payload.blockId : null;
  if (typeof blockId === "string" && blockId) return `/${item.page_id}#block-${blockId}`;
  return `/${item.page_id}`;
}

/**
 * The other unread notifications about the same comment thread. Opening one shows the whole
 * thread, so they are read too.
 */
export function sameThreadUnread(items: readonly InboxItem[], item: InboxItem): string[] {
  const thread = inboxComment(item)?.threadId;
  if (!thread) return [];
  return items
    .filter(
      (other) =>
        other.id !== item.id &&
        !other.read_at &&
        other.page_id === item.page_id &&
        inboxComment(other)?.threadId === thread,
    )
    .map((other) => other.id);
}
