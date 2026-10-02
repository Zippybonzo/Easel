import { apiGet } from "@/lib/fetcher";
import { type InboxItem, markInboxRead, markInboxUnread } from "@/lib/inbox";

const cache = new Map<string, InboxItem[]>();
const inflight = new Map<string, Promise<number | null>>();
const listeners = new Set<() => void>();
const revisions = new Map<string, number>();

const revisionOf = (workspaceId: string) => revisions.get(workspaceId) ?? 0;

const emit = () => {
  for (const listener of listeners) listener();
};

export const subscribeInbox = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const readInbox = (workspaceId: string): InboxItem[] | null =>
  cache.get(workspaceId) ?? null;

export function loadInbox(workspaceId: string): Promise<number | null> {
  const pending = inflight.get(workspaceId);
  if (pending) return pending;
  const started = revisionOf(workspaceId);
  const request = apiGet<{ notifications: InboxItem[]; unread: number }>("/api/notifications")
    .then((res) => {
      if (started !== revisionOf(workspaceId)) return null;
      cache.set(workspaceId, res.notifications);
      emit();
      return res.unread;
    })
    .finally(() => {
      inflight.delete(workspaceId);
    });
  inflight.set(workspaceId, request);
  return request;
}

export function warmInbox(workspaceId: string) {
  if (cache.has(workspaceId) || inflight.has(workspaceId)) return;
  loadInbox(workspaceId).catch(() => {});
}

export function patchInbox(workspaceId: string, ids?: string[]) {
  const current = cache.get(workspaceId);
  if (!current) return;
  const next = markInboxRead(current, ids);
  if (next === current) return;
  revisions.set(workspaceId, revisionOf(workspaceId) + 1);
  cache.set(workspaceId, next);
  emit();
}

export function patchInboxUnread(workspaceId: string, ids: string[]) {
  const current = cache.get(workspaceId);
  if (!current) return;
  const next = markInboxUnread(current, ids);
  if (next === current) return;
  revisions.set(workspaceId, revisionOf(workspaceId) + 1);
  cache.set(workspaceId, next);
  emit();
}
