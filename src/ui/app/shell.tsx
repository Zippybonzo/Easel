"use client";

import { cn } from "@/lib/cn";
import { matches } from "@/lib/keyboard";
import { usePresence, useToggleMotion } from "@/lib/motion";
import { isSettingsPath, settingsTabFromPath, workspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import { useIsMobile } from "@/lib/use-media-query";
import type { SidebarTree } from "@/server/db/queries/sidebar";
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
import { useInternalLinkRouting } from "./internal-links";
import { clearNavigation, peekNavigation, useNavIntent } from "./nav-intent";
import { NavProgress } from "./nav-progress";
import type { PanelKind } from "./panels";
import { PendingPage } from "./pending-page";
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
import { CREATE_PAGE_EVENT, REVEAL_EVENT, Sidebar } from "./sidebar";
import { type BreadcrumbEntry, type PageMeta, Topbar } from "./topbar";
import { warmEditor } from "./warm";

const RightPanel = dynamic(() => import("./panels").then((m) => m.RightPanel), {
  ssr: false,
  loading: () => (
    <div
      className="hidden h-full w-[var(--panel-width)] shrink-0 border-l border-[var(--border)] md:block"
      aria-hidden
    />
  ),
});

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
    toast(`${label} could not be opened. Please try again.`, { tone: "error" });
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
  children,
}: {
  tree: SidebarTree;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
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

  useEffect(() => {
    const warm = () => {
      warmEditor();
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

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail ?? "account";
      if (detail) setSettingsTab(detail);
      setSettingsOpen(true);
    };
    window.addEventListener("easel:open-settings", handler as EventListener);
    return () => window.removeEventListener("easel:open-settings", handler as EventListener);
  }, []);

  useLayoutEffect(() => {
    setCollapsed(readStorage("easel-sidebar-collapsed") === "1");
  }, []);

  useEffect(() => {
    window.dispatchEvent(new Event("easel:navigate"));
    setScrolled(false);
    setMobileNavOpen(false);
    mainRef.current?.scrollTo({ top: 0 });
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

  const openQuickFind = useCallback(() => setQuickFind(true), []);
  const closeQuickFind = useCallback(() => setQuickFind(false), []);
  const expandSidebar = useCallback(() => onCollapsedChange(false), [onCollapsedChange]);
  const closePanel = useCallback(() => setActivePanel(null), []);

  const onSettingsOpenChange = useCallback(
    (v: boolean) => {
      setSettingsOpen(v);
      if (!v && isSettingsPath(pathname)) leaveSettings();
    },
    [pathname, leaveSettings],
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;

      if (matches(e, "mod+k") || (matches(e, "mod+p") && !typing)) {
        e.preventDefault();
        setQuickFind(true);
        return;
      }
      if (matches(e, "mod+\\")) {
        e.preventDefault();
        if (isMobile) setMobileNavOpen((v) => !v);
        else onCollapsedChange(!collapsed);
        return;
      }
      if (matches(e, "mod+shift+l")) {
        e.preventDefault();
        setTheme(resolveTheme(preference) !== "light" ? "light" : "dark");
        return;
      }
      if (matches(e, "mod+,") && !typing) {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (matches(e, "mod+shift+n") && !typing) {
        e.preventDefault();
        // The sidebar creates it (and marks the onboarding step), with its optimistic row.
        window.dispatchEvent(new Event(CREATE_PAGE_EVENT));
        return;
      }
      if (matches(e, "mod+[") && !typing) {
        e.preventDefault();
        history.back();
      }
      if (matches(e, "mod+]") && !typing) {
        e.preventDefault();
        history.forward();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [collapsed, isMobile, onCollapsedChange, router, setTheme, preference, toast]);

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

  return (
    <ShellContext.Provider value={value}>
      <div
        className="easel-viewport flex w-full overflow-hidden bg-[var(--bg-primary)]"
        style={{ height: "calc(100dvh - var(--easel-banner-height, 0px))" }}
      >
        <a href="#easel-main" className="easel-skip">
          Skip to content
        </a>
        {isMobile && navPresence.mounted ? (
          <button
            type="button"
            aria-label="Close navigation"
            tabIndex={-1}
            data-state={navPresence.state}
            className="easel-overlay fixed inset-0 z-40 bg-[var(--bg-overlay)]"
            onClick={closeMobileNav}
          />
        ) : null}

        <Sidebar
          tree={tree}
          collapsed={collapsed}
          onCollapsedChange={onCollapsedChange}
          onOpenSearch={openQuickFind}
          mobile={isMobile}
          mobileOpen={mobileNavOpen}
          onMobileClose={closeMobileNav}
        />

        <div className="flex min-w-0 flex-1 flex-col" inert={isMobile && mobileNavOpen}>
          <div className="flex min-h-0 flex-1">
            <main
              ref={mainRef}
              id="easel-main"
              tabIndex={-1}
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 8)}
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
                  sidebarCollapsed={collapsed}
                  onExpandSidebar={expandSidebar}
                  onTogglePanel={setActivePanel}
                  activePanel={activePanel}
                  overCover={!!pageMeta?.hasCover && !scrolled}
                  mobile={isMobile}
                  onOpenMobileNav={openMobileNav}
                />
              </ErrorBoundary>
              <div className="relative">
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
      <Suspense fallback={null}>
        <HistoryHost page={pageMeta} />
      </Suspense>
      <NavProgress />
    </ShellContext.Provider>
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
    // The sidebar opens every ancestor of the page you're on, so the tree always shows where
    // you are however you got here (search, a link, a mention, the back button).
    window.dispatchEvent(
      new CustomEvent(REVEAL_EVENT, { detail: breadcrumbs.slice(0, -1).map((b) => b.id) }),
    );
    return () => {
      setPageMeta(null);
      setBreadcrumbs([]);
    };
  }, [JSON.stringify(breadcrumbs), JSON.stringify(meta)]);
  return null;
}

const PAGE_ID_PATH = /^\/([0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/;
const PENDING_TIMEOUT_MS = 10_000;

function PendingOverlay({ pathname }: { pathname: string }) {
  const intent = useNavIntent();
  const ref = useRef<HTMLDivElement | null>(null);
  const lastPath = useRef(pathname);
  const currentId = PAGE_ID_PATH.exec(pathname)?.[1] ?? null;
  const show = !!intent && intent.id !== currentId;

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    const pending = peekNavigation();
    if (pending && PAGE_ID_PATH.exec(pathname)?.[1] !== pending.id) clearNavigation(pending.id);
  }, [pathname]);

  useEffect(() => {
    if (!intent) return;
    const timer = setTimeout(() => clearNavigation(intent.id), PENDING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [intent]);

  useEffect(() => {
    if (show) ref.current?.closest("main")?.scrollTo({ top: 0 });
  }, [show]);

  if (!show) return null;
  return (
    <div ref={ref} className="absolute inset-0 z-[3] bg-[var(--bg-primary)]">
      <PendingPage pending={intent} />
    </div>
  );
}
