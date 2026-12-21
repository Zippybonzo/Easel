"use client";

import { desktop } from "@/lib/desktop";
import { INBOX_PANEL_ID } from "@/lib/inbox";
import type { DesktopCommand } from "@easel/desktop-bridge";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  NavigationPromisesContext,
  PathnameContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { DesktopShellMode } from "./desktop-mode";
import { FAVORITE_EVENT } from "./favorites";
import { isInternalHref } from "./internal-links";
import { type NavIntent, announceNavigation, clearNavigation, peekNavigation } from "./nav-intent";
import {
  CHAT_PREFETCH_EVENT,
  DESKTOP_INBOX_EVENT,
  PAGE_PREFETCH_EVENT,
  TOAST_ACTION_EVENT,
  TOAST_EVENT,
} from "./shell-events";

/**
 * Easel Desktop draws one sidebar per window, shared by its tabs (see packages/desktop-bridge).
 * It is this app in a view of its own at `/w/<slug>/desktop-sidebar`, where the shell draws
 * the sidebar alone; tabs draw pages without one. This file is what makes the two feel like one
 * page: the sidebar's navigation goes to the tab on screen, it highlights what that tab shows,
 * and the window events the sidebar and the pages tell each other about travel between views.
 */

export type { DesktopShellMode } from "./desktop-mode";

const SIDEBAR_PATH = /^\/w\/[^/]+\/desktop-sidebar\/?$/;

export const MAIL_SIDEBAR_STATE = "easel:mail-sidebar-state";
export const MAIL_SIDEBAR_ACTION = "easel:mail-sidebar-action";
export const isDesktopSidebarPath = (pathname: string) => SIDEBAR_PATH.test(pathname);

/** Events a page dispatches that the sidebar acts on. */
const TAB_TO_SIDEBAR = new Set([
  "easel:page-meta",
  "easel:page-title",
  "easel:page-trashed",
  "easel:sidebar-children",
  "easel:sidebar-refresh",
  "easel:sidebar-toggle-all",
  "easel:create-page",
  "easel:create-base",
  "easel:edit-sidebar-layout",
  "easel:reveal-path",
  DESKTOP_INBOX_EVENT,
  FAVORITE_EVENT,
  MAIL_SIDEBAR_STATE,
  TOAST_ACTION_EVENT,
]);

/** Events the sidebar dispatches that pages act on. */
const SIDEBAR_TO_TABS = new Set([
  "easel:page-meta",
  "easel:page-title",
  "easel:page-trashed",
  FAVORITE_EVENT,
  MAIL_SIDEBAR_ACTION,
  TOAST_EVENT,
  CHAT_PREFETCH_EVENT,
  PAGE_PREFETCH_EVENT,
]);

/**
 * Mail's sidebar and the mail tab on screen talk to each other only: the tab says what's open
 * (MAIL_SIDEBAR_STATE), the sidebar says what was clicked (MAIL_SIDEBAR_ACTION). See
 * src/ui/mail/app/desktop.tsx.
 */
// Toasts too: a background tab has no one to show one to.
const ACTIVE_ONLY = new Set([
  CHAT_PREFETCH_EVENT,
  PAGE_PREFETCH_EVENT,
  MAIL_SIDEBAR_STATE,
  MAIL_SIDEBAR_ACTION,
  TOAST_EVENT,
  TOAST_ACTION_EVENT,
]);

// Set while an event from the other side is being replayed, so it isn't sent straight back.
let replaying = false;

function replay(name: string, detail: unknown) {
  replaying = true;
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } finally {
    replaying = false;
  }
}

/**
 * Sends this view's share of window events to the other side, and replays what arrives. The
 * events are Easel's own `easel:*` ones; their details are plain data.
 */
export function useDesktopEventRelay(mode: DesktopShellMode) {
  useEffect(() => {
    const bridge = desktop();
    if (!bridge || mode === "web") return;
    const names = mode === "tab" ? TAB_TO_SIDEBAR : SIDEBAR_TO_TABS;
    const send = (event: Event) => {
      if (replaying) return;
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      try {
        bridge.dispatch({
          type: "event",
          name: event.type,
          detail,
          ...(ACTIVE_ONLY.has(event.type) ? { activeOnly: true } : {}),
        });
      } catch {
        // A detail that can't be copied across (none of Easel's do) stays on this side.
      }
    };
    for (const name of names) window.addEventListener(name, send);
    const off = bridge.onCommand((command) => {
      if (command.type === "event" && command.name.startsWith("easel:"))
        replay(command.name, command.detail);
    });
    return () => {
      for (const name of names) window.removeEventListener(name, send);
      off();
    };
  }, [mode]);
}

// ----- The sidebar's view of the tab on screen -------------------------------------------------

let activePath = "/";
const pathListeners = new Set<() => void>();
const subscribePath = (listener: () => void) => {
  pathListeners.add(listener);
  return () => {
    pathListeners.delete(listener);
  };
};

/** In the sidebar view: what the tab on screen shows, as Desktop last said. */
const useActivePath = () =>
  useSyncExternalStore(
    subscribePath,
    () => activePath,
    () => activePath,
  );

