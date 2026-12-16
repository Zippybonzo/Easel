import type { ChatMessagesPage } from "@/lib/chat/types";
import { apiGet } from "@/lib/fetcher";
import { isDesktopSidebarPath } from "@/ui/app/desktop-sidebar";
import { CHAT_PREFETCH_EVENT } from "@/ui/app/shell-events";

/**
 * The newest page of each room's messages, kept for a few minutes, so opening a room you were
 * just in (or one the pointer has already reached) draws its messages in the same frame and
 * checks for newer ones behind them, instead of showing an empty room while a request runs.
 */
const MAX_ROOMS = 30;
const MAX_AGE_MS = 5 * 60_000;
/** A page this young is fresh enough that reaching the room doesn't need to fetch it again. */
const FRESH_MS = 8_000;

type Entry = { page: ChatMessagesPage; at: number };
const pages = new Map<string, Entry>();
const inflight = new Map<string, Promise<ChatMessagesPage | null>>();

export function cachedMessages(roomId: string): ChatMessagesPage | null {
  const hit = pages.get(roomId);
  if (!hit) return null;
  if (Date.now() - hit.at > MAX_AGE_MS) {
    pages.delete(roomId);
    return null;
  }
  return hit.page;
}

export function rememberMessages(roomId: string, page: ChatMessagesPage): void {
  // Only the newest page is worth keeping: a page around an older message is a visit to history.
  if (page.hasNewer) return;
  pages.delete(roomId);
  pages.set(roomId, { page, at: Date.now() });
  if (pages.size > MAX_ROOMS) pages.delete(pages.keys().next().value as string);
}

export function forgetMessages(roomId: string): void {
  pages.delete(roomId);
}

/** Start loading a room's newest messages (the pointer is on its row). Safe to call often. */
export function prefetchMessages(roomId: string): Promise<ChatMessagesPage | null> {
  // Easel Desktop's sidebar is a page of its own: a cache here would never be read, as rooms
  // open in the tab beside it. Pass the hint over there instead (see useDesktopBridge).
  if (typeof window !== "undefined" && isDesktopSidebarPath(window.location.pathname)) {
    window.dispatchEvent(new CustomEvent(CHAT_PREFETCH_EVENT, { detail: { roomId } }));
    return Promise.resolve(null);
  }
  const hit = pages.get(roomId);
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.page);
  const running = inflight.get(roomId);
  if (running) return running;
  const request = apiGet<ChatMessagesPage>(`/api/chat/rooms/${roomId}/messages`)
    .then((page) => {
      rememberMessages(roomId, page);
      return page;
    })
    .catch(() => null)
    .finally(() => inflight.delete(roomId));
  inflight.set(roomId, request);
  return request;
}

/**
 * The newest page, from a prefetch already in flight or else the network. It never trusts the
 * cache: nothing listens to a room that isn't open, so what was kept may have missed messages.
 */
export function loadNewestMessages(roomId: string): Promise<ChatMessagesPage> {
  const running = inflight.get(roomId);
  const request = running
    ? running.then((page) => page ?? apiGet<ChatMessagesPage>(`/api/chat/rooms/${roomId}/messages`))
    : apiGet<ChatMessagesPage>(`/api/chat/rooms/${roomId}/messages`);
  return request.then((page) => {
    rememberMessages(roomId, page);
    return page;
  });
}
