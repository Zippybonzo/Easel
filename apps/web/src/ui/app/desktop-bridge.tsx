"use client";

import { prefetchComments } from "@/editor/comments-prefetch";
import { desktop } from "@/lib/desktop";
import { pageTitleText } from "@/lib/page-title";
import { parseWorkspacePath } from "@/lib/paths";
import type { DesktopCommand, DesktopTabIcon, DesktopTheme } from "@easel/desktop-bridge";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { chatPush } from "../chat/chat-router";
import { prefetchMessages } from "../chat/message-cache";
import { useOptionalChat } from "../chat/store";
import { type DesktopShellMode, announceFromSidebar } from "./desktop-sidebar";
import { useWorkspace } from "./providers";
import { CHAT_PREFETCH_EVENT, DESKTOP_INBOX_EVENT, PAGE_PREFETCH_EVENT } from "./shell-events";
import { CREATE_PAGE_EVENT } from "./sidebar";
import type { PageMeta } from "./topbar";
import { warmDatabase, warmEditor, warmRowPage } from "./warm";
import { switchWorkspace } from "./workspace-switch";

/**
 * Easel Desktop's side of the shell (see packages/desktop-bridge). Inside the desktop app the
 * title bar carries the sidebar toggle, search, inbox and New page, so the shell takes its
 * commands from there and tells it what's on screen: the page's title and icon for the tab, the
 * sidebar's width for the bar, the theme, and unread counts for the badge. In the sidebar view
 * (mode "sidebar") only the sidebar's part applies; DesktopSidebarFrame takes its commands.
 * Outside the app this does nothing.
 */
