"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { isWorkspaceHome, isWorkspaceScreen, workspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import type { SidebarNode, SidebarTree } from "@/server/db/queries/sidebar";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Copy,
  Database,
  FileText,
  Grid3X3,
  Home,
  Inbox,
  LayoutTemplate,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  SquarePen,
  Star,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../context-menu";
import { TeamspaceIconDisplay } from "../emoji-picker";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../menu";
import { PageIcon } from "../page-icon";
import { TemplatesHost, openTemplates } from "../templates/host";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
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
import { WorkspaceSwitcher } from "./workspace-switcher";

const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const DEFAULT_WIDTH = 240;
const WIDTH_KEY = "easel-sidebar-width";
const PEEK_CLOSE_DELAY = 220;
const INDENT_BASE = 4;
const INDENT_STEP = 12;

const clampWidth = (value: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));

type Container = {
  parentType: MoveTarget["parentType"];
  parentId: string | null;
};

type Notify = ReturnType<typeof useToast>["toast"];
type Teamspace = SidebarTree["teamspaces"][number];
type MetaPatch = { title?: string; icon?: unknown };

const addButtonClass =
  "easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100";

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

function patchList(list: SidebarNode[], id: string, patch: MetaPatch) {
  if (!list.some((node) => node.id === id)) return list;
  return list.map((node) => (node.id === id ? { ...node, ...patch } : node));
}

