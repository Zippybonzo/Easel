"use client";

import { apiPost } from "@/lib/fetcher";
import { matches } from "@/lib/keyboard";
import { isSettingsPath, settingsTabFromPath, workspacePath } from "@/lib/paths";
import { useIsMobile } from "@/lib/use-media-query";
import type { SidebarTree } from "@/server/db/queries/sidebar";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useInternalLinkRouting } from "./internal-links";
import { type PanelKind, RightPanel } from "./panels";
import { useTheme, useWorkspace } from "./providers";
import { QuickFind } from "./quick-find";
import { SettingsDialog } from "./settings/dialog";
import { Sidebar } from "./sidebar";
import { type BreadcrumbEntry, type PageMeta, Topbar } from "./topbar";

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
  const { theme, setTheme } = useTheme();
  const { workspace } = useWorkspace();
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
  const isMobile = useIsMobile();

  useInternalLinkRouting();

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

  useEffect(() => {
    setCollapsed(localStorage.getItem("easel-sidebar-collapsed") === "1");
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

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  const onCollapsedChange = useCallback((v: boolean) => {
    setCollapsed(v);
    localStorage.setItem("easel-sidebar-collapsed", v ? "1" : "0");
  }, []);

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
        setTheme(theme === "dark" ? "light" : "dark");
        return;
      }
      if (matches(e, "mod+,") && !typing) {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (matches(e, "mod+shift+n") && !typing) {
        e.preventDefault();
        apiPost<{ id: string }>("/api/pages", {
          parentType: "workspace_private",
          parentId: null,
        }).then((page) => {
          window.dispatchEvent(new Event("easel:sidebar-refresh"));
          router.push(`/${page.id}`);
        });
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
  }, [collapsed, isMobile, onCollapsedChange, router, setTheme, theme]);

  const value = useMemo(
    () => ({
      setBreadcrumbs,
      setPageMeta,
      openPanel: setActivePanel,
      activePanel,
      openQuickFind: () => setQuickFind(true),
    }),
    [activePanel],
  );

  return (
    <ShellContext.Provider value={value}>
      <div
        className="easel-viewport flex w-full overflow-hidden bg-[var(--bg-primary)]"
        style={{ height: "calc(100dvh - var(--easel-banner-height, 0px))" }}
      >
        {isMobile && mobileNavOpen ? (
          <button
            type="button"
            aria-label="Close navigation"
            tabIndex={-1}
            className="easel-overlay fixed inset-0 z-40 bg-[var(--bg-overlay)]"
            onClick={() => setMobileNavOpen(false)}
          />
        ) : null}

        <Sidebar
          tree={tree}
          collapsed={collapsed}
          onCollapsedChange={onCollapsedChange}
          onOpenSearch={() => setQuickFind(true)}
          mobile={isMobile}
          mobileOpen={mobileNavOpen}
          onMobileClose={() => setMobileNavOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            <main
              ref={mainRef}
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 8)}
              className="easel-touch-scroll relative min-w-0 flex-1 overflow-y-auto easel-scroll"
            >
              <Topbar
                breadcrumbs={breadcrumbs}
                page={pageMeta}
                sidebarCollapsed={collapsed}
                onExpandSidebar={() => onCollapsedChange(false)}
                onTogglePanel={setActivePanel}
                activePanel={activePanel}
                overCover={!!pageMeta?.hasCover && !scrolled}
                mobile={isMobile}
                onOpenMobileNav={() => setMobileNavOpen(true)}
              />
              {children}
            </main>
            {activePanel && pageMeta ? (
              <RightPanel
                kind={activePanel}
                pageId={pageMeta.id}
                onClose={() => setActivePanel(null)}
                mobile={isMobile}
              />
            ) : null}
          </div>
        </div>
      </div>
      <QuickFind open={quickFind} onOpenChange={setQuickFind} />
      <SettingsDialog
        open={settingsOpen}
        initialTab={settingsTab}
        onOpenChange={(v) => {
          setSettingsOpen(v);
          if (!v && isSettingsPath(pathname)) leaveSettings();
        }}
      />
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
    return () => {
      setPageMeta(null);
      setBreadcrumbs([]);
    };
  }, [JSON.stringify(breadcrumbs), JSON.stringify(meta)]);
  return null;
}
