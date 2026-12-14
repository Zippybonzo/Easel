"use client";

import { cn } from "@/lib/cn";
import { desktop } from "@/lib/desktop";
import { isMac, matches } from "@/lib/keyboard";
import { usePresence, useToggleMotion } from "@/lib/motion";
import { isSettingsPath, settingsTabFromPath, workspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import { useIsMobile } from "@/lib/use-media-query";
import type { SidebarTree } from "@/server/db/queries/sidebar";
import { useOptionalChat } from "@/ui/chat/store";
import { X } from "@/ui/icons";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { iconButtonClass } from "../button";
import { ErrorBoundary, ErrorNotice } from "../error-boundary";
import { HistoryHost } from "../history/history-host";
import { useToast } from "../toast";
import { useLatch } from "../use-latch";
import { useDesktopBridge } from "./desktop-bridge";
import { DesktopModeProvider, type DesktopShellMode } from "./desktop-mode";
import { DesktopSidebarFrame, isDesktopSidebarPath, useDesktopEventRelay } from "./desktop-sidebar";
import { useInternalLinkRouting } from "./internal-links";
import { setOnScreenTrail } from "./move-undo";
import { clearNavigation, peekNavigation, useNavIntent } from "./nav-intent";
import { NavProgress } from "./nav-progress";
import { isNewPageKey } from "./new-page-key";
import type { PanelKind } from "./panels";
import { PendingPage, pendingShape } from "./pending-page";
import { resolveTheme, useTheme, useWorkspace } from "./providers";
import {
  RESTORE_WINDOW_MS,
  SCROLL_MEMORY_KEY,
  type ScrollMemory,
  canReach,
  clampScroll,
  hashTakesOver,
  parseScrollMemory,
  rememberScroll,
  serializeScrollMemory,
} from "./scroll-memory";
import { CLOSE_SETTINGS_EVENT } from "./shell-events";
import { OPEN_SHORTCUTS_EVENT, ShortcutsHelp } from "./shortcuts-help";
import { CREATE_PAGE_EVENT, REVEAL_EVENT, Sidebar } from "./sidebar";
import { useTabBadge } from "./tab-badge";
import { type BreadcrumbEntry, type PageMeta, Topbar } from "./topbar";

const RightPanel = dynamic(() => import("./panels").then((m) => m.RightPanel), {
  ssr: false,
  loading: () => (
    <div
      className="hidden h-full w-[var(--panel-width)] shrink-0 border-l border-[var(--border)] md:block"
      aria-hidden
    />
  ),
});

const AgentHost = dynamic(() => import("../ai/agent/panel").then((m) => m.AgentHost), {
  ssr: false,
});

const MailComposeRoot = dynamic(
  () => import("../mail/compose-root").then((m) => m.MailComposeRoot),
  { ssr: false },
);
const QuickFind = dynamic(() => import("./quick-find").then((m) => m.QuickFind), { ssr: false });

const SettingsDialog = dynamic(() => import("./settings/dialog").then((m) => m.SettingsDialog), {
  ssr: false,
});

const topbarFallback = ({ reset }: { reset: () => void }) => (
  <div className="sticky top-0 z-20 flex h-[var(--topbar-height)] items-center bg-[var(--bg-primary)] px-3">
    <ErrorNotice compact title="The top bar failed to load" onRetry={reset} />
  </div>
);

function PanelCrash({
  mobile,
  onClose,
  onRetry,
}: {
  mobile: boolean;
  onClose: () => void;
  onRetry: () => void;
}) {
  return (
    <aside
      className={cn(
        "flex flex-col bg-[var(--bg-primary)]",
        mobile
          ? "fixed inset-0 z-50"
          : "h-full w-[var(--panel-width)] shrink-0 border-l border-[var(--border)]",
      )}
      style={
        mobile ? { paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)" } : undefined
      }
    >
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center justify-end border-b border-[var(--border)] px-4">
        <button
          type="button"
          className={cn(iconButtonClass, "easel-tap-target")}
          onClick={onClose}
          aria-label="Close panel"
        >
          <X size={16} />
        </button>
      </div>
      <div className="p-3">
        <ErrorNotice title="This panel failed to load" onRetry={onRetry} />
      </div>
    </aside>
  );
}

function OverlayCrash({ label, onClose }: { label: string; onClose: () => void }) {
  const { toast } = useToast();
  useEffect(() => {
    toast(`Couldn’t open ${label}. Try again.`, { tone: "error" });
    onClose();
  }, []);
  return null;
}

type ShellContextValue = {
  setBreadcrumbs: (b: BreadcrumbEntry[]) => void;
  setPageMeta: (p: PageMeta | null) => void;
  openPanel: (p: PanelKind | null) => void;
  activePanel: PanelKind | null;
  openQuickFind: () => void;
};

const ShellContext = createContext<ShellContextValue>({
  setBreadcrumbs: () => {},
  setPageMeta: () => {},
  openPanel: () => {},
  activePanel: null,
  openQuickFind: () => {},
});

export const useShell = () => useContext(ShellContext);

export function Shell({
  tree,
  desktopApp = false,
  children,
}: {
  tree: SidebarTree;
  /**
   * Rendering for Easel Desktop (its user agent says so): tabs leave the sidebar to the app,
   * which shows it from its own view at `/w/<slug>/desktop-sidebar`. See ./desktop-sidebar.
   */
  desktopApp?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const mode: DesktopShellMode = !desktopApp
    ? "web"
    : isDesktopSidebarPath(pathname)
      ? "sidebar"
      : "tab";
  const sidebarView = mode === "sidebar";
  useDesktopEventRelay(mode);
  const { preference, setTheme } = useTheme();
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const navRef = useRef<{
    current: string | null;
    previous: string | null;
    outside: string | null;
  }>({ current: null, previous: null, outside: null });
  const [collapsed, setCollapsed] = useState(false);
  const [quickFind, setQuickFind] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbEntry[]>([]);
  const [pageMeta, setPageMeta] = useState<PageMeta | null>(null);
  const [activePanel, setActivePanel] = useState<PanelKind | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("account");
  const [scrolled, setScrolled] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsMounted = useLatch(shortcutsOpen);
  const mainRef = useRef<HTMLElement | null>(null);
  const lastPanel = useRef<PanelKind | null>(null);
  const isMobile = useIsMobile();
  const panelPresence = usePresence(!!activePanel, 100);
  const navPresence = usePresence(mobileNavOpen, 100);
  if (activePanel) lastPanel.current = activePanel;
  const shownPanel = activePanel ?? lastPanel.current;
  const quickFindMounted = useLatch(quickFind);
  const settingsMounted = useLatch(settingsOpen);

  useInternalLinkRouting();
  useToggleMotion();

  // The overlays any screen can open load while the shell is idle. The editor is not among
  // them: evaluating it is the biggest single task in the app, and screens without one would pay
  // for it at every load. It loads on intent instead: a pointer or focus reaching a page link or
  // sidebar row, or the start of a navigation (./nav-intent, ./warm).
  useEffect(() => {
    const warm = () => {
      void import("./quick-find");
      void import("./panels");
    };
    if ("requestIdleCallback" in window) {
      const handle = window.requestIdleCallback(warm, { timeout: 5000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(warm, 3000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const nav = navRef.current;
    nav.previous = nav.current;
    nav.current = pathname;
    if (!isSettingsPath(pathname)) nav.outside = pathname;
    const tab = settingsTabFromPath(pathname);
    if (tab) {
      setSettingsTab(tab);
      setSettingsOpen(true);
    }
  }, [pathname]);

  const leaveSettings = useCallback(() => {
    const { previous, outside } = navRef.current;
    if (previous && !isSettingsPath(previous)) router.back();
    else router.push(outside ?? workspacePath(workspace.slug));
  }, [router, workspace.slug]);

  // The sidebar view is too narrow for dialogs: they open in the tab on screen.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail ?? "account";
      if (sidebarView) {
        desktop()?.dispatch({ type: "settings", tab: detail || "account" });
        return;
      }
      if (detail) setSettingsTab(detail);
      setSettingsOpen(true);
    };
    window.addEventListener("easel:open-settings", handler as EventListener);
    return () => window.removeEventListener("easel:open-settings", handler as EventListener);
  }, [sidebarView]);

  useEffect(() => {
    const open = () =>
      sidebarView ? desktop()?.dispatch({ type: "shortcuts" }) : setShortcutsOpen(true);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, open);
    return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, open);
  }, [sidebarView]);

  useLayoutEffect(() => {
    setCollapsed(readStorage("easel-sidebar-collapsed") === "1");
  }, []);

  // Where you were on each screen. Back and Forward (and a reload) return you there; any other
  // navigation starts at the top.
  const scrollMemory = useRef<ScrollMemory | null>(null);
  const memory = useCallback(() => {
    if (!scrollMemory.current)
      scrollMemory.current = parseScrollMemory(readStorage(SCROLL_MEMORY_KEY, "session"));
    return scrollMemory.current;
  }, []);
  const persistScroll = useCallback(() => {
    if (scrollMemory.current)
      writeStorage(SCROLL_MEMORY_KEY, serializeScrollMemory(scrollMemory.current), "session");
  }, []);
  const restoreKey = useRef<string | null>(null);
  // The path the shell has rendered, which lags `location` for a moment during a navigation.
  const renderedPath = useRef(pathname);

  useEffect(() => {
    const here = () => location.pathname + location.search;
    const entry = performance.getEntriesByType?.("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (entry?.type === "reload" || entry?.type === "back_forward") restoreKey.current = here();
    const onPop = () => {
      // A Back that only changes the query (a database view or filter) doesn't swap the page,
      // so there is no restore to wait for.
      if (location.pathname !== renderedPath.current) restoreKey.current = here();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") persistScroll();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("pagehide", persistScroll);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pagehide", persistScroll);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [persistScroll]);

  const onMainScroll = (e: React.UIEvent<HTMLElement>) => {
    const top = e.currentTarget.scrollTop;
    setScrolled(top > 8);
    // While a page is on its way in, the one you're leaving is scrolled up under the pending
    // overlay; that isn't where you were.
    // Likewise the gap between the address changing and the new page rendering (the scroller is
    // still the old page's, or has just been clamped), and a restore that hasn't happened yet.
    if (peekNavigation() || location.pathname !== pathname || restoreKey.current) return;
    rememberScroll(memory(), location.pathname + location.search, top);
  };

  useEffect(() => {
    window.dispatchEvent(new Event("easel:navigate"));
    setScrolled(false);
    setMobileNavOpen(false);
    const main = mainRef.current;
    if (!main) return;
    const key = location.pathname + location.search;
    renderedPath.current = location.pathname;
    const restoring = restoreKey.current === key && !hashTakesOver(location.hash);
    restoreKey.current = null;
    persistScroll();
    const target = restoring ? (memory().get(key) ?? 0) : 0;
    main.scrollTo({ top: clampScroll(target, main.scrollHeight, main.clientHeight) });
    if (!target || canReach(target, main.scrollHeight, main.clientHeight)) return;
    // Pages and databases render late: keep reaching for the spot each frame until the page is
    // tall enough (RESTORE_WINDOW_MS), and give way the moment the person scrolls, clicks or types.
    const started = performance.now();
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    let frame = 0;
    const stop = () => {
      cancelAnimationFrame(frame);
      for (const type of inputs) window.removeEventListener(type, stop, true);
    };
    const step = () => {
      main.scrollTo({ top: clampScroll(target, main.scrollHeight, main.clientHeight) });
      if (
        canReach(target, main.scrollHeight, main.clientHeight) ||
        performance.now() - started > RESTORE_WINDOW_MS
      )
        stop();
      else frame = requestAnimationFrame(step);
    };
    for (const type of inputs)
      window.addEventListener(type, stop, { capture: true, passive: true });
    frame = requestAnimationFrame(step);
    return stop;
  }, [pathname]);

  useEffect(() => {
    if (!isMobile) setMobileNavOpen(false);
  }, [isMobile]);

  // The drawer and the full-screen panel both sit above the page; stop the
  // page behind them from scrolling while either is open.
  useEffect(() => {
    const locked = isMobile && (mobileNavOpen || !!activePanel);
    if (!locked) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isMobile, mobileNavOpen, activePanel]);

  // The drawer is a modal: focus goes in when it opens (the Sidebar picks the current page)
  // and back to whatever opened it when it closes.
  const navOpenerRef = useRef<HTMLElement | null>(null);
  const openMobileNav = useCallback(() => {
    navOpenerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMobileNavOpen(true);
  }, []);
  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false);
    const opener = navOpenerRef.current;
    navOpenerRef.current = null;
    if (opener?.isConnected) requestAnimationFrame(() => opener.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileNav();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, closeMobileNav]);

  const onCollapsedChange = useCallback((v: boolean) => {
    setCollapsed(v);
    writeStorage("easel-sidebar-collapsed", v ? "1" : "0");
  }, []);

  const openQuickFind = useCallback(
    () => (sidebarView ? desktop()?.dispatch({ type: "quick-find" }) : setQuickFind(true)),
    [sidebarView],
  );
  // In Desktop the sidebar is the window's, beside every tab; the window opens and closes it.
  const toggleDesktopSidebar = useCallback(
    () => desktop()?.dispatch({ type: "toggle-sidebar" }),
    [],
  );
  const closeQuickFind = useCallback(() => setQuickFind(false), []);
  const expandSidebar = useCallback(() => onCollapsedChange(false), [onCollapsedChange]);
  const closePanel = useCallback(() => setActivePanel(null), []);

  // Closing a panel unmounts whatever had focus inside it. Put focus back on the top-bar button
  // that opens it (history and analytics live in the ⋯ menu), so the keyboard isn't left at the
  // top of the document.
  const openPanelKind = useRef<PanelKind | null>(null);
  useEffect(() => {
    const closed = openPanelKind.current;
    openPanelKind.current = activePanel;
    if (activePanel || !closed) return;
    const frame = requestAnimationFrame(() => {
      // Focus is still on its way out with the panel (it animates closed), or already gone.
      const active = document.activeElement;
      const stranded =
        !active ||
        active === document.body ||
        !active.isConnected ||
        !!active.closest("aside[data-state='closed']");
      if (!stranded) return;
      const label =
        closed === "comments" ? "Comments" : closed === "updates" ? "Updates" : "More options";
      document
        .querySelector<HTMLElement>(`#easel-main header button[aria-label^="${label}"]`)
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [activePanel]);

  const onSettingsOpenChange = useCallback(
    (v: boolean) => {
      setSettingsOpen(v);
      if (!v && isSettingsPath(pathname)) leaveSettings();
    },
    [pathname, leaveSettings],
  );

  useEffect(() => {
    const close = () => onSettingsOpenChange(false);
    window.addEventListener(CLOSE_SETTINGS_EVENT, close);
    return () => window.removeEventListener(CLOSE_SETTINGS_EVENT, close);
  }, [onSettingsOpenChange]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;

      if (matches(e, "mod+k") || (matches(e, "mod+p") && !typing)) {
        e.preventDefault();
        openQuickFind();
        return;
      }
      if (matches(e, "mod+\\")) {
        e.preventDefault();
        if (mode !== "web") toggleDesktopSidebar();
        else if (isMobile) setMobileNavOpen((v) => !v);
        else onCollapsedChange(!collapsed);
        return;
      }
      if (matches(e, "mod+shift+l") && !typing) {
        e.preventDefault();
        setTheme(resolveTheme(preference) !== "light" ? "light" : "dark");
        return;
      }
      if (matches(e, "mod+,") && !typing) {
        e.preventDefault();
        if (sidebarView) desktop()?.dispatch({ type: "settings" });
        else setSettingsOpen(true);
        return;
      }
      if (isNewPageKey(e, isMac) && !typing) {
        e.preventDefault();
        // The sidebar creates it (and marks the onboarding step), with its optimistic row.
        window.dispatchEvent(new Event(CREATE_PAGE_EVENT));
        return;
      }
      // "?" too, but only where a key isn't already someone's: not while typing, and not in
      // a grid, menu or dialog that takes printable keys itself.
      if (
        (matches(e, "mod+/") && !e.defaultPrevented) ||
        (e.key === "?" &&
          !typing &&
          !e.defaultPrevented &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !target?.closest?.(
            "[role='grid'],[role='application'],[role='listbox'],[role='menu'],[role='dialog'],[cmdk-root]",
          ))
      ) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      // The sidebar view has no history of its own; Desktop's menu takes these to the tab.
      if (matches(e, "mod+[") && !typing && !sidebarView) {
        e.preventDefault();
        history.back();
      }
      if (matches(e, "mod+]") && !typing && !sidebarView) {
        e.preventDefault();
        history.forward();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    collapsed,
    isMobile,
    onCollapsedChange,
    router,
    setTheme,
    preference,
    toast,
    mode,
    sidebarView,
    openQuickFind,
    toggleDesktopSidebar,
  ]);

  // Inside Easel Desktop these come from (and are reported to) the title bar.
  useDesktopBridge({
    mode,
    page: pageMeta,
    sidebarCollapsed: sidebarView ? false : isMobile ? !mobileNavOpen : collapsed,
    toggleSidebar: () => {
      if (isMobile) setMobileNavOpen((open) => !open);
      else onCollapsedChange(!collapsed);
    },
    openQuickFind,
    openSettings: (tab) =>
      window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: tab ?? "account" })),
    openShortcuts: () => setShortcutsOpen(true),
  });

  // Browser tabs show the same count Desktop puts on the dock: inbox plus chat mentions.
  const tabChat = useOptionalChat();
  const { unreadCount: tabInbox } = useWorkspace();
  useTabBadge(sidebarView ? 0 : tabInbox + (tabChat?.totals.mentions ?? 0));

  // While a page is on its way in, the bar already sits the way it will over that page: clear
  // over its cover, solid over a plain one (the pending page draws the cover's space).
  const intent = useNavIntent();
  const arrivingCover = useMemo(
    () => (intent && pageMeta?.id !== intent.id ? pendingShape(intent).hasCover : null),
    [intent, pageMeta?.id],
  );
  const overCover = (arrivingCover ?? !!pageMeta?.hasCover) && !scrolled;

  // A new object each render would re-render the agent host with every shell update.
  const agentPage = useMemo(
    () => (pageMeta ? { id: pageMeta.id, title: pageMeta.title } : null),
    [pageMeta?.id, pageMeta?.title],
  );

  const value = useMemo(
    () => ({
      setBreadcrumbs,
      setPageMeta,
      openPanel: setActivePanel,
      activePanel,
      openQuickFind,
    }),
    [activePanel, openQuickFind],
  );

  // Easel Desktop's sidebar view: the sidebar alone, steered by the tab on screen.
  if (sidebarView)
    return (
      <DesktopModeProvider value={mode}>
        <ShellContext.Provider value={value}>
          <div className="easel-desktop-sidebar flex h-dvh overflow-hidden">
            <DesktopSidebarFrame>
              <Sidebar
                tree={tree}
                collapsed={false}
                onCollapsedChange={(close) => {
                  if (close) toggleDesktopSidebar();
                }}
                onOpenSearch={openQuickFind}
                mobile={false}
                mobileOpen={false}
                onMobileClose={toggleDesktopSidebar}
              />
            </DesktopSidebarFrame>
          </div>
        </ShellContext.Provider>
      </DesktopModeProvider>
    );

  return (
    <DesktopModeProvider value={mode}>
      <ShellContext.Provider value={value}>
        <div
          className="easel-viewport flex w-full overflow-hidden bg-[var(--bg-primary)]"
          style={{ height: "calc(100dvh - var(--easel-banner-height, 0px))" }}
        >
          <a href="#easel-main" className="easel-skip">
            Skip to content
          </a>
          {mode === "web" && isMobile && navPresence.mounted ? (
            <button
              type="button"
              aria-label="Close navigation"
              tabIndex={-1}
              data-state={navPresence.state}
              className="easel-overlay fixed inset-0 z-40 bg-[var(--bg-overlay)]"
              onClick={closeMobileNav}
            />
          ) : null}

          {/* A desktop tab's sidebar is the window's, drawn beside it. */}
          {mode === "tab" ? null : (
            <Sidebar
              tree={tree}
              collapsed={collapsed}
              onCollapsedChange={onCollapsedChange}
              onOpenSearch={openQuickFind}
              mobile={isMobile}
              mobileOpen={mobileNavOpen}
              onMobileClose={closeMobileNav}
            />
          )}

          <div
            className="flex min-w-0 flex-1 flex-col"
            inert={mode === "web" && isMobile && mobileNavOpen}
          >
            <div className="flex min-h-0 flex-1">
              <main
                ref={mainRef}
                id="easel-main"
                tabIndex={-1}
                onScroll={onMainScroll}
                className="easel-touch-scroll relative min-w-0 flex-1 overflow-y-auto outline-none easel-scroll"
              >
                <ErrorBoundary
                  label="Top bar"
                  compact
                  resetKey={pageMeta?.id}
                  fallback={topbarFallback}
                >
                  <Topbar
                    breadcrumbs={breadcrumbs}
                    page={pageMeta}
                    sidebarCollapsed={mode === "tab" ? false : collapsed}
                    onExpandSidebar={mode === "tab" ? toggleDesktopSidebar : expandSidebar}
                    onTogglePanel={setActivePanel}
                    activePanel={activePanel}
                    overCover={overCover}
                    mobile={isMobile}
                    // A desktop tab's sidebar is the window's: no drawer, so no button for one.
                    onOpenMobileNav={mode === "tab" ? undefined : openMobileNav}
                  />
                </ErrorBoundary>
                {/* flow-root: a page with a cover tucks it under the bar with a negative margin,
                  which would otherwise pull this box (and the pending overlay in it) up with it,
                  so the overlay hopped by the bar's height just as it handed over. */}
                <div className="relative flow-root">
                  {children}
                  <PendingOverlay pathname={pathname} />
                </div>
              </main>
              {panelPresence.mounted && shownPanel && pageMeta ? (
                <ErrorBoundary
                  label="Panel"
                  resetKey={`${shownPanel}:${pageMeta.id}`}
                  fallback={({ reset }) => (
                    <PanelCrash mobile={isMobile} onClose={closePanel} onRetry={reset} />
                  )}
                >
                  <RightPanel
                    kind={shownPanel}
                    pageId={pageMeta.id}
                    closing={!activePanel}
                    onClose={closePanel}
                    mobile={isMobile}
                  />
                </ErrorBoundary>
              ) : null}
              <ErrorBoundary label="Easel Agent" fallback={() => null}>
                <AgentHost
                  page={agentPage}
                  mobile={isMobile}
                  besidePanel={!!activePanel && !isMobile}
                />
              </ErrorBoundary>
            </div>
          </div>
        </div>
        {quickFindMounted ? (
          <ErrorBoundary
            label="Quick find"
            resetKey={quickFind}
            fallback={() => <OverlayCrash label="Quick find" onClose={closeQuickFind} />}
          >
            <QuickFind open={quickFind} onOpenChange={setQuickFind} />
          </ErrorBoundary>
        ) : null}
        {/* Compose windows belong to the app: a reply begun on any email's page survives navigation. */}
        <ErrorBoundary label="Compose" compact>
          <MailComposeRoot />
        </ErrorBoundary>
        {settingsMounted ? (
          <ErrorBoundary
            label="Settings"
            resetKey={settingsOpen}
            fallback={() => (
              <OverlayCrash label="Settings" onClose={() => onSettingsOpenChange(false)} />
            )}
          >
            <SettingsDialog
              open={settingsOpen}
              initialTab={settingsTab}
              onOpenChange={onSettingsOpenChange}
            />
          </ErrorBoundary>
        ) : null}
        {shortcutsMounted ? (
          <ErrorBoundary
            label="Keyboard shortcuts"
            resetKey={shortcutsOpen}
            fallback={() => (
              <OverlayCrash label="Keyboard shortcuts" onClose={() => setShortcutsOpen(false)} />
            )}
          >
            <ShortcutsHelp open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
          </ErrorBoundary>
        ) : null}
        <Suspense fallback={null}>
          <HistoryHost page={pageMeta} />
        </Suspense>
        <NavProgress />
      </ShellContext.Provider>
    </DesktopModeProvider>
  );
}

export function PageChrome({
  breadcrumbs,
  meta,
}: {
  breadcrumbs: BreadcrumbEntry[];
  meta: PageMeta | null;
}) {
  const { setBreadcrumbs, setPageMeta } = useShell();
  useEffect(() => {
    setBreadcrumbs(breadcrumbs);
    setPageMeta(meta);
    // The page has arrived (a base never mounts a PageView, which clears it for pages).
    if (meta) clearNavigation(meta.id);
    setOnScreenTrail(breadcrumbs.map((b) => b.id));
    // The sidebar opens every ancestor of the page you're on, so the tree always shows where
    // you are however you got here (search, a link, a mention, the back button).
    window.dispatchEvent(
      new CustomEvent(REVEAL_EVENT, { detail: breadcrumbs.slice(0, -1).map((b) => b.id) }),
    );
    return () => {
      setPageMeta(null);
      setBreadcrumbs([]);
      setOnScreenTrail([]);
    };
  }, [JSON.stringify(breadcrumbs), JSON.stringify(meta)]);
  return null;
}

const PAGE_ID_PATH = /^\/([0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/;
const PENDING_TIMEOUT_MS = 10_000;
/** The overlay's crossfade out (.easel-pending-overlay, --dur-fade). */
const PENDING_EXIT_MS = 150;

function PendingOverlay({ pathname }: { pathname: string }) {
  const intent = useNavIntent();
  const ref = useRef<HTMLDivElement | null>(null);
  const lastPath = useRef(pathname);
  const currentId = PAGE_ID_PATH.exec(pathname)?.[1] ?? null;
  const show = !!intent && intent.id !== currentId;
  // It covers the page you are leaving at once, and when the next one arrives it stays a moment
  // to crossfade into it (that page is fading in itself), so there is never a blank frame.
  const presence = usePresence(show, PENDING_EXIT_MS);
  const shown = useRef(intent);
  if (show) shown.current = intent;

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    const pending = peekNavigation();
    if (pending && PAGE_ID_PATH.exec(pathname)?.[1] !== pending.id) clearNavigation(pending.id);
  }, [pathname]);

  useEffect(() => {
    if (!intent) return;
    // A page being made waits for the server's answer (made or failed) rather than the clock.
    const wait =
      intent.fresh && intent.id.startsWith("new:") ? PENDING_TIMEOUT_MS * 3 : PENDING_TIMEOUT_MS;
    const timer = setTimeout(() => clearNavigation(intent.id), wait);
    return () => clearTimeout(timer);
  }, [intent]);

  useEffect(() => {
    if (show) ref.current?.closest("main")?.scrollTo({ top: 0 });
  }, [show]);

  if (!presence.mounted) return null;
  return (
    <div
      ref={ref}
      data-state={presence.state}
      className="easel-pending-overlay absolute inset-0 z-[3] bg-[var(--bg-primary)]"
    >
      <PendingPage pending={shown.current} crumbs={show} />
    </div>
  );
}