function patchTree(tree: SidebarTree, id: string, patch: MetaPatch): SidebarTree {
  const favorites = patchList(tree.favorites, id, patch);
  const priv = patchList(tree.private, id, patch);
  const shared = patchList(tree.shared, id, patch);
  const teamspaces = tree.teamspaces.map((ts) => {
    const pages = patchList(ts.pages, id, patch);
    return pages === ts.pages ? ts : { ...ts, pages };
  });
  const changed =
    favorites !== tree.favorites ||
    priv !== tree.private ||
    shared !== tree.shared ||
    teamspaces.some((ts, i) => ts !== tree.teamspaces[i]);
  return changed ? { favorites, teamspaces, private: priv, shared } : tree;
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
  return () => window.removeEventListener("easel:page-meta", handler);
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
    favorites: reuseNodes(prev.favorites, next.favorites),
    teamspaces:
      teamspaces.length === prev.teamspaces.length &&
      teamspaces.every((ts, i) => ts === prev.teamspaces[i])
        ? prev.teamspaces
        : teamspaces,
    private: reuseNodes(prev.private, next.private),
    shared: reuseNodes(prev.shared, next.shared),
  };
  return merged.favorites === prev.favorites &&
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
  const { user, workspace, unreadCount } = useWorkspace();
  const guest = user.role === "guest";
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [peeking, setPeeking] = useState(false);
  const [data, setData] = useState(tree);
  const asideRef = useRef<HTMLElement | null>(null);
  const widthRef = useRef(DEFAULT_WIDTH);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    const stored = Number(readStorage(WIDTH_KEY));
    if (stored >= MIN_WIDTH && stored <= MAX_WIDTH) {
      setWidth(stored);
      widthRef.current = stored;
    }
  }, []);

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

    const move = (ev: PointerEvent) => {
      handle.setAttribute("aria-valuenow", String(paintWidth(ev.clientX)));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      commitWidth(widthRef.current);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const resetWidth = () => commitWidth(DEFAULT_WIDTH);

  const createPage = useCallback(
    async (container: Container) => {
      try {
        const page = await apiPost<{ id: string }>("/api/pages", container);
        router.push(`/${page.id}`);
        await refresh();
      } catch (e) {
        toast((e as Error).message || "Could not create the page", { tone: "error" });
      }
    },
    [router, toast, refresh],
  );

  const createDatabase = useCallback(
    async (container: Container) => {
      try {
        const created = await apiPost<{ databaseId: string }>("/api/databases", {
          ...container,
          title: "Untitled",
          layout: "table",
        });
        router.push(`/${created.databaseId}`);
        await refresh();
      } catch (e) {
        toast((e as Error).message || "Could not create the database", { tone: "error" });
      }
    },
    [router, toast, refresh],
  );

  const openPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    setPeeking(true);
  };
  const closePeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeeking(false), PEEK_CLOSE_DELAY);
  };

  const visible = mobile ? mobileOpen : !collapsed || peeking;

  return (
    <SidebarDndProvider onMoved={refresh}>
      <ActivePathContext.Provider value={pathStore}>
        {collapsed && !mobile ? (
          <div className="fixed left-0 top-0 z-30 h-full w-3" onMouseEnter={openPeek} aria-hidden />
        ) : null}
        <aside
          ref={asideRef}
          onMouseEnter={collapsed && !mobile ? openPeek : undefined}
          onMouseLeave={collapsed && !mobile ? closePeek : undefined}
          className={cn(
            "relative z-30 flex h-full shrink-0 flex-col bg-[var(--bg-sidebar)] text-[14px]",
            "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
            !mobile && collapsed && "fixed left-0 top-0 rounded-r-[10px]",
            !mobile && collapsed && !peeking && "-translate-x-full opacity-0",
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
                  boxShadow: collapsed && peeking ? "var(--shadow-popover)" : undefined,
                  height: collapsed ? "calc(100% - 16px)" : "100%",
                  marginTop: collapsed ? 8 : 0,
                }
          }
          aria-hidden={!visible}
          {...(mobile ? { role: "dialog", "aria-modal": true, "aria-label": "Navigation" } : {})}
        >
          <div className="flex h-[var(--topbar-height)] shrink-0 items-center gap-0.5 px-2">
            <WorkspaceSwitcher />
            <div className="flex-1" />
            {mobile ? (
              <button
                type="button"
                className="easel-hover easel-tap-target flex h-9 w-9 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                onClick={onMobileClose}
                aria-label="Close navigation"
              >
                <X size={18} />
              </button>
            ) : (
              <Tooltip label="Close sidebar" shortcut="mod+\">
                <button
                  type="button"
                  className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                  onClick={() => onCollapsedChange(true)}
                  aria-label="Close sidebar"
                >
                  <ChevronsLeft size={16} />
                </button>
              </Tooltip>
            )}
            <Tooltip label="New page" shortcut="mod+shift+n">
              <button
                type="button"
                className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                onClick={() => createPage({ parentType: "workspace_private", parentId: null })}
                aria-label="New page"
              >
                <SquarePen size={15} />
              </button>
            </Tooltip>
          </div>

          <nav className="flex shrink-0 flex-col gap-0.5 px-2 pb-3">
            <SidebarRow icon={<Search size={16} />} label="Search" onClick={onOpenSearch} />
            <SidebarRow
              icon={<Home size={16} />}
              label="Home"
              href={workspacePath(workspace.slug)}
              active={isWorkspaceHome(pathname, workspace.slug)}
            />
            <SidebarRow
              icon={<Inbox size={16} />}
              label="Inbox"
              href={workspacePath(workspace.slug, "inbox")}
              active={isWorkspaceScreen(pathname, workspace.slug, "inbox")}
              trailing={
                unreadCount > 0 ? (
                  <span className="rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-medium leading-[16px] text-white">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                ) : null
              }
            />
            <SidebarRow
              icon={<CalendarDays size={16} />}
              label="Calendar"
              href={workspacePath(workspace.slug, "calendar")}
              active={isWorkspaceScreen(pathname, workspace.slug, "calendar")}
            />
          </nav>

          <div className="easel-scroll easel-scroll-hover flex-1 overflow-y-auto px-2 pb-2">
            {data.favorites.length ? (
              <Section title="Favorites">
                <TreeList nodes={data.favorites} depth={0} onRefresh={refresh} toast={toast} />
              </Section>
            ) : null}

            {guest ? null : (
              <div className="mb-3">
                <div className="flex h-[26px] w-full items-center px-2 text-left text-[12px] font-medium text-[var(--text-tertiary)]">
                  Teamspaces
                </div>
                <div className="flex flex-col gap-0.5">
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
                </div>
              </div>
            )}

            {data.shared.length ? (
              <Section title="Shared">
                <TreeList nodes={data.shared} depth={0} onRefresh={refresh} toast={toast} />
              </Section>
            ) : null}

            <Section
              title="Private"
              container={{ parentType: "workspace_private", parentId: null }}
              onCreatePage={() => createPage({ parentType: "workspace_private", parentId: null })}
              onCreateDatabase={() =>
                createDatabase({ parentType: "workspace_private", parentId: null })
              }
            >
              <TreeList
                nodes={data.private}
                depth={0}
                parentType="workspace_private"
                parentId={null}
                onRefresh={refresh}
                toast={toast}
              />
            </Section>
          </div>

          <nav className="flex shrink-0 flex-col gap-0.5 px-2 pb-2 pt-1">
            <SidebarRow
              icon={<Settings size={16} />}
              label="Settings"
              onClick={() =>
                window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" }))
              }
            />
            {guest ? null : (
              <SidebarRow
                icon={<LayoutTemplate size={16} />}
                label="Templates"
                href={workspacePath(workspace.slug, "templates")}
                active={isWorkspaceScreen(pathname, workspace.slug, "templates")}
              />
            )}
            <TrashPopover mobile={mobile} />
          </nav>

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
        </aside>
      </ActivePathContext.Provider>
    </SidebarDndProvider>
  );
});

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
          description="A table with typed properties"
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

