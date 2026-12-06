"use client";

import type { ViewDTO } from "@/database/types";
import { desktop } from "@/lib/desktop";
import type { MailBootstrap } from "@/lib/mail/types";
import { DesktopModeProvider, useDesktopMode } from "@/ui/app/desktop-mode";
import {
  DesktopSidebarFrame,
  MAIL_SIDEBAR_ACTION,
  MAIL_SIDEBAR_STATE,
  useDesktopEventRelay,
} from "@/ui/app/desktop-sidebar";
import { useWorkspace } from "@/ui/app/providers";
import { Skeleton } from "@/ui/skeleton";
import type { DesktopCommand, DesktopTheme } from "@easel/desktop-bridge";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { MailAppContext, type MailAppValue, type SettingsTab } from "./context";
import { MailSidebar } from "./mail-sidebar";

/**
 * Mail in Easel Desktop. Like the workspace's, Mail's sidebar has a view of its own beside the
 * tabs (`/mail/desktop-sidebar`), shown while the tab on screen is in Mail; the tab draws the
 * mail without it. Mail's sidebar is drawn from the app's live state (the open view, the inbox
 * and label narrowing it, the counts), so the tab on screen sends that over as it changes, and
 * the sidebar sends back what was clicked. Both cross as window events, through the relay in
 * src/ui/app/desktop-sidebar.tsx, between the sidebar and the tab on screen only.
 */

/** What Mail's sidebar draws, from the mail tab on screen. */
export type MailSidebarState = {
  boot: MailBootstrap;
  views: ViewDTO[];
  activeViewId: string | null;
  quickSource: string | null;
  quickLabel: string | null;
  syncing: boolean;
};

/** What was clicked in Mail's sidebar, for the mail tab on screen to do. */
export type MailSidebarAction =
  | { action: "hello" }
  | { action: "view"; id: string }
  | { action: "source"; id: string | null }
  | { action: "label"; id: string | null }
  | { action: "add-view" }
  | { action: "edit-view"; id: string }
  | { action: "reorder-views"; ids: string[] }
  | { action: "reorder-labels"; ids: string[] }
  | { action: "edit-label"; labelId: string | null; auto?: boolean }
  | { action: "settings"; tab?: SettingsTab }
  | { action: "compose" }
  | { action: "shortcuts" }
  | { action: "switcher" }
  | { action: "sync" }
  | { action: "refresh" };

const act = (action: MailSidebarAction) =>
  window.dispatchEvent(new CustomEvent(MAIL_SIDEBAR_ACTION, { detail: action }));

/** The root's theme, as Desktop knows themes. */
function rootTheme(): DesktopTheme | null {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" || theme === "amoled" ? theme : null;
}

