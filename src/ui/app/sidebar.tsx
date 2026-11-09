"use client";

import { SidebarViewItem } from "@/database/ui/sidebar-view-item";
import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { INBOX_PANEL_ID } from "@/lib/inbox";
import { formatCombo } from "@/lib/keyboard";
import type { MenuInput } from "@/lib/menu-entries";
import { isWorkspaceHome, isWorkspaceScreen, workspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import type { SidebarNode, SidebarTree } from "@/server/db/queries/sidebar";
import {
  CalendarDays,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock3,
  Database,
  ExternalLink,
  FileText,
  Grid3X3,
  Home,
  Inbox,
  LayoutTemplate,
  Link2,
  LogOut,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Search,
  Settings,
  SquarePen,
  X,
} from "@/ui/icons";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../context-menu";
import { TeamspaceIconDisplay } from "../emoji-picker";
import { ErrorBoundary } from "../error-boundary";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../menu";
import { ContextMenuEntries, EntriesContextMenu, MenuEntries } from "../menu-entries";
import { PageIcon } from "../page-icon";
import { Popover, PopoverAnchor, PopoverContent } from "../popover";
import { DatabaseTemplatesHost, openDatabaseTemplates } from "../templates/database-picker";
import { TemplatesHost, openTemplates } from "../templates/host";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useLatch } from "../use-latch";
import { setFavoriteIds } from "./favorites";
import { HeaderButton } from "./header-button";
import { patchInbox } from "./inbox-store";
import { MoveToHost } from "./move-to-host";
import { announceNavigation, peekNavigation } from "./nav-intent";
import { LinkContextMenu, PageContextMenu, PageMenuBody, useLinkActions } from "./page-actions";
import { useWorkspace } from "./providers";
import {
  DropIndicator,
  type MoveTarget,
  SidebarDndProvider,
  insideClass,
  useSidebarDnd,
  zoneFromEvent,
} from "./sidebar-dnd";
import { TrashPopover } from "./trash-popover";
import { warmPageBody } from "./warm";
import { WorkspaceContextMenu, WorkspaceSwitcher } from "./workspace-switcher";

const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const DEFAULT_WIDTH = 240;
const WIDTH_KEY = "easel-sidebar-width";
const PEEK_CLOSE_DELAY = 220;
const INDENT_BASE = 4;
const INDENT_STEP = 12;
const SECTIONS_KEY = "easel-sidebar-sections";
const EXPANDED_KEY = "easel-sidebar-expanded";
const RECENT_LIMIT = 5;
const PAGE_PATH = /^\/([0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/;

const clampWidth = (value: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));

const publishWidth = (value: number) =>
  document.documentElement.style.setProperty("--sidebar-width", `${value}px`);

const loadInboxPanel = () => import("./inbox-panel");

const InboxPanel = dynamic(() => loadInboxPanel().then((m) => m.InboxPanel), { ssr: false });

type Container = {
  parentType: MoveTarget["parentType"];
  parentId: string | null;
};

type Notify = ReturnType<typeof useToast>["toast"];
type Teamspace = SidebarTree["teamspaces"][number];
type MetaPatch = { title?: string; icon?: unknown };

const addButtonClass =
  "easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100";

const TOGGLE_ALL = "easel:sidebar-toggle-all";
const EXPAND_ALL_DEPTH = 3;
const EXPAND_ALL_WINDOW = 4000;

type ToggleAll = { section: string; open: boolean };

let lastExpandAll: { section: string; at: number } | null = null;

/** Opens or closes every page tree in a sidebar section; opening goes a few levels deep. */
function toggleAll(section: string, open: boolean) {
  lastExpandAll = open ? { section, at: Date.now() } : null;
  window.dispatchEvent(new CustomEvent<ToggleAll>(TOGGLE_ALL, { detail: { section, open } }));
}

const expandingAll = (section: string) =>
  !!lastExpandAll &&
  reaches(lastExpandAll.section, section) &&
  Date.now() - lastExpandAll.at < EXPAND_ALL_WINDOW;

const SectionContext = createContext("");

/** A section id is `teamspaces` or `teamspaces:<id>`; an event for the parent reaches the children. */
const reaches = (target: string, section: string) =>
  target === section || section.startsWith(`${target}:`);

function useToggleAll(section: string, apply: (open: boolean) => void) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ToggleAll>).detail;
      if (reaches(detail.section, section)) applyRef.current(detail.open);
    };
    window.addEventListener(TOGGLE_ALL, handler);
    return () => window.removeEventListener(TOGGLE_ALL, handler);
  }, [section]);
}

type ActiveStore = {
  path: string;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
};

