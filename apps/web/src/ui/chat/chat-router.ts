"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";

const CHAT_PATH = /^\/w\/[^/]+\/chat(?:[/?#]|$)/;

/** Whether a path or URL (same origin) is one of Easel Chat's screens. */
export const isChatPath = (href: string): boolean => CHAT_PATH.test(href);

/**
 * The part of a chat URL after /w/[slug]/chat, as path segments: [] for the home screen,
 * ["search"], [roomId] or [roomId, messageId].
 */
export function chatSegments(pathname: string): string[] {
  const match = /^\/w\/[^/]+\/chat(?:\/(.*))?$/.exec(pathname);
  return (match?.[1] ?? "").split("/").filter(Boolean);
}

/**
 * Moving between chat screens (room to room, home to a room, a search hit) is only the
 * address changing: the chat screen draws everything on the client, so there is nothing for
 * the server to render. Next keeps `usePathname` in step with a native pushState, and the
 * room list, drafts and open streams stay exactly as they were, with no page-level reload.
 * Anything leaving chat goes through the router as usual.
 */
export function chatPush(router: { push: (href: string) => void }, href: string): void {
  if (typeof window === "undefined" || !isChatPath(window.location.pathname) || !isChatPath(href)) {
    router.push(href);
    return;
  }
  const here = `${window.location.pathname}${window.location.search}`;
  if (href === here) return;
  window.history.pushState(null, "", href);
}

export function useChatRouter() {
  const router = useRouter();
  return useMemo(() => ({ ...router, push: (href: string) => chatPush(router, href) }), [router]);
}