function toPath(href: string): string | null {
  try {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** The pending page the sidebar announced for this path, so the tab can draw it at once. */
function intentFor(path: string): NavIntent | undefined {
  const intent = peekNavigation();
  return intent && path.includes(intent.id) ? intent : undefined;
}

/** Shows a path in the tab on screen (or, outside the server, in the browser). */
function openInTab(href: string) {
  const path = toPath(href);
  if (path === null) {
    window.open(href, "_blank", "noopener,noreferrer");
    return;
  }
  const intent = intentFor(path);
  desktop()?.dispatch({ type: "navigate", path, ...(intent ? { intent } : {}) });
}

/**
 * Wraps the sidebar in the desktop sidebar view. Everything under it that asks Next for the
 * router or the path (the tree, the chat list, the workspace switcher, every menu in them) gets
 * the tab's instead: pushing a path shows it in the tab on screen, and the path is the tab's, so
 * the right row is highlighted. Plain links are caught on their way to the router.
 */
export function DesktopSidebarFrame({ children }: { children: React.ReactNode }) {
  const real = useContext(AppRouterContext);
  const pathname = useActivePath();

  const router = useMemo(
    () =>
      real && {
        ...real,
        push: (href: string) => openInTab(href),
        replace: (href: string) => openInTab(href),
        // Its own history is a single entry; there's nowhere for these to go.
        back: () => {},
        forward: () => {},
        // Pages load in tabs, so the tab on screen does the fetching ahead.
        prefetch: (href: string) => {
          const path = toPath(href);
          if (path === null) return;
          window.dispatchEvent(new CustomEvent(PAGE_PREFETCH_EVENT, { detail: { path } }));
        },
      },
    [real],
  );

  // Commands from Desktop for the sidebar.
  useEffect(() => {
    const bridge = desktop();
    if (!bridge) return;
    return bridge.onCommand((command: DesktopCommand) => {
      switch (command.type) {
        case "active-path":
          if (command.path === activePath) return;
          activePath = command.path;
          // The tab got there: the sidebar's pending row has done its job.
          clearNavigation();
          for (const listener of pathListeners) listener();
          return;
        case "new-page":
          window.dispatchEvent(new Event("easel:create-page"));
          return;
        case "inbox":
          window.dispatchEvent(new Event(DESKTOP_INBOX_EVENT));
          return;
      }
    });
  }, []);

  // Links: Next's own <Link> navigates without the router above, so clicks on any link to this
  // server are taken first. ⌘/Ctrl-click opens it in a tab behind, Shift-click in front.
  useEffect(() => {
    const bridge = desktop();
    if (!bridge) return;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const anchor = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.hasAttribute("download")) return;
      if (anchor.target && anchor.target !== "_self") return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || !isInternalHref(anchor.href)) return;
      const path = toPath(anchor.href);
      if (path === null) return;
      e.preventDefault();
      if (e.metaKey || e.ctrlKey || e.shiftKey) {
        bridge.openTab(path, { background: !e.shiftKey });
        return;
      }
      // After the row's own click handlers, which announce the page it opens.
      setTimeout(() => openInTab(path), 0);
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, []);

  useOverlayReporting();

  // The page behind shows through wherever the sidebar isn't (see useOverlayReporting). Drawn by
  // React rather than left to the root's data attributes, which a re-render can drop.
  const seeThrough = <style>{"html,body{background:transparent!important}"}</style>;
  useEffect(() => {
    const bridge = desktop();
    const root = document.documentElement;
    if (!bridge) return;
    root.dataset.desktop = bridge.platform;
    root.dataset.desktopRole = "sidebar";
  }, []);

  if (!router)
    return (
      <>
        {seeThrough}
        {children}
      </>
    );
  return (
    <AppRouterContext.Provider value={router}>
      {seeThrough}
      <PathnameContext.Provider value={pathname}>
        <NavigationPromisesContext.Provider value={null}>
          {children}
        </NavigationPromisesContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>
  );
}

/**
 * Anything the sidebar opens that reaches past its edge: menus and popovers, dialogs, the inbox
 * panel, and a resize in progress (data-desktop-overlay).
 */
const OVERLAY_SELECTOR = [
  "[data-radix-popper-content-wrapper]",
  "[role='dialog']:not(aside)",
  "[role='alertdialog']",
  "[role='menu']",
  "[data-desktop-overlay]",
  `#${INBOX_PANEL_ID}`,
].join(",");

/**
 * Tells Desktop when the sidebar has something open past its edge, so it can stretch the view
 * over the window (transparent beyond the sidebar) until it's closed.
 */
function useOverlayReporting() {
  useEffect(() => {
    const bridge = desktop();
    if (!bridge) return;
    let open = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      timer = null;
      // Only what's on screen: dialogs kept mounted while closed don't count.
      const now = [...document.querySelectorAll(OVERLAY_SELECTOR)].some(
        (el) => el.getClientRects().length > 0,
      );
      if (now === open) return;
      open = now;
      bridge.reportOverlay(now);
    };
    const observer = new MutationObserver(() => {
      // Opening is reported at once, so a menu isn't clipped for a frame; closing waits for
      // the animation's last mutation.
      if (!open) check();
      else timer ??= setTimeout(check, 30);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-state", "data-desktop-overlay", "role", "id"],
    });
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
      if (open) bridge.reportOverlay(false);
    };
  }, []);
}

/** In a tab: a sidebar link's pending page, drawn while the page itself loads. */
export function announceFromSidebar(intent: unknown) {
  if (!intent || typeof intent !== "object") return;
  const value = intent as Partial<NavIntent>;
  if (typeof value.id !== "string" || typeof value.title !== "string") return;
  announceNavigation(value as NavIntent);
}