function createActiveStore(path: string): ActiveStore {
  const listeners = new Set<() => void>();
  return {
    path,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
}

const ActivePathContext = createContext<ActiveStore>(createActiveStore(""));

function useIsActive(id: string) {
  const store = useContext(ActivePathContext);
  const read = () => store.path === `/${id}`;
  return useSyncExternalStore(store.subscribe, read, read);
}

const isPlainClick = (e: React.MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

function usePrefetchOnIntent(href: string, kind?: SidebarNode["kind"]) {
  const router = useRouter();
  return useMemo(() => {
    let done = false;
    const prefetch = () => {
      if (done) return;
      done = true;
      router.prefetch(href);
      warmPageBody(kind);
    };
    // Touch has no hover: the finger-down moment is the earliest sign of a tap.
    return { onPointerEnter: prefetch, onFocus: prefetch, onTouchStart: prefetch };
  }, [router, href, kind]);
}

function useNavigateTo() {
  const store = useContext(ActivePathContext);
  return useCallback(
    (e: React.MouseEvent, node: Pick<SidebarNode, "id" | "title" | "icon" | "kind">) => {
      if (!isPlainClick(e)) return;
      announceNavigation({ id: node.id, title: node.title, icon: node.icon, kind: node.kind });
      const path = `/${node.id}`;
      if (store.path === path) return;
      store.path = path;
      store.notify();
    },
    [store],
  );
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = readStorage(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function useDisclosure(key: string, fallback = true) {
  const [open, setOpenState] = useState(fallback);
  const [animate, setAnimate] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;

  useLayoutEffect(() => {
    const stored = readJson<Record<string, boolean>>(SECTIONS_KEY, {})[key];
    if (typeof stored === "boolean") setOpenState(stored);
  }, [key]);

  const setOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const value = typeof next === "function" ? next(openRef.current) : next;
      setAnimate(true);
      setOpenState(value);
      const all = readJson<Record<string, boolean>>(SECTIONS_KEY, {});
      if (all[key] === value) return;
      all[key] = value;
      writeStorage(SECTIONS_KEY, JSON.stringify(all));
    },
    [key],
  );

  return [open, setOpen, animate] as const;
}

const expandedIds = () => new Set(readJson<string[]>(EXPANDED_KEY, []));

function rememberExpanded(id: string, open: boolean) {
  const ids = expandedIds();
  if (open === ids.has(id)) return;
  if (open) ids.add(id);
  else ids.delete(id);
  writeStorage(EXPANDED_KEY, JSON.stringify([...ids].slice(-200)));
}

function findNode(tree: SidebarTree, id: string): SidebarNode | null {
  const lists = [
    tree.recents,
    tree.favorites,
    tree.private,
    tree.shared,
    ...tree.teamspaces.map((ts) => ts.pages),
  ];
  for (const list of lists) {
    const found = list.find((node) => node.id === id);
    if (found) return found;
  }
  return null;
}

function bumpRecent(tree: SidebarTree, id: string): SidebarTree {
  if (tree.recents[0]?.id === id) return tree;
  const intent = peekNavigation();
  const known =
    findNode(tree, id) ??
    (intent?.id === id
      ? {
          id,
          title: intent.title || "Untitled",
          icon: intent.icon,
          kind: intent.kind ?? "page",
          hasChildren: false,
          parentId: null,
          parentType: "page",
          sortIndex: 0,
        }
      : null);
  if (!known) return tree;
  const recents = [known, ...tree.recents.filter((node) => node.id !== id)].slice(0, RECENT_LIMIT);
  return { ...tree, recents };
}

const collapseClass = (open: boolean, animate: boolean) =>
  cn(
    "grid",
    animate &&
      "transition-[grid-template-rows] duration-(--dur-collapse) ease-(--ease-out) [&>*]:transition-opacity [&>*]:duration-(--dur-fade)",
    open ? "grid-rows-[1fr] [&>*]:opacity-100" : "grid-rows-[0fr] [&>*]:opacity-0",
  );

function patchList(list: SidebarNode[], id: string, patch: MetaPatch) {
  if (!list.some((node) => node.id === id)) return list;
  return list.map((node) => (node.id === id ? { ...node, ...patch } : node));
}

function patchTree(tree: SidebarTree, id: string, patch: MetaPatch): SidebarTree {
  const recents = patchList(tree.recents, id, patch);
  const favorites = patchList(tree.favorites, id, patch);
  const priv = patchList(tree.private, id, patch);
  const shared = patchList(tree.shared, id, patch);
  const teamspaces = tree.teamspaces.map((ts) => {
    const pages = patchList(ts.pages, id, patch);
    return pages === ts.pages ? ts : { ...ts, pages };
  });
  const changed =
    recents !== tree.recents ||
    favorites !== tree.favorites ||
    priv !== tree.private ||
    shared !== tree.shared ||
    teamspaces.some((ts, i) => ts !== tree.teamspaces[i]);
  return changed ? { recents, favorites, teamspaces, private: priv, shared } : tree;
}

function onPageMeta(apply: (id: string, patch: MetaPatch) => void) {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ id?: unknown; title?: unknown; icon?: unknown } | null>)
      .detail;
    if (!detail || typeof detail.id !== "string") return;
    const patch: MetaPatch = {};
    if (typeof detail.title === "string") patch.title = detail.title;
    if (detail.icon !== undefined) patch.icon = detail.icon;
    if (!("title" in patch) && !("icon" in patch)) return;
    apply(detail.id, patch);
  };
  window.addEventListener("easel:page-meta", handler);
  window.addEventListener("easel:page-title", handler);
  return () => {
    window.removeEventListener("easel:page-meta", handler);
    window.removeEventListener("easel:page-title", handler);
  };
}

const sameNode = (a: SidebarNode, b: SidebarNode) =>
  a.title === b.title &&
  a.kind === b.kind &&
  a.hasChildren === b.hasChildren &&
  a.parentId === b.parentId &&
  a.parentType === b.parentType &&
  a.sortIndex === b.sortIndex &&
  JSON.stringify(a.icon) === JSON.stringify(b.icon);

function reuseNodes(prev: SidebarNode[], next: SidebarNode[]) {
  const byId = new Map(prev.map((node) => [node.id, node]));
  const merged = next.map((node) => {
    const old = byId.get(node.id);
    return old && sameNode(old, node) ? old : node;
  });
  return merged.length === prev.length && merged.every((node, i) => node === prev[i])
    ? prev
    : merged;
}

function reuseTree(prev: SidebarTree, next: SidebarTree): SidebarTree {
  if (prev === next) return prev;
  const teamspaces = next.teamspaces.map((ts) => {
    const old = prev.teamspaces.find((o) => o.id === ts.id);
    if (!old) return ts;
    const pages = reuseNodes(old.pages, ts.pages);
    return pages === old.pages &&
      old.name === ts.name &&
      old.icon === ts.icon &&
      old.access === ts.access
      ? old
      : { ...ts, pages };
  });
  const merged = {
    recents: reuseNodes(prev.recents, next.recents),
    favorites: reuseNodes(prev.favorites, next.favorites),
    teamspaces:
      teamspaces.length === prev.teamspaces.length &&
      teamspaces.every((ts, i) => ts === prev.teamspaces[i])
        ? prev.teamspaces
        : teamspaces,
    private: reuseNodes(prev.private, next.private),
    shared: reuseNodes(prev.shared, next.shared),
  };
  return merged.recents === prev.recents &&
    merged.favorites === prev.favorites &&
    merged.teamspaces === prev.teamspaces &&
    merged.private === prev.private &&
    merged.shared === prev.shared
    ? prev
    : merged;
}