/** Keeps Desktop's bar in the page's theme. */
function useReportTheme(enabled: boolean) {
  useEffect(() => {
    const bridge = desktop();
    if (!bridge || !enabled) return;
    const send = () => {
      const theme = rootTheme();
      if (theme) bridge.reportPage({ theme });
    };
    send();
    const observer = new MutationObserver(send);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, [enabled]);
}

/**
 * A mail tab's half (mode "tab"): names the tab, sends the sidebar what's open, does what the
 * sidebar asks, and takes the title bar's commands (search is Mail's switcher, New is a new
 * email).
 */
export function useDesktopMailTab(input: {
  title: string;
  state: MailSidebarState | null;
  onAction: (action: MailSidebarAction) => void;
  onCommand: (command: "switcher" | "compose" | "shortcuts" | "settings") => void;
}) {
  const mode = useDesktopMode();
  const tab = mode === "tab";
  const router = useRouter();
  const { workspace } = useWorkspace();
  const latest = useRef(input);
  latest.current = input;

  useDesktopEventRelay(tab ? "tab" : "web");
  useReportTheme(tab);

  useEffect(() => {
    if (!tab) return;
    desktop()?.reportPage({
      title: input.title,
      icon: null,
      shell: "tab",
      workspaceSlug: workspace.slug,
      workspaceName: workspace.name,
    });
  }, [tab, input.title, workspace.slug, workspace.name]);

  // What's open, whenever it changes and whenever this tab comes on screen.
  const state = input.state;
  useEffect(() => {
    if (!tab || !state) return;
    const publish = () => {
      if (document.visibilityState !== "visible") return;
      window.dispatchEvent(new CustomEvent(MAIL_SIDEBAR_STATE, { detail: latest.current.state }));
    };
    publish();
    document.addEventListener("visibilitychange", publish);
    return () => document.removeEventListener("visibilitychange", publish);
  }, [tab, state]);

  useEffect(() => {
    if (!tab) return;
    const onAction = (event: Event) => {
      const action = (event as CustomEvent<MailSidebarAction>).detail;
      if (!action || typeof action !== "object") return;
      if (action.action === "hello") {
        const current = latest.current.state;
        if (current) window.dispatchEvent(new CustomEvent(MAIL_SIDEBAR_STATE, { detail: current }));
        return;
      }
      latest.current.onAction(action);
    };
    window.addEventListener(MAIL_SIDEBAR_ACTION, onAction);
    return () => window.removeEventListener(MAIL_SIDEBAR_ACTION, onAction);
  }, [tab]);

  useEffect(() => {
    const bridge = desktop();
    if (!bridge || !tab) return;
    return bridge.onCommand((command: DesktopCommand) => {
      switch (command.type) {
        case "quick-find":
          return latest.current.onCommand("switcher");
        case "new-page":
          return latest.current.onCommand("compose");
        case "shortcuts":
          return latest.current.onCommand("shortcuts");
        case "settings":
          return latest.current.onCommand("settings");
        case "navigate":
          if (command.path.startsWith("/") && !command.path.startsWith("//"))
            router.push(command.path);
          return;
      }
    });
  }, [tab, router]);
}

/**
 * Easel Desktop's Mail sidebar view (`/mail/desktop-sidebar`): Mail's sidebar alone, drawn from
 * the mail tab on screen and steering it.
 */
export function DesktopMailSidebar() {
  const [state, setState] = useState<MailSidebarState | null>(null);
  const { workspace } = useWorkspace();
  useDesktopEventRelay("sidebar");
  useReportTheme(true);

  useEffect(() => {
    const onState = (event: Event) => {
      const next = (event as CustomEvent<MailSidebarState>).detail;
      if (next?.boot) setState(next);
    };
    // Its search row would open the switcher here; it belongs to the tab.
    const onSwitcher = () => act({ action: "switcher" });
    window.addEventListener(MAIL_SIDEBAR_STATE, onState);
    window.addEventListener("easel:mail-switcher", onSwitcher);
    act({ action: "hello" });
    return () => {
      window.removeEventListener(MAIL_SIDEBAR_STATE, onState);
      window.removeEventListener("easel:mail-switcher", onSwitcher);
    };
  }, []);

  const nav = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const bridge = desktop();
    const el = nav.current;
    if (!bridge || !el) return;
    const report = () =>
      bridge.reportPage({
        shell: "sidebar",
        sidebarCollapsed: false,
        sidebarWidth: Math.round(el.getBoundingClientRect().width) || 248,
        workspaceSlug: workspace.slug,
        workspaceName: workspace.name,
      });
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [workspace.slug, workspace.name]);

  const value = useMemo<MailAppValue | null>(
    () =>
      state?.boot.database
        ? {
            boot: state.boot,
            info: state.boot.database,
            compose: () => act({ action: "compose" }),
            editLabel: (label, auto) =>
              act({ action: "edit-label", labelId: label?.id ?? null, auto }),
            openSettings: (tab) => act({ action: "settings", tab }),
            refreshBoot: async () => act({ action: "refresh" }),
            syncing: state.syncing,
            syncAll: () => act({ action: "sync" }),
            openId: null,
            chips: [],
            setChips: () => {},
          }
        : null,
    [state],
  );

  return (
    <DesktopModeProvider value="sidebar">
      <DesktopSidebarFrame>
        {/* The workspace sidebar's colour, so it meets the title bar above without a seam. */}
        <div
          ref={nav}
          className="flex h-dvh w-[248px]"
          style={{ "--sidebar-bg": "var(--bg-sidebar)" } as React.CSSProperties}
        >
          {value && state ? (
            <MailAppContext.Provider value={value}>
              <MailSidebar
                store={null}
                reorderable
                views={state.views}
                activeViewId={state.activeViewId}
                quickSource={state.quickSource}
                quickLabel={state.quickLabel}
                onView={(id) => act({ action: "view", id })}
                onSource={(id) => act({ action: "source", id })}
                onLabel={(id) => act({ action: "label", id })}
                onAddView={() => act({ action: "add-view" })}
                onEditView={(view) => act({ action: "edit-view", id: view.id })}
                onReorderViews={(ids) => act({ action: "reorder-views", ids })}
                onReorderLabels={(ids) => act({ action: "reorder-labels", ids })}
                onShortcuts={() => act({ action: "shortcuts" })}
              />
            </MailAppContext.Provider>
          ) : (
            <div className="h-full w-full bg-[var(--sidebar-bg,var(--bg-secondary))] p-3">
              <Skeleton className="h-7 w-[70%]" />
              <div className="mt-6 space-y-2.5">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-4" style={{ width: `${72 - i * 6}%` }} />
                ))}
              </div>
            </div>
          )}
        </div>
      </DesktopSidebarFrame>
    </DesktopModeProvider>
  );
}
