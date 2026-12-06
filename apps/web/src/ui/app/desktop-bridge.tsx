"use client";

import { desktop } from "@/lib/desktop";
import { pageTitleText } from "@/lib/page-title";
import type { DesktopCommand, DesktopTabIcon, DesktopTheme } from "@easel/desktop-bridge";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useOptionalChat } from "../chat/store";
import { useWorkspace } from "./providers";
import { DESKTOP_INBOX_EVENT } from "./shell-events";
import { CREATE_PAGE_EVENT } from "./sidebar";
import type { PageMeta } from "./topbar";

/**
 * Easel Desktop's side of the shell (see packages/desktop-bridge). Inside the desktop app the
 * title bar carries the sidebar toggle, search, inbox and New page, so the shell takes its
 * commands from there and tells it what's on screen: the page's title and icon for the tab, the
 * sidebar's state for the toggle, the theme for the bar, and unread counts for the badge.
 * Outside the app this does nothing.
 */
export function useDesktopBridge(input: {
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

  useEffect(() => {
    const bridge = desktop();
    if (!bridge) return;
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
          if (command.path.startsWith("/") && !command.path.startsWith("//"))
            router.push(command.path);
          return;
      }
    });
  }, [router]);

  // The tab: a page names itself (live, as it's renamed); other screens leave the title to the
  // document's, which the app reads itself.
  const page = input.page;
  const title = page ? pageTitleText(page.title, page.firstLine) : null;
  const icon = tabIcon(page?.icon);
  const iconKey = JSON.stringify(icon);
  useEffect(() => {
    desktop()?.reportPage({
      ...(title ? { title } : {}),
      icon,
      sidebarCollapsed: input.sidebarCollapsed,
      workspaceSlug: workspace.slug,
      workspaceName: workspace.name,
    });
  }, [title, iconKey, input.sidebarCollapsed, workspace.slug, workspace.name]);

  // The tabs start where the sidebar ends. It's resized by dragging and animates open and
  // closed, so it's measured rather than computed.
  useEffect(() => {
    const bridge = desktop();
    const aside = document.querySelector<HTMLElement>("aside.easel-sidebar");
    if (!bridge || !aside) return;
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
  }, [input.sidebarCollapsed]);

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
  useEffect(() => {
    desktop()?.reportUnread({ inbox: unreadCount, chatMentions, chatUnread });
  }, [unreadCount, chatMentions, chatUnread]);
}

export function tabIcon(icon: unknown): DesktopTabIcon | null {
  if (!icon || typeof icon !== "object") return null;
  const value = icon as { type?: string; emoji?: string; fileId?: string };
  if (value.type === "emoji" && value.emoji) return { kind: "emoji", value: value.emoji };
  if (value.type === "file" && value.fileId)
    return { kind: "image", url: `/api/files/${value.fileId}?v=thumb` };
  return null;
}