export const Sidebar = memo(function Sidebar({
  tree,
  onOpenSearch,
  collapsed,
  onCollapsedChange,
  mobile = false,
  mobileOpen = false,
  onMobileClose,
}: {
  tree: SidebarTree;
  onOpenSearch: () => void;
  collapsed: boolean;
  onCollapsedChange: (v: boolean) => void;
  /** Render as an overlay drawer rather than an inline column. */
  mobile?: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}) {
  const { user, workspace, unreadCount, setUnreadCount } = useWorkspace();
  const guest = user.role === "guest";
  const { toast } = useToast();
  const links = useLinkActions();
  const router = useRouter();
  const pathname = usePathname();
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [peeking, setPeeking] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [animate, setAnimate] = useState(false);
  const [data, setData] = useState(tree);
  const [inboxOpen, setInboxOpen] = useState(false);
  const asideRef = useRef<HTMLElement | null>(null);
  const widthRef = useRef(DEFAULT_WIDTH);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inboxButtonRef = useRef<HTMLButtonElement | null>(null);
  const inboxOpenRef = useRef(false);
  const refreshSeq = useRef(0);
  const pathStoreRef = useRef<ActiveStore | null>(null);
  pathStoreRef.current ??= createActiveStore(pathname);
  const pathStore = pathStoreRef.current;

  useLayoutEffect(() => {
    if (pathStore.path === pathname) return;
    pathStore.path = pathname;
    pathStore.notify();
  }, [pathStore, pathname]);

  useEffect(() => setData((prev) => reuseTree(prev, tree)), [tree]);

  useEffect(() => {
    const match = PAGE_PATH.exec(pathname);
    if (match) setData((prev) => bumpRecent(prev, match[1]!));
  }, [pathname]);

  const inboxMounted = useLatch(inboxOpen);
  inboxOpenRef.current = inboxOpen;

  const toggleInbox = useCallback(() => setInboxOpen((open) => !open), []);

  const closeInbox = useCallback((options?: { restoreFocus?: boolean }) => {
    setInboxOpen(false);
    if (options?.restoreFocus !== false) inboxButtonRef.current?.focus({ preventScroll: true });
  }, []);

  const warmInbox = useCallback(() => {
    void loadInboxPanel().then((m) => m.warmInbox(workspace.id));
  }, [workspace.id]);

  useEffect(() => setInboxOpen(false), [pathname, collapsed, mobile]);

  useEffect(() => setFavoriteIds(data.favorites.map((node) => node.id)), [data.favorites]);

  useLayoutEffect(() => {
    const stored = Number(readStorage(WIDTH_KEY));
    if (stored >= MIN_WIDTH && stored <= MAX_WIDTH) {
      setWidth(stored);
      widthRef.current = stored;
    }
  }, []);

  // Collapse and peek only animate once the stored state has painted.
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => publishWidth(width), [width]);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const next = await apiGet<SidebarTree>("/api/sidebar");
      if (seq === refreshSeq.current) setData((prev) => reuseTree(prev, next));
    } catch {}
  }, []);

  useEffect(() => {
    const handler = () => void refresh();
    window.addEventListener("easel:sidebar-refresh", handler);
    return () => window.removeEventListener("easel:sidebar-refresh", handler);
  }, [refresh]);

  useEffect(() => onPageMeta((id, patch) => setData((prev) => patchTree(prev, id, patch))), []);

  const paintWidth = (next: number) => {
    const clamped = clampWidth(next);
    widthRef.current = clamped;
    if (asideRef.current) asideRef.current.style.width = `${clamped}px`;
    publishWidth(clamped);
    return clamped;
  };

  const commitWidth = (next: number) => {
    const clamped = paintWidth(next);
    setWidth(clamped);
    writeStorage(WIDTH_KEY, String(clamped));
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setResizing(true);

    const move = (ev: PointerEvent) => {
      handle.setAttribute("aria-valuenow", String(paintWidth(ev.clientX)));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizing(false);
      commitWidth(widthRef.current);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const resetWidth = () => commitWidth(DEFAULT_WIDTH);

  const showCreated = useCallback(
    (id: string, kind: SidebarNode["kind"], container: Container) => {
      const node: SidebarNode = {
        id,
        title: "Untitled",
        icon: null,
        kind,
        hasChildren: false,
        parentId: container.parentId,
        parentType: container.parentType,
        sortIndex: Number.MAX_SAFE_INTEGER,
      };
      setData((prev) => {
        if (container.parentType === "workspace_private")
          return { ...prev, private: [...prev.private, node] };
        if (container.parentType === "teamspace")
          return {
            ...prev,
            teamspaces: prev.teamspaces.map((ts) =>
              ts.id === container.parentId ? { ...ts, pages: [...ts.pages, node] } : ts,
            ),
          };
        return prev;
      });
      announceNavigation({ id, title: kind === "database" ? "Untitled" : "", icon: null, kind });
      pathStore.path = `/${id}`;
      pathStore.notify();
      router.push(`/${id}`);
      void refresh();
    },
    [pathStore, router, refresh],
  );

  const createPage = useCallback(
    async (container: Container) => {
      try {
        const page = await apiPost<{ id: string }>("/api/pages", container);
        showCreated(page.id, "page", container);
      } catch (e) {
        toast((e as Error).message || "Could not create the page", { tone: "error" });
      }
    },
    [showCreated, toast],
  );

  const createDatabase = useCallback(
    async (container: Container) => {
      if (container.parentType !== "database") {
        openDatabaseTemplates({
          parentType: container.parentType,
          parentId: container.parentId,
        });
        return;
      }
      try {
        const created = await apiPost<{ databaseId: string }>("/api/databases", {
          ...container,
          title: "Untitled",
          layout: "table",
        });
        showCreated(created.databaseId, "database", container);
      } catch (e) {
        toast((e as Error).message || "Could not create the database", { tone: "error" });
      }
    },
    [showCreated, toast],
  );

  const openPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    setPeeking(true);
  };
  const closePeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    if (inboxOpenRef.current) return;
    peekTimer.current = setTimeout(() => setPeeking(false), PEEK_CLOSE_DELAY);
  };

  useEffect(() => {
    if (inboxOpen || !collapsed || mobile) return;
    if (!asideRef.current?.matches(":hover")) closePeek();
  }, [inboxOpen]);

  const visible = mobile ? mobileOpen : !collapsed || peeking;

  const markAllRead = async () => {
    try {
      await apiPost("/api/notifications/read", {});
    } catch {
      toast("Couldn't mark notifications as read", { tone: "error" });
      return;
    }
    patchInbox(workspace.id);
    setUnreadCount(0);
  };

  const inboxPath = workspacePath(workspace.slug, "inbox");
  const inboxEntries: MenuInput[] = [
    {
      type: "item",
      label: inboxOpen ? "Close inbox" : "Open inbox",
      icon: <Inbox size={15} />,
      onSelect: mobile ? () => router.push(inboxPath) : toggleInbox,
    },
    {
      type: "item",
      label: "Open in new tab",
      icon: <ExternalLink size={15} />,
      onSelect: () => window.open(inboxPath, "_blank", "noopener,noreferrer"),
    },
    { type: "separator" },
    {
      type: "item",
      label: "Mark all as read",
      icon: <CheckCheck size={15} />,
      disabled: unreadCount === 0,
      onSelect: () => void markAllRead(),
    },
  ];

  const privateHome: Container = { parentType: "workspace_private", parentId: null };
  const newEntries: MenuInput[] = [
    {
      type: "item",
      label: "New page",
      icon: <FileText size={15} />,
      shortcut: "mod+shift+n",
      onSelect: () => createPage(privateHome),
    },
    {
      type: "item",
      label: "New database",
      icon: <Database size={15} />,
      onSelect: () => createDatabase(privateHome),
    },
    {
      type: "item",
      label: "New from template",
      icon: <LayoutTemplate size={15} />,
      onSelect: () => openTemplates({ parentType: "workspace_private", parentId: null }),
    },
  ];

  const settingsPath = workspacePath(workspace.slug, "settings");
  const settingsEntries: MenuInput[] = [
    {
      type: "item",
      label: "Open settings",
      icon: <Settings size={15} />,
      shortcut: "mod+,",
      onSelect: () => window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" })),
    },
    {
      type: "item",
      label: "Open in new tab",
      icon: <ExternalLink size={15} />,
      onSelect: () => window.open(settingsPath, "_blank", "noopener,noreferrer"),
    },
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(settingsPath),
    },
  ];

  return (
    <SidebarDndProvider onMoved={refresh}>
      <ActivePathContext.Provider value={pathStore}>
        {collapsed && !mobile ? (
          <div
            className="fixed left-0 top-0 z-30 h-full w-3"
            onMouseEnter={openPeek}
            onMouseLeave={closePeek}
            aria-hidden
          />
        ) : null}
        <aside
          ref={asideRef}
          onMouseEnter={collapsed && !mobile ? openPeek : undefined}
          onMouseLeave={collapsed && !mobile ? closePeek : undefined}
          className={cn(
            "relative z-30 flex h-full shrink-0 flex-col bg-[var(--bg-sidebar)] text-[14px]",
            mobile &&
              "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
            !mobile && animate && !resizing && "easel-sidebar-motion",
            mobile && "easel-touch-scroll fixed inset-y-0 left-0 z-50",
            mobile && !mobileOpen && "-translate-x-full",
          )}
          style={
            mobile
              ? {
                  width: "min(86vw, 320px)",
                  height: "100%",
                  paddingTop: "var(--safe-top)",
                  paddingBottom: "var(--safe-bottom)",
                  boxShadow: mobileOpen ? "var(--shadow-popover)" : undefined,
                  visibility: mobileOpen ? "visible" : "hidden",
                  transitionProperty: "transform, visibility",
                }
              : {
                  width,
                  // Collapsed, the sidebar leaves the layout (negative margin) and floats back
                  // over the page when peeking.
                  marginLeft: collapsed ? "calc(var(--sidebar-width) * -1)" : 0,
                  transform: collapsed && peeking ? "translateX(calc(100% + 8px))" : undefined,
                  opacity: collapsed && !peeking ? 0 : 1,
                  visibility: collapsed && !peeking ? "hidden" : "visible",
                  boxShadow: collapsed && peeking ? "var(--shadow-popover)" : undefined,
                  height: collapsed ? "calc(100% - 16px)" : "100%",
                  marginTop: collapsed ? 8 : 0,
                  borderRadius: collapsed ? 12 : 0,
                }
          }
          aria-hidden={!visible}
          {...(mobile ? { role: "dialog", "aria-modal": true, "aria-label": "Navigation" } : {})}
        >
          <div className="flex h-[var(--topbar-height)] shrink-0 items-center gap-0.5 px-2">
            {mobile ? (
              <HeaderButton label="Close navigation" onClick={onMobileClose} size="touch">
                <X size={18} />
              </HeaderButton>
            ) : (
              <HeaderButton
                label="Close sidebar"
                shortcut="mod+\"
                onClick={() => onCollapsedChange(true)}
              >
                <PanelLeft size={18} />
              </HeaderButton>
            )}
            <div className="flex-1" />
            <EntriesContextMenu entries={inboxEntries}>
              <span className="contents">
                {mobile ? (
                  <HeaderButton
                    label="Inbox"
                    href={workspacePath(workspace.slug, "inbox")}
                    active={isWorkspaceScreen(pathname, workspace.slug, "inbox")}
                    badge={unreadCount}
                  >
                    <Inbox size={18} />
                  </HeaderButton>
                ) : (
                  <HeaderButton
                    label="Inbox"
                    onClick={toggleInbox}
                    active={inboxOpen || isWorkspaceScreen(pathname, workspace.slug, "inbox")}
                    badge={unreadCount}
                    expanded={inboxOpen}
                    controls={INBOX_PANEL_ID}
                    buttonRef={inboxButtonRef}
                    onIntent={warmInbox}
                  >
                    <Inbox size={18} />
                  </HeaderButton>
                )}
              </span>
            </EntriesContextMenu>
            <EntriesContextMenu entries={newEntries}>
              <span className="contents">
                <HeaderButton
                  label="New page"
                  shortcut="mod+shift+n"
                  onClick={() => createPage(privateHome)}
                >
                  <SquarePen size={17} />
                </HeaderButton>
              </span>
            </EntriesContextMenu>
          </div>

          <div className="shrink-0 px-2 pb-2">
            <SearchBox onClick={onOpenSearch} />
          </div>

          <nav aria-label="Workspace" className="flex shrink-0 items-center gap-1 px-2 pb-3">
            <NavTab
              label="Home"
              icon={<Home size={17} />}
              href={workspacePath(workspace.slug)}
              active={
                isWorkspaceHome(pathname, workspace.slug) ||
                (!isWorkspaceScreen(pathname, workspace.slug, "calendar") &&
                  !isWorkspaceScreen(pathname, workspace.slug, "updates"))
              }
              current={isWorkspaceHome(pathname, workspace.slug)}
              alwaysLabel
            />
            <NavTab
              label="Calendar"
              icon={<CalendarDays size={17} />}
              href={workspacePath(workspace.slug, "calendar")}
              active={isWorkspaceScreen(pathname, workspace.slug, "calendar")}
            />
            <NavTab
              label="Updates"
              icon={<Clock3 size={17} />}
              href={workspacePath(workspace.slug, "updates")}
              active={isWorkspaceScreen(pathname, workspace.slug, "updates")}
            />
          </nav>

          <div className="easel-scroll easel-scroll-hover flex-1 overflow-y-auto px-2 pb-3">
            {data.recents.length ? (
              <Section id="recents" title="Recents">
                {data.recents.map((node) => (
                  <RecentRow key={node.id} node={node} />
                ))}
              </Section>
            ) : null}

            {data.favorites.length ? (
              <Section id="favorites" title="Favorites">
                <TreeList nodes={data.favorites} depth={0} onRefresh={refresh} toast={toast} />
              </Section>
            ) : null}

            {guest || !data.teamspaces.length ? null : (
              <Section id="teamspaces" title="Teamspaces">
                {data.teamspaces.map((ts) => (
                  <TeamspaceRow
                    key={ts.id}
                    ts={ts}
                    onCreatePage={createPage}
                    onCreateDatabase={createDatabase}
                    onRefresh={refresh}
                    toast={toast}
                  />
                ))}
              </Section>
            )}

            <Section
              id="private"
              title="Private"
              container={{ parentType: "workspace_private", parentId: null }}
              onCreatePage={() => createPage({ parentType: "workspace_private", parentId: null })}
              onCreateDatabase={() =>
                createDatabase({ parentType: "workspace_private", parentId: null })
              }
            >
              {data.private.length ? (
                <TreeList
                  nodes={data.private}
                  depth={0}
                  parentType="workspace_private"
                  parentId={null}
                  onRefresh={refresh}
                  toast={toast}
                />
              ) : (
                <SidebarRow
                  icon={<Plus size={16} />}
                  label="Add a page"
                  muted
                  onClick={() => createPage({ parentType: "workspace_private", parentId: null })}
                />
              )}
            </Section>

            {data.shared.length ? (
              <Section id="shared" title="Shared">
                <TreeList nodes={data.shared} depth={0} onRefresh={refresh} toast={toast} />
              </Section>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 border-t border-[var(--border)] px-2 py-1.5">
            <WorkspaceContextMenu>
              <div className="flex min-w-0 flex-1">
                <WorkspaceSwitcher placement="top" />
              </div>
            </WorkspaceContextMenu>
            {guest ? null : (
              <LinkContextMenu href={workspacePath(workspace.slug, "templates")}>
                <span className="contents">
                  <HeaderButton
                    label="Templates"
                    href={workspacePath(workspace.slug, "templates")}
                    active={isWorkspaceScreen(pathname, workspace.slug, "templates")}
                    tooltipSide="top"
                  >
                    <LayoutTemplate size={17} />
                  </HeaderButton>
                </span>
              </LinkContextMenu>
            )}
            <LinkContextMenu href={workspacePath(workspace.slug, "trash")}>
              <span className="contents">
                <TrashPopover mobile={mobile} variant="icon" />
              </span>
            </LinkContextMenu>
            <EntriesContextMenu entries={settingsEntries}>
              <span className="contents">
                <HeaderButton
                  label="Settings"
                  shortcut="mod+,"
                  tooltipSide="top"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" }))
                  }
                >
                  <Settings size={17} />
                </HeaderButton>
              </span>
            </EntriesContextMenu>
          </div>

          {mobile ? null : (
            <div
              onPointerDown={startResize}
              onDoubleClick={resetWidth}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") commitWidth(widthRef.current - 16);
                if (e.key === "ArrowRight") commitWidth(widthRef.current + 16);
              }}
              className="group absolute right-0 top-0 h-full w-2 translate-x-1 cursor-col-resize"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              aria-valuenow={width}
              aria-valuemin={MIN_WIDTH}
              aria-valuemax={MAX_WIDTH}
              tabIndex={0}
            >
              <span className="absolute inset-y-0 left-1 w-px bg-[var(--accent)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
            </div>
          )}
          <TemplatesHost />
          <DatabaseTemplatesHost />
          <MoveToHost />
        </aside>
        {mobile || !inboxMounted ? null : (
          <ErrorBoundary
            label="Inbox"
            resetKey={inboxOpen}
            fallback={() => <InboxCrash onClose={closeInbox} />}
          >
            <InboxPanel open={inboxOpen} onClose={closeInbox} triggerRef={inboxButtonRef} />
          </ErrorBoundary>
        )}
      </ActivePathContext.Provider>
    </SidebarDndProvider>
  );
});