export function useDesktopBridge(input: {
  mode: DesktopShellMode;
  page: PageMeta | null;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  openQuickFind: () => void;
  openSettings: (tab?: string) => void;
  openShortcuts: () => void;
}) {
  const router = useRouter();
  const { workspace, unreadCount } = useWorkspace();
  const chat = useOptionalChat();
  const latest = useRef(input);
  latest.current = input;
  const here = useRef(workspace.slug);
  here.current = workspace.slug;

  const mode = input.mode;
  const sidebarView = mode === "sidebar";

  useEffect(() => {
    const bridge = desktop();
    if (!bridge || sidebarView) return;
    return bridge.onCommand((command: DesktopCommand) => {
      const now = latest.current;
      switch (command.type) {
        case "toggle-sidebar":
          return now.toggleSidebar();
        case "quick-find":
          return now.openQuickFind();
        case "new-page":
          window.dispatchEvent(new Event(CREATE_PAGE_EVENT));
          return;
        case "inbox":
          window.dispatchEvent(new Event(DESKTOP_INBOX_EVENT));
          return;
        case "settings":
          return now.openSettings(command.tab);
        case "shortcuts":
          return now.openShortcuts();
        case "navigate":
          if (!command.path.startsWith("/") || command.path.startsWith("//")) return;
          {
            // Another workspace (its menu in the sidebar, the app menu's ⌘⌥n): switched in place.
            const target = parseWorkspacePath(command.path.split(/[?#]/)[0] ?? "");
            if (target && target.slug !== here.current) {
              switchWorkspace(router, target.slug, target.sub);
              return;
            }
          }
          // From the sidebar: its row knew the page, so draw it pending while it loads.
          if (command.intent) announceFromSidebar(command.intent);
          // Chat room to chat room is only the address changing, as it is for a click inside
          // the page (chat-router.ts). Through the router it would be a server render each time,
          // with the room's messages waiting behind it.
          chatPush(router, command.path);
          return;
      }
    });
  }, [router, sidebarView]);

  // The pointer reached a chat room's row in the sidebar's view: load its messages here, where
  // the room will open (see prefetchMessages).
  useEffect(() => {
    if (!desktop() || sidebarView) return;
    const onPrefetch = (event: Event) => {
      const roomId = (event as CustomEvent<{ roomId?: unknown }>).detail?.roomId;
      if (typeof roomId === "string" && roomId) void prefetchMessages(roomId);
    };
    window.addEventListener(CHAT_PREFETCH_EVENT, onPrefetch);
    return () => window.removeEventListener(CHAT_PREFETCH_EVENT, onPrefetch);
  }, [sidebarView]);

  // The pointer reached a link in the sidebar's view: fetch that page here, where it will open,
  // so the click finds it waiting instead of asking the server then.
  useEffect(() => {
    if (!desktop() || sidebarView) return;
    const onPrefetch = (event: Event) => {
      const path = (event as CustomEvent<{ path?: unknown }>).detail?.path;
      if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return;
      // Chat rooms switch without the server (see chatPush); their messages are fetched ahead.
      if (path.includes("/chat/")) return;
      router.prefetch(path, { kind: PrefetchKind.FULL });
      // The editor waits on a page's comments before it opens, so those come ahead too.
      const pageId = /^\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(path)?.[1];
      if (pageId) prefetchComments(pageId);
    };
    window.addEventListener(PAGE_PREFETCH_EVENT, onPrefetch);
    return () => window.removeEventListener(PAGE_PREFETCH_EVENT, onPrefetch);
  }, [router, sidebarView]);

  // A desktop window stays open for days, so the page bodies' code is loaded once the first
  // screen has settled: the first database or page opened then has nothing left to download.
  useEffect(() => {
    if (!desktop() || sidebarView) return;
    let idle = 0;
    const timer = setTimeout(() => {
      idle = window.requestIdleCallback(
        () => {
          warmEditor();
          warmDatabase();
          warmRowPage();
        },
        { timeout: 3000 },
      );
    }, 1500);
    return () => {
      clearTimeout(timer);
      window.cancelIdleCallback(idle);
    };
  }, [sidebarView]);

  // The tab: a page names itself (live, as it's renamed); other screens leave the title to the
  // document's, which the app reads itself.
  const page = input.page;
  const title = page ? pageTitleText(page.title, page.firstLine) : null;
  const icon = tabIcon(page?.icon);
  const iconKey = JSON.stringify(icon);
  useEffect(() => {
    desktop()?.reportPage({
      ...(sidebarView ? {} : { ...(title ? { title } : {}), icon }),
      // Tabs have no sidebar of their own unless the app predates the shared one (mode "web").
      ...(mode === "tab" ? {} : { sidebarCollapsed: input.sidebarCollapsed }),
      workspaceSlug: workspace.slug,
      workspaceName: workspace.name,
      shell: sidebarView ? "sidebar" : mode === "tab" ? "tab" : "full",
      // The workspace menu lists every signed-in account (workspace-switcher.tsx).
      ...(sidebarView ? { accountSwitcher: true } : {}),
    });
  }, [title, iconKey, input.sidebarCollapsed, workspace.slug, workspace.name, mode, sidebarView]);

  // The tabs start where the sidebar ends. It's resized by dragging and animates open and
  // closed, so it's measured rather than computed.
  useEffect(() => {
    const bridge = desktop();
    const aside = document.querySelector<HTMLElement>("aside.easel-sidebar");
    if (!bridge || !aside || mode === "tab") return;
    let last = -1;
    const measure = () => {
      const docked = !input.sidebarCollapsed && aside.getAttribute("role") !== "dialog";
      const width = docked ? Math.round(aside.getBoundingClientRect().right) : 0;
      if (width === last) return;
      last = width;
      bridge.reportPage({ sidebarWidth: width });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(aside);
    aside.addEventListener("transitionend", measure);
    return () => {
      observer.disconnect();
      aside.removeEventListener("transitionend", measure);
    };
  }, [input.sidebarCollapsed, mode]);

  // The bar matches the page's theme, whichever way it was chosen (setting, system, shortcut).
  useEffect(() => {
    const bridge = desktop();
    if (!bridge) return;
    const root = document.documentElement;
    const send = () => {
      const theme = root.dataset.theme;
      if (theme === "light" || theme === "dark" || theme === "amoled")
        bridge.reportPage({ theme: theme as DesktopTheme });
    };
    send();
    const observer = new MutationObserver(send);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const chatMentions = chat?.totals.mentions ?? 0;
  const chatUnread = chat?.totals.unread ?? 0;
  // Tabs count for the badge; the sidebar would only count the same things twice.
  useEffect(() => {
    if (!sidebarView) desktop()?.reportUnread({ inbox: unreadCount, chatMentions, chatUnread });
  }, [unreadCount, chatMentions, chatUnread, sidebarView]);
}

export function tabIcon(icon: unknown): DesktopTabIcon | null {
  if (!icon || typeof icon !== "object") return null;
  const value = icon as { type?: string; emoji?: string; fileId?: string };
  if (value.type === "emoji" && value.emoji) return { kind: "emoji", value: value.emoji };
  if (value.type === "file" && value.fileId)
    return { kind: "image", url: `/api/files/${value.fileId}?v=thumb` };
  return null;
}