function SidebarRow({
  icon,
  label,
  href,
  onClick,
  active,
  trailing,
}: {
  icon: React.ReactNode;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  trailing?: React.ReactNode;
}) {
  const className = cn(
    "easel-hover flex h-[30px] w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 text-[14px]",
    active
      ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
      : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]",
  );
  const content = (
    <>
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex-1 truncate text-left">{label}</span>
      {trailing}
    </>
  );
  return href ? (
    <Link href={href} className={className} aria-current={active ? "page" : undefined}>
      {content}
    </Link>
  ) : (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  );
}

function Section({
  title,
  children,
  container,
  onCreatePage,
  onCreateDatabase,
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  container?: Container;
  onCreatePage?: () => void;
  onCreateDatabase?: () => void;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const { draggingId, overId, zone, hover, leave, drop } = useSidebarDnd();
  const headerId = `section:${title}`;
  const active = overId === headerId;

  return (
    <div className="mb-3">
      <div
        className={cn(
          "group easel-hover flex h-6 items-center gap-1 rounded-[6px] px-2 hover:bg-[var(--bg-hover)]",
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
          className="flex min-w-0 flex-1 items-center gap-1 truncate text-left"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <ChevronRight
            size={12}
            className={cn(
              "shrink-0 text-[var(--text-tertiary)] transition-transform duration-150",
              open && "rotate-90",
            )}
          />
          <span className="truncate text-[12px] font-medium text-[var(--text-tertiary)]">
            {title}
          </span>
        </button>
        {onCreatePage && onCreateDatabase ? (
          <AddMenu
            label={`Add to ${title}`}
            onCreatePage={onCreatePage}
            onCreateDatabase={onCreateDatabase}
            onCreateFromTemplate={
              container && container.parentType !== "database"
                ? () =>
                    openTemplates({
                      parentType: container.parentType as "teamspace" | "workspace_private",
                      parentId: container.parentId,
                    })
                : undefined
            }
            className={addButtonClass}
          >
            <Plus size={13} />
          </AddMenu>
        ) : null}
      </div>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
        inert={!open}
      >
        <div className="overflow-hidden">
          <div className="mt-0.5 flex flex-col gap-0.5">{children}</div>
        </div>
      </div>
    </div>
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
  const [open, setOpen] = useState(true);
  const { draggingId, overId, zone, hover, leave, drop } = useSidebarDnd();
  const headerId = `teamspace:${ts.id}`;
  const isOver = overId === headerId;
  const container: Container = { parentType: "teamspace", parentId: ts.id };

  return (
    <div role="treeitem" aria-expanded={open}>
      <div
        className={cn(
          "group easel-hover relative flex h-[30px] items-center rounded-[6px] pr-1 hover:bg-[var(--sidebar-hover)]",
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
              {ts.icon ? <TeamspaceIconDisplay icon={ts.icon} size={16} /> : <Grid3X3 size={15} />}
            </span>
            <span className="hidden items-center justify-center group-hover:flex group-focus-visible/toggle:flex">
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
          </span>
          <span className="truncate text-[14px] font-medium text-[var(--sidebar-text)]">
            {ts.name}
          </span>
        </button>
        <Menu>
          <MenuTrigger asChild>
            <button type="button" className={addButtonClass} aria-label={`${ts.name} options`}>
              <MoreHorizontal size={13} />
            </button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem
              icon={<Settings size={15} />}
              onSelect={() =>
                window.dispatchEvent(
                  new CustomEvent("easel:open-settings", { detail: "teamspaces" }),
                )
              }
            >
              Teamspace settings
            </MenuItem>
            <MenuItem icon={<Plus size={15} />} onSelect={() => onCreatePage(container)}>
              Add a page
            </MenuItem>
          </MenuContent>
        </Menu>
        <AddMenu
          label={`Add to ${ts.name}`}
          onCreatePage={() => onCreatePage(container)}
          onCreateDatabase={() => onCreateDatabase(container)}
          onCreateFromTemplate={() => openTemplates({ parentType: "teamspace", parentId: ts.id })}
          className={addButtonClass}
        >
          <Plus size={13} />
        </AddMenu>
      </div>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
        inert={!open}
      >
        <div className="overflow-hidden">
          <div className="mt-0.5 flex flex-col gap-0.5">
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
  );
});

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
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const indexOf = useCallback((id: string) => nodesRef.current.findIndex((n) => n.id === id), []);

  return (
    <>
      {nodes.map((node) => (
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
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<SidebarNode[] | null>(null);
  const [loading, setLoading] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { draggingId, overId, zone, begin, end, hover, leave, drop } = useSidebarDnd();
  const active = useIsActive(node.id);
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
      router.push(`/${"id" in created ? created.id : created.databaseId}`);
      setOpen(true);
      await loadChildren();
      await onRefresh();
    } catch (e) {
      toast((e as Error).message || `Could not create the ${kind}`, { tone: "error" });
    }
  };

  const doFavorite = async () => {
    try {
      await apiPost(`/api/pages/${node.id}/favorite`);
    } catch {
      toast("Couldn't add to Favorites", { tone: "error" });
      return;
    }
    await onRefresh();
  };
  const doDuplicate = async () => {
    try {
      await apiPost(`/api/pages/${node.id}/duplicate`);
    } catch {
      toast("Couldn't duplicate the page", { tone: "error" });
      return;
    }
    await onRefresh();
    toast("Page duplicated");
  };
  const doTrash = async () => {
    try {
      await apiDelete(`/api/pages/${node.id}`);
    } catch {
      toast("Couldn't move the page to Trash", { tone: "error" });
      return;
    }
    await onRefresh();
    toast("Moved to Trash", {
      action: {
        label: "Undo",
        onClick: async () => {
          try {
            await apiPost(`/api/pages/${node.id}/restore`);
          } catch {
            toast("Couldn't restore the page", { tone: "error" });
            return;
          }
          await onRefresh();
        },
      },
    });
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

  const menuItems = (
    <>
      <MenuItem icon={<Star size={15} />} onSelect={() => void doFavorite()}>
        Add to Favorites
      </MenuItem>
      <MenuItem icon={<Copy size={15} />} onSelect={() => void doDuplicate()}>
        Duplicate
      </MenuItem>
      <MenuItem icon={<Pencil size={15} />} onSelect={() => router.push(`/${node.id}`)}>
        Rename
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Trash2 size={15} />} destructive onSelect={() => void doTrash()}>
        Move to Trash
      </MenuItem>
    </>
  );

  const pageIcon = <PageIcon icon={node.icon} size={15} kind={node.kind} />;

  return (
    <div role="treeitem" aria-expanded={expandable ? open : undefined}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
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
              "group easel-hover relative flex h-[30px] cursor-pointer select-none items-center rounded-[6px] pr-1",
              active
                ? "bg-[var(--sidebar-active)] text-[var(--text-primary)]"
                : "hover:bg-[var(--sidebar-hover)]",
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
                    {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </span>
                </>
              ) : (
                pageIcon
              )}
            </button>
            <Link
              href={`/${node.id}`}
              draggable={false}
              className={cn(
                "ml-1.5 flex min-w-0 flex-1 items-center py-1",
                active ? "font-medium text-[var(--text-primary)]" : "text-[var(--sidebar-text)]",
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
              <MenuContent>{menuItems}</MenuContent>
            </Menu>
            <AddMenu
              label="Add a page inside"
              onCreatePage={() => void addChild("page")}
              onCreateDatabase={() => void addChild("database")}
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
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem icon={<Star size={15} />} onSelect={() => void doFavorite()}>
            Add to Favorites
          </ContextMenuItem>
          <ContextMenuItem icon={<Copy size={15} />} onSelect={() => void doDuplicate()}>
            Duplicate
          </ContextMenuItem>
          <ContextMenuItem icon={<Pencil size={15} />} onSelect={() => router.push(`/${node.id}`)}>
            Open / Rename
          </ContextMenuItem>
          <ContextMenuItem icon={<Plus size={15} />} onSelect={() => void addChild("page")}>
            Add a page inside
          </ContextMenuItem>
          <ContextMenuItem icon={<Database size={15} />} onSelect={() => void addChild("database")}>
            Add a database inside
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem icon={<Trash2 size={15} />} destructive onSelect={() => void doTrash()}>
            Move to Trash
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
        inert={!open}
      >
        <div className="overflow-hidden">
          {loading ? (
            <div
              style={{ paddingLeft: indent + 24 }}
              className="py-1 text-[12px] text-[var(--text-tertiary)]"
            >
              Loading…
            </div>
          ) : children?.length ? (
            <div className="mt-0.5 flex flex-col gap-0.5">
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