function InboxCrash({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  useEffect(() => {
    toast("Inbox could not be opened. Please try again.", { tone: "error" });
    onClose();
  }, []);
  return null;
}

function AddMenu({
  onCreatePage,
  onCreateDatabase,
  onCreateFromTemplate,
  label,
  className,
  children,
}: {
  onCreatePage: () => void;
  onCreateDatabase: () => void;
  onCreateFromTemplate?: () => void;
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          data-no-drag
          draggable={false}
          className={className}
          aria-label={label}
        >
          {children}
        </button>
      </MenuTrigger>
      <MenuContent align="start" className="w-[220px]">
        <MenuItem icon={<FileText size={15} />} description="An empty page" onSelect={onCreatePage}>
          Page
        </MenuItem>
        <MenuItem
          icon={<Database size={15} />}
          description="From a template or empty"
          onSelect={onCreateDatabase}
        >
          Database
        </MenuItem>
        {onCreateFromTemplate ? (
          <MenuItem
            icon={<LayoutTemplate size={15} />}
            description="Start from a ready-made page"
            onSelect={onCreateFromTemplate}
          >
            From template
          </MenuItem>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

function SearchBox({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[10px] px-2 text-left text-[14px] text-[var(--text-tertiary)] shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-secondary)]"
    >
      <Search size={15} className="shrink-0" />
      <span className="flex-1 truncate">Search</span>
      <kbd
        suppressHydrationWarning
        className="shrink-0 rounded-[4px] px-1 font-sans text-[11px] font-medium leading-[16px] text-[var(--text-tertiary)] shadow-[inset_0_0_0_1px_var(--border-strong)] [@media(pointer:coarse)]:hidden"
      >
        {formatCombo("mod+k")}
      </kbd>
    </button>
  );
}

function NavTab({
  label,
  icon,
  href,
  active,
  current,
  alwaysLabel,
}: {
  label: string;
  icon: React.ReactNode;
  href: string;
  active: boolean;
  current?: boolean;
  alwaysLabel?: boolean;
}) {
  const showLabel = alwaysLabel || active;
  const prefetch = usePrefetchOnIntent(href);
  const link = (
    <Link
      href={href}
      prefetch={false}
      {...prefetch}
      aria-label={label}
      aria-current={(current ?? active) ? "page" : undefined}
      className={cn(
        "easel-hover flex h-[30px] shrink-0 items-center gap-1.5 rounded-[10px] text-[14px]",
        showLabel ? "pl-2 pr-2.5" : "w-[30px] justify-center",
        active
          ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
          : "text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-secondary)]",
      )}
    >
      {icon}
      {showLabel ? <span>{label}</span> : null}
    </Link>
  );
  return (
    <LinkContextMenu href={href}>
      <span className="contents">{showLabel ? link : <Tooltip label={label}>{link}</Tooltip>}</span>
    </LinkContextMenu>
  );
}

const RecentRow = memo(function RecentRow({ node }: { node: SidebarNode }) {
  const active = useIsActive(node.id);
  const navigate = useNavigateTo();
  const prefetch = usePrefetchOnIntent(`/${node.id}`, node.kind);
  return (
    <PageContextMenu
      page={{
        id: node.id,
        title: node.title,
        icon: node.icon,
        kind: node.kind,
        parentId: node.parentId,
      }}
      open={false}
    >
      <Link
        href={`/${node.id}`}
        prefetch={false}
        {...prefetch}
        onClick={(e) => navigate(e, node)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "easel-hover flex h-[30px] min-w-0 items-center gap-1.5 rounded-[8px] px-1",
          active
            ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
            : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
        )}
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
          <PageIcon icon={node.icon} size={15} kind={node.kind} />
        </span>
        <span className="truncate text-[14px]">{node.title || "Untitled"}</span>
      </Link>
    </PageContextMenu>
  );
});

function SidebarRow({
  icon,
  label,
  onClick,
  muted,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  muted?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        "easel-hover flex h-[30px] w-full cursor-pointer select-none items-center gap-2 rounded-[8px] px-1 text-[14px] hover:bg-[var(--sidebar-hover)]",
        muted ? "text-[var(--text-tertiary)]" : "text-[var(--sidebar-text)]",
      )}
      onClick={onClick}
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex-1 truncate text-left">{label}</span>
    </button>
  );
}

