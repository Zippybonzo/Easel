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

/** The teamspace a notification without a page is about (a join request, an invite). */
export function inboxTeamspace(item: Pick<InboxItem, "page_id" | "payload_json">): string | null {
  if (item.page_id) return null;
  const payload = parseJsonField(item.payload_json) as { teamspaceId?: unknown } | null;
  const id = payload && typeof payload === "object" ? payload.teamspaceId : null;
  return typeof id === "string" && id ? id : null;
}

/**
 * Where a row opens: the exact comment when there is one, otherwise the page, the teamspace
 * it is about, or Home.
 */
export function inboxHref(
  item: Pick<InboxItem, "page_id" | "payload_json"> & { kind?: string },
  home: string,
): string {
  const platform = platformHref(item);
  if (platform) return platform;
  if (!item.page_id) {
    const teamspace = inboxTeamspace(item);
    return teamspace ? `${home}/teamspaces/${encodeURIComponent(teamspace)}` : home;
  }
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

/** Where a platform notification (a workspace request, or the answer to one) opens. */
export function platformHref(
  item: Pick<InboxItem, "payload_json"> & {
    kind?: string;
    workspace_request?: { id: string; status: string };
    approved_workspace?: { slug: string };
  },
): string | null {
  const payload = (parseJsonField(item.payload_json) ?? {}) as Record<string, unknown>;
  if (item.kind === "workspace_request") {
    const status = item.workspace_request?.status ?? "pending";
    return `/admin/requests?status=${encodeURIComponent(status)}#request-${String(payload.requestId ?? "")}`;
  }
  if (item.kind === "workspace_approved") {
    const slug = item.approved_workspace?.slug ?? payload.slug;
    return typeof slug === "string" && slug ? `/w/${slug}` : "/welcome";
  }
  if (item.kind === "workspace_declined") return "/welcome";
  return null;
}