function Section({
  id,
  title,
  children,
  container,
  onCreatePage,
  onCreateDatabase,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
  container?: Container;
  onCreatePage?: () => void;
  onCreateDatabase?: () => void;
}) {
  const [open, setOpen, animate] = useDisclosure(`section:${id}`);
  const { draggingId, overId, zone, hover, leave, drop } = useSidebarDnd();
  const headerId = `section:${title}`;
  const active = overId === headerId;
  const fromTemplate =
    container && container.parentType !== "database"
      ? () =>
          openTemplates({
            parentType: container.parentType as "teamspace" | "workspace_private",
            parentId: container.parentId,
          })
      : undefined;
  const entries: MenuInput[] = [
    onCreatePage && {
      type: "item",
      label: "New page",
      icon: <FileText size={15} />,
      shortcut: container?.parentType === "workspace_private" ? "mod+shift+n" : undefined,
      onSelect: onCreatePage,
    },
    onCreateDatabase && {
      type: "item",
      label: "New database",
      icon: <Database size={15} />,
      onSelect: onCreateDatabase,
    },
    fromTemplate && {
      type: "item",
      label: "New from template",
      icon: <LayoutTemplate size={15} />,
      onSelect: fromTemplate,
    },
    { type: "separator" },
    {
      type: "item",
      label: open ? `Collapse ${title}` : `Expand ${title}`,
      icon: open ? <ChevronDown size={15} /> : <ChevronRight size={15} />,
      onSelect: () => setOpen((v) => !v),
    },
    id !== "recents" && { type: "separator" },
    id !== "recents" && {
      type: "item",
      label: "Expand all pages",
      icon: <ChevronsUpDown size={15} />,
      onSelect: () => {
        setOpen(true);
        toggleAll(id, true);
      },
    },
    id !== "recents" && {
      type: "item",
      label: "Collapse all pages",
      icon: <ChevronsDownUp size={15} />,
      onSelect: () => toggleAll(id, false),
    },
  ];

  return (
    <SectionContext.Provider value={id}>
      <div className="mb-4 last:mb-0">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className={cn(
                "group easel-hover flex h-[26px] items-center gap-1 rounded-[8px] pl-2 pr-1 hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
                insideClass(active, zone),
              )}
              onDragOver={
                container && draggingId
                  ? (e) => {
                      e.preventDefault();
                      hover(headerId, "inside");
                    }
                  : undefined
              }
              onDragLeave={() => leave(headerId)}
              onDrop={
                container
                  ? (e) => {
                      e.preventDefault();
                      setOpen(true);
                      void drop({ ...container, index: 0 });
                    }
                  : undefined
              }
            >
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 items-center gap-1 text-left"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
              >
                <span className="truncate text-[12px] font-medium text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)]">
                  {title}
                </span>
                <ChevronDown
                  size={12}
                  aria-hidden
                  className={cn(
                    "shrink-0 text-[var(--text-tertiary)] opacity-0 transition-[transform,opacity] duration-150 group-focus-within:opacity-100 group-hover:opacity-100",
                    !open && "-rotate-90",
                  )}
                />
              </button>
              {onCreatePage && onCreateDatabase ? (
                <AddMenu
                  label={`Add to ${title}`}
                  onCreatePage={onCreatePage}
                  onCreateDatabase={onCreateDatabase}
                  onCreateFromTemplate={fromTemplate}
                  className={addButtonClass}
                >
                  <Plus size={13} />
                </AddMenu>
              ) : null}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuEntries entries={entries} />
          </ContextMenuContent>
        </ContextMenu>
        <div className={collapseClass(open, animate)} inert={!open}>
          <div className="overflow-hidden">
            <div className="mt-0.5 flex flex-col gap-px">{children}</div>
          </div>
        </div>
      </div>
    </SectionContext.Provider>
  );
}

const TeamspaceRow = memo(function TeamspaceRow({
  ts,
  onCreatePage,
  onCreateDatabase,
  onRefresh,
  toast,
}: {
  ts: Teamspace;
  onCreatePage: (container: Container) => void;
  onCreateDatabase: (container: Container) => void;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const [open, setOpen, animate] = useDisclosure(`teamspace:${ts.id}`);
  const { draggingId, overId, zone, hover, leave, drop } = useSidebarDnd();
  const headerId = `teamspace:${ts.id}`;
  const isOver = overId === headerId;
  const container: Container = { parentType: "teamspace", parentId: ts.id };
  const section = `teamspaces:${ts.id}`;
  useToggleAll(section, setOpen);

  const menu = (variant: "context" | "dropdown") => (
    <TeamspaceMenuBody
      variant={variant}
      ts={ts}
      onCreatePage={() => onCreatePage(container)}
      onCreateDatabase={() => onCreateDatabase(container)}
      open={open}
      onToggle={() => setOpen((v) => !v)}
      onExpandAll={() => {
        setOpen(true);
        toggleAll(section, true);
      }}
      onCollapseAll={() => toggleAll(section, false)}
      onRefresh={onRefresh}
      toast={toast}
    />
  );

  return (
    <SectionContext.Provider value={section}>
      <div role="treeitem" aria-expanded={open}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className={cn(
                "group easel-hover relative flex h-[30px] items-center rounded-[8px] pr-1 hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
                insideClass(isOver, zone),
              )}
              style={{ paddingLeft: INDENT_BASE }}
              onDragOver={
                draggingId
                  ? (e) => {
                      e.preventDefault();
                      hover(headerId, "inside");
                    }
                  : undefined
              }
              onDragLeave={() => leave(headerId)}
              onDrop={(e) => {
                e.preventDefault();
                setOpen(true);
                void drop({ ...container, index: 0 });
              }}
            >
              <button
                type="button"
                className="group/toggle flex h-full min-w-0 flex-1 items-center gap-1.5 text-left"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
                  <span className="flex items-center justify-center group-hover:hidden group-focus-visible/toggle:hidden">
                    {ts.icon ? (
                      <TeamspaceIconDisplay icon={ts.icon} size={16} />
                    ) : (
                      <Grid3X3 size={15} />
                    )}
                  </span>
                  <span className="hidden items-center justify-center group-hover:flex group-focus-visible/toggle:flex">
                    <span className="easel-chevron flex" data-open={open}>
                      <ChevronRight size={13} />
                    </span>
                  </span>
                </span>
                <span className="ml-0.5 truncate text-[14px] font-medium text-[var(--sidebar-text)]">
                  {ts.name}
                </span>
              </button>
              <Menu>
                <MenuTrigger asChild>
                  <button
                    type="button"
                    className={addButtonClass}
                    aria-label={`${ts.name} options`}
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </MenuTrigger>
                <MenuContent>{menu("dropdown")}</MenuContent>
              </Menu>
              <AddMenu
                label={`Add to ${ts.name}`}
                onCreatePage={() => onCreatePage(container)}
                onCreateDatabase={() => onCreateDatabase(container)}
                onCreateFromTemplate={() =>
                  openTemplates({ parentType: "teamspace", parentId: ts.id })
                }
                className={addButtonClass}
              >
                <Plus size={13} />
              </AddMenu>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>{menu("context")}</ContextMenuContent>
        </ContextMenu>
        <div className={collapseClass(open, animate)} inert={!open}>
          <div className="overflow-hidden">
            <div className="mt-px flex flex-col gap-px">
              {ts.pages.length ? (
                <TreeList
                  nodes={ts.pages}
                  depth={1}
                  parentType="teamspace"
                  parentId={ts.id}
                  onRefresh={onRefresh}
                  toast={toast}
                />
              ) : (
                <div
                  style={{ paddingLeft: INDENT_BASE + INDENT_STEP + 26 }}
                  className="py-1 text-[12px] text-[var(--text-tertiary)]"
                >
                  No pages inside
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </SectionContext.Provider>
  );
});

function TeamspaceMenuBody({
  variant,
  ts,
  onCreatePage,
  onCreateDatabase,
  open,
  onToggle,
  onExpandAll,
  onCollapseAll,
  onRefresh,
  toast,
}: {
  variant: "context" | "dropdown";
  ts: Teamspace;
  onCreatePage: () => void;
  onCreateDatabase: () => void;
  open: boolean;
  onToggle: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const { user, workspace } = useWorkspace();
  const links = useLinkActions();
  const [member, setMember] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    apiGet<{ teamspaces: { id: string; members: { user_id: string }[] }[] }>("/api/teamspaces")
      .then((r) => {
        if (!live) return;
        const mine = r.teamspaces.find((t) => t.id === ts.id);
        setMember(!!mine?.members.some((m) => m.user_id === user.id));
      })
      .catch(() => live && setMember(false));
    return () => {
      live = false;
    };
  }, [ts.id, user.id]);

  const settingsPath = workspacePath(workspace.slug, `settings/teamspaces/${ts.id}`);
  const leave = async () => {
    try {
      await apiDelete(`/api/teamspaces/${ts.id}/members/${user.id}`);
    } catch (e) {
      toast((e as Error).message || "Couldn't leave the teamspace", { tone: "error" });
      return;
    }
    toast(`You left ${ts.name}`);
    await onRefresh();
  };

  const entries: MenuInput[] = [
    { type: "item", label: "New page", icon: <FileText size={15} />, onSelect: onCreatePage },
    {
      type: "item",
      label: "New database",
      icon: <Database size={15} />,
      onSelect: onCreateDatabase,
    },
    {
      type: "item",
      label: "New from template",
      icon: <LayoutTemplate size={15} />,
      onSelect: () => openTemplates({ parentType: "teamspace", parentId: ts.id }),
    },
    { type: "separator" },
    {
      type: "item",
      label: "Teamspace settings",
      icon: <Settings size={15} />,
      onSelect: () =>
        window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "teamspaces" })),
    },
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(settingsPath),
    },
    { type: "separator" },
    {
      type: "item",
      label: open ? "Collapse teamspace" : "Expand teamspace",
      icon: open ? <ChevronDown size={15} /> : <ChevronRight size={15} />,
      onSelect: onToggle,
    },
    {
      type: "item",
      label: "Expand all pages",
      icon: <ChevronsUpDown size={15} />,
      onSelect: onExpandAll,
    },
    {
      type: "item",
      label: "Collapse all pages",
      icon: <ChevronsDownUp size={15} />,
      onSelect: onCollapseAll,
    },
    member !== false && { type: "separator" },
    member !== false && {
      type: "item",
      label: "Leave teamspace",
      icon: <LogOut size={15} />,
      danger: true,
      disabled: member === null,
      onSelect: () => void leave(),
    },
  ];

  return variant === "dropdown" ? (
    <MenuEntries entries={entries} />
  ) : (
    <ContextMenuEntries entries={entries} />
  );
}

const TreeList = memo(function TreeList({
  nodes,
  depth,
  parentType,
  parentId = null,
  onRefresh,
  toast,
}: {
  nodes: SidebarNode[];
  depth: number;
  parentType?: Container["parentType"];
  parentId?: string | null;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const views = nodes.filter((n) => n.view);
  const pages = views.length ? nodes.filter((n) => !n.view) : nodes;
  const nodesRef = useRef(pages);
  nodesRef.current = pages;
  const indexOf = useCallback((id: string) => nodesRef.current.findIndex((n) => n.id === id), []);

  return (
    <>
      {views.map((node) => (
        <SidebarViewItem key={node.id} node={node} indent={INDENT_BASE + depth * INDENT_STEP} />
      ))}
      {pages.map((node) => (
        <TreeItem
          key={node.id}
          node={node}
          depth={depth}
          parentType={parentType ?? (node.parentType as Container["parentType"])}
          parentId={parentType ? parentId : node.parentId}
          indexOf={indexOf}
          onRefresh={onRefresh}
          toast={toast}
        />
      ))}
    </>
  );
});

const TreeItem = memo(function TreeItem({
  node,
  depth,
  parentType,
  parentId,
  indexOf,
  onRefresh,
  toast,
}: {
  node: SidebarNode;
  depth: number;
  parentType: Container["parentType"];
  parentId: string | null;
  indexOf: (id: string) => number;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const router = useRouter();
  const [open, setOpenState] = useState(false);
  const [animate, setAnimate] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const renameRequested = useRef(false);
  const startRename = () => {
    renameRequested.current = true;
    setRenaming(true);
  };
  const keepFocusForRename = (event: Event) => {
    if (renameRequested.current) event.preventDefault();
  };
  const [children, setChildren] = useState<SidebarNode[] | null>(null);
  const [loading, setLoading] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { draggingId, overId, zone, begin, end, hover, leave, drop } = useSidebarDnd();
  const active = useIsActive(node.id);
  const section = useContext(SectionContext);
  const navigate = useNavigateTo();
  const prefetch = usePrefetchOnIntent(`/${node.id}`, node.kind);
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setAnimate(true);
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      rememberExpanded(node.id, value);
      return value;
    });
  };
  const isOver = overId === node.id && draggingId !== node.id;
  const expandable = node.hasChildren || !!children?.length;
  const indent = INDENT_BASE + depth * INDENT_STEP;
  const childParentType = node.kind === "database" ? "database" : "page";
  const childrenLoaded = children !== null;

  useEffect(() => {
    if (!childrenLoaded) return;
    return onPageMeta((id, patch) =>
      setChildren((prev) => (prev ? patchList(prev, id, patch) : prev)),
    );
  }, [childrenLoaded]);

  const loadChildren = async () => {
    setLoading(true);
    try {
      const kids = await apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`);
      setChildren(kids);
      return kids;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const reload = (e: Event) => {
      const detail = (e as CustomEvent<{ parentId?: string; expand?: boolean }>).detail;
      if (detail?.parentId !== node.id) return;
      apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
        .then((kids) => {
          setChildren(kids);
          if (detail.expand) setOpen(true);
        })
        .catch(() => {});
    };
    window.addEventListener("easel:sidebar-children", reload);
    return () => window.removeEventListener("easel:sidebar-children", reload);
  }, [node.id]);

  const restoreExpanded = useRef(node.hasChildren && expandedIds().has(node.id));
  useEffect(() => {
    if (!restoreExpanded.current) return;
    restoreExpanded.current = false;
    let cancelled = false;
    apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
      .then((kids) => {
        if (cancelled) return;
        setChildren(kids);
        setOpenState(true);
      })
      .catch(() => rememberExpanded(node.id, false));
    return () => {
      cancelled = true;
    };
  }, [node.id]);

  const toggle = async () => {
    if (!open && !children) {
      try {
        await loadChildren();
      } catch {
        toast("Couldn't load the pages inside", { tone: "error" });
        return;
      }
    }
    setOpen((v) => !v);
  };

  const expand = async () => {
    if (!children) {
      try {
        await loadChildren();
      } catch {
        return;
      }
    }
    setOpen(true);
  };

  useToggleAll(section, (next) => {
    if (next) {
      if (expandable && !open && depth < EXPAND_ALL_DEPTH) void expand();
    } else if (open) setOpen(false);
  });

  useEffect(() => {
    if (node.hasChildren && depth < EXPAND_ALL_DEPTH && expandingAll(section)) void expand();
  }, []);

  useEffect(() => {
    const onRefreshEvent = (event: Event) => {
      const parent = (event as CustomEvent<{ parentId?: string | null } | null>).detail?.parentId;
      if (parent !== node.id || !childrenLoaded) return;
      apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
        .then(setChildren)
        .catch(() => {});
    };
    const onTrashed = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string } | null>).detail?.id;
      if (id)
        setChildren((prev) =>
          prev?.some((n) => n.id === id) ? prev.filter((n) => n.id !== id) : prev,
        );
    };
    window.addEventListener("easel:sidebar-refresh", onRefreshEvent);
    window.addEventListener("easel:page-trashed", onTrashed);
    return () => {
      window.removeEventListener("easel:sidebar-refresh", onRefreshEvent);
      window.removeEventListener("easel:page-trashed", onTrashed);
    };
  }, [node.id, childrenLoaded]);

  const addChild = async (kind: "page" | "database") => {
    const body = { parentType: childParentType, parentId: node.id };
    try {
      const created =
        kind === "page"
          ? await apiPost<{ id: string }>("/api/pages", body)
          : await apiPost<{ databaseId: string }>("/api/databases", {
              ...body,
              title: "Untitled",
              layout: "table",
            });
      const id = "id" in created ? created.id : created.databaseId;
      setChildren((prev) => [
        ...(prev ?? []),
        {
          id,
          title: "Untitled",
          icon: null,
          kind,
          hasChildren: false,
          parentId: node.id,
          parentType: childParentType,
          sortIndex: Number.MAX_SAFE_INTEGER,
        },
      ]);
      setOpen(true);
      announceNavigation({ id, title: kind === "database" ? "Untitled" : "", icon: null, kind });
      router.push(`/${id}`);
      await loadChildren();
      await onRefresh();
    } catch (e) {
      toast((e as Error).message || `Could not create the ${kind}`, { tone: "error" });
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draggingId || draggingId === node.id) return end();
    const inside = zone === "inside";
    const target: MoveTarget = inside
      ? { parentType: childParentType, parentId: node.id, index: 0 }
      : { parentType, parentId, index: indexOf(node.id) + (zone === "after" ? 1 : 0) };
    if (inside) {
      setOpen(true);
      if (!children) setLoading(true);
    }
    const moved = await drop(target);
    if (!inside) return;
    if (!moved) {
      setLoading(false);
      return;
    }
    try {
      await loadChildren();
    } catch {
      toast("Couldn't refresh the pages inside", { tone: "error" });
    }
  };

  const pageRef = {
    id: node.id,
    title: node.title,
    icon: node.icon,
    kind: node.kind,
    parentId: node.parentId,
  };
  const menu = (variant: "context" | "dropdown") => (
    <PageMenuBody
      page={pageRef}
      variant={variant}
      open={false}
      onRename={startRename}
      inside={
        variant === "context"
          ? { page: () => void addChild("page"), database: () => void addChild("database") }
          : undefined
      }
    />
  );

  const pageIcon = <PageIcon icon={node.icon} size={15} kind={node.kind} />;

  return (
    <div role="treeitem" aria-expanded={expandable ? open : undefined}>
      <Popover open={renaming} onOpenChange={setRenaming}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <PopoverAnchor asChild>
              <div
                ref={rowRef}
                draggable
                onDragStart={(e) => {
                  if ((e.target as HTMLElement).closest?.("[data-no-drag]")) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", node.id);
                  begin(node.id);
                }}
                onDragEnd={end}
                onDragOver={(e) => {
                  if (!draggingId || draggingId === node.id || !rowRef.current) return;
                  e.preventDefault();
                  e.stopPropagation();
                  hover(node.id, zoneFromEvent(e, rowRef.current, true));
                }}
                onDragLeave={() => leave(node.id)}
                onDrop={onDrop}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group easel-hover relative flex h-[30px] cursor-pointer select-none items-center rounded-[8px] pr-1",
                  active
                    ? "bg-[var(--sidebar-active)] text-[var(--text-primary)]"
                    : "hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
                  draggingId === node.id && "opacity-40",
                  insideClass(isOver, zone),
                )}
                style={{ paddingLeft: indent }}
              >
                <DropIndicator active={isOver} zone={zone} indent={indent} />
                <button
                  type="button"
                  data-no-drag
                  draggable={false}
                  className={cn(
                    "group/toggle easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)]",
                    expandable && "hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]",
                  )}
                  onClick={(e) => {
                    e.preventDefault();
                    if (expandable) void toggle();
                  }}
                  tabIndex={expandable ? 0 : -1}
                  aria-label={open ? "Collapse" : "Expand"}
                >
                  {expandable ? (
                    <>
                      <span className="flex items-center justify-center group-hover:hidden group-focus-visible/toggle:hidden">
                        {pageIcon}
                      </span>
                      <span className="hidden items-center justify-center group-hover:flex group-focus-visible/toggle:flex">
                        <span className="easel-chevron flex" data-open={open}>
                          <ChevronRight size={13} />
                        </span>
                      </span>
                    </>
                  ) : (
                    pageIcon
                  )}
                </button>
                <Link
                  href={`/${node.id}`}
                  draggable={false}
                  prefetch={false}
                  {...prefetch}
                  onClick={(e) => navigate(e, node)}
                  className={cn(
                    "ml-1.5 flex min-w-0 flex-1 items-center py-1",
                    active
                      ? "font-medium text-[var(--text-primary)]"
                      : "text-[var(--sidebar-text)]",
                  )}
                >
                  <span className="truncate text-[14px]">{node.title || "Untitled"}</span>
                </Link>
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      data-no-drag
                      draggable={false}
                      className={addButtonClass}
                      aria-label="Page options"
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </MenuTrigger>
                  <MenuContent onCloseAutoFocus={keepFocusForRename}>
                    {menu("dropdown")}
                  </MenuContent>
                </Menu>
                <AddMenu
                  label="Add a page inside"
                  onCreatePage={() => void addChild("page")}
                  onCreateDatabase={() =>
                    node.kind === "database"
                      ? void addChild("database")
                      : openDatabaseTemplates({ parentType: "page", parentId: node.id })
                  }
                  onCreateFromTemplate={
                    node.kind === "database"
                      ? undefined
                      : () => openTemplates({ parentType: "page", parentId: node.id })
                  }
                  className={addButtonClass}
                >
                  <Plus size={13} />
                </AddMenu>
              </div>
            </PopoverAnchor>
          </ContextMenuTrigger>
          <ContextMenuContent onCloseAutoFocus={keepFocusForRename}>
            {menu("context")}
          </ContextMenuContent>
        </ContextMenu>
        {renaming ? (
          <RenamePopover
            node={node}
            onDone={() => {
              renameRequested.current = false;
              setRenaming(false);
            }}
            toast={toast}
          />
        ) : null}
      </Popover>

      <div className={collapseClass(open, animate)} inert={!open}>
        <div className="overflow-hidden">
          {loading ? (
            <div
              style={{ paddingLeft: indent + 24 }}
              className="py-1 text-[12px] text-[var(--text-tertiary)]"
            >
              Loading…
            </div>
          ) : children?.length ? (
            <div className="mt-px flex flex-col gap-px">
              <TreeList
                nodes={children}
                depth={depth + 1}
                parentType={childParentType}
                parentId={node.id}
                onRefresh={onRefresh}
                toast={toast}
              />
            </div>
          ) : (
            <div
              style={{ paddingLeft: indent + 24 }}
              className="py-1 text-[12px] text-[var(--text-tertiary)]"
            >
              No pages inside
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

function RenamePopover({
  node,
  onDone,
  toast,
}: {
  node: SidebarNode;
  onDone: () => void;
  toast: Notify;
}) {
  const [value, setValue] = useState(node.title === "Untitled" ? "" : node.title);
  const done = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const commit = async () => {
    if (done.current) return;
    done.current = true;
    onDone();
    const title = value.trim();
    if (title === node.title || (!title && node.title === "Untitled")) return;
    window.dispatchEvent(new CustomEvent("easel:page-meta", { detail: { id: node.id, title } }));
    try {
      await apiPatch(`/api/pages/${node.id}`, { title });
    } catch {
      window.dispatchEvent(
        new CustomEvent("easel:page-meta", { detail: { id: node.id, title: node.title } }),
      );
      toast("Couldn't rename the page", { tone: "error" });
    }
  };

  return (
    <PopoverContent
      side="bottom"
      align="start"
      sideOffset={2}
      className="flex w-[min(320px,calc(100vw-24px))] items-center gap-1.5 p-1"
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onEscapeKeyDown={() => {
        done.current = true;
      }}
      onFocusOutside={(e) => e.preventDefault()}
      onPointerDownOutside={() => void commit()}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] shadow-[inset_0_0_0_1px_var(--border-strong)]">
        <PageIcon icon={node.icon} size={16} kind={node.kind} />
      </span>
      <input
        ref={inputRef}
        data-bare
        value={value}
        placeholder="Untitled"
        aria-label="Page name"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          }
        }}
        className="h-7 min-w-0 flex-1 rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none placeholder:text-[var(--text-quaternary)] focus:shadow-[var(--shadow-focus)]"
      />
    </PopoverContent>
  );
}
