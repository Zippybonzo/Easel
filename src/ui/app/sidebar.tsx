"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import type { SidebarNode, SidebarTree } from "@/server/db/queries/sidebar";
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Copy,
  Database,
  FileText,
  Grid3X3,
  Home,
  LayoutTemplate,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Settings2,
  Star,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "../avatar";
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

const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const DEFAULT_WIDTH = 240;
const PEEK_CLOSE_DELAY = 220;

type Container = {
  parentType: MoveTarget["parentType"];
  parentId: string | null;
};

export function Sidebar({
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
  const { user, workspace } = useWorkspace();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [peeking, setPeeking] = useState(false);
  const [data, setData] = useState(tree);
  const [recent, setRecent] = useState<{ id: string; title: string; icon_json: string | null }[]>(
    [],
  );
  const widthRef = useRef(DEFAULT_WIDTH);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setData(tree), [tree]);

  useEffect(() => {
    const stored = Number(localStorage.getItem("easel-sidebar-width"));
    if (stored >= MIN_WIDTH && stored <= MAX_WIDTH) {
      setWidth(stored);
      widthRef.current = stored;
    }
  }, []);

  useEffect(() => {
    apiGet<any[]>("/api/pages/recent")
      .then((r: any) => setRecent(Array.isArray(r) ? r : ((r as any).recent ?? [])))
      .catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    const next = await apiGet<SidebarTree>("/api/sidebar");
    setData(next);
    try {
      const r: any = await apiGet("/api/pages/recent");
      setRecent(Array.isArray(r) ? r : (r.recent ?? []));
    } catch {}
  }, []);

  useEffect(() => {
    const handler = () => void refresh();
    window.addEventListener("easel:sidebar-refresh", handler);
    return () => window.removeEventListener("easel:sidebar-refresh", handler);
  }, [refresh]);

  const applyWidth = (next: number) => {
    const clamped = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next));
    widthRef.current = clamped;
    setWidth(clamped);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const move = (ev: PointerEvent) => applyWidth(ev.clientX);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      localStorage.setItem("easel-sidebar-width", String(widthRef.current));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const resetWidth = () => {
    applyWidth(DEFAULT_WIDTH);
    localStorage.setItem("easel-sidebar-width", String(DEFAULT_WIDTH));
  };

  const createPage = async (container: Container) => {
    try {
      const page = await apiPost<{ id: string }>("/api/pages", container);
      router.push(`/${page.id}`);
      await refresh();
    } catch (e) {
      toast((e as Error).message || "Could not create the page", { tone: "error" });
    }
  };

  const createDatabase = async (container: Container) => {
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
  };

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
      {collapsed && !mobile ? (
        <div className="fixed left-0 top-0 z-30 h-full w-3" onMouseEnter={openPeek} aria-hidden />
      ) : null}
      <aside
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
        <div className="flex h-[var(--topbar-height)] shrink-0 items-center justify-end px-2">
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
                className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                onClick={() => onCollapsedChange(true)}
                aria-label="Close sidebar"
              >
                <ChevronsLeft size={16} />
              </button>
            </Tooltip>
          )}
        </div>

        <div className="px-2 pb-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className="easel-hover flex h-8 w-full items-center gap-2 rounded-[8px] bg-[var(--bg-hover)] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
          >
            <Search size={14} className="shrink-0" />
            <span className="flex-1 text-left">Search</span>
            <span className="rounded-[4px] bg-[var(--bg-active)] px-1 py-0.5 text-[11px] font-medium leading-none text-[var(--text-tertiary)]">
              ⌘K
            </span>
            <span className="flex items-center gap-1 text-[var(--text-quaternary)]">
              <Calendar size={13} />
            </span>
          </button>
        </div>

        <nav className="flex shrink-0 flex-col gap-0.5 px-2 pb-3">
          <SidebarRow icon={<Home size={16} />} label="Home" href="/" active={pathname === "/"} />
        </nav>

        <div className="easel-scroll easel-scroll-hover flex-1 overflow-y-auto px-2 pb-2">
          {data.favorites.length ? (
            <Section title="Favorites">
              {data.favorites.map((node, index) => (
                <TreeItem
                  key={node.id}
                  node={node}
                  depth={0}
                  index={index}
                  siblings={data.favorites}
                  container={{ parentType: node.parentType as any, parentId: node.parentId }}
                  onRefresh={refresh}
                />
              ))}
            </Section>
          ) : null}

          <Section title="Recents">
            {recent.length ? (
              recent
                .slice(0, 6)
                .map((r) => (
                  <SidebarRow
                    key={r.id}
                    icon={
                      <PageIcon icon={r.icon_json ? JSON.parse(r.icon_json) : null} size={16} />
                    }
                    label={r.title || "Untitled"}
                    href={`/${r.id}`}
                    active={pathname === `/${r.id}`}
                    pageId={r.id}
                  />
                ))
            ) : (
              <EmptyHint>Recent pages will appear here</EmptyHint>
            )}
          </Section>

          <Section
            title="Private"
            container={{ parentType: "workspace_private", parentId: null }}
            onCreatePage={() => createPage({ parentType: "workspace_private", parentId: null })}
            onCreateDatabase={() =>
              createDatabase({ parentType: "workspace_private", parentId: null })
            }
          >
            {data.private.length ? (
              data.private.map((node, index) => (
                <TreeItem
                  key={node.id}
                  node={node}
                  depth={0}
                  index={index}
                  siblings={data.private}
                  container={{ parentType: "workspace_private", parentId: null }}
                  onRefresh={refresh}
                />
              ))
            ) : (
              <EmptyHint>No pages inside</EmptyHint>
            )}
          </Section>

          <div className="mb-3">
            <div className="flex h-6 w-full items-center gap-1 px-2 text-left text-[12px] font-medium text-[var(--text-tertiary)]">
              <span className="w-3 shrink-0" />
              Teamspaces
            </div>
            {data.teamspaces.map((ts) => (
              <Section
                key={ts.id}
                title={ts.name}
                container={{ parentType: "teamspace", parentId: ts.id }}
                icon={
                  ts.icon ? (
                    <TeamspaceIconDisplay icon={ts.icon} size={13} />
                  ) : (
                    <Grid3X3 size={13} className="text-[var(--text-tertiary)]" />
                  )
                }
                onCreatePage={() => createPage({ parentType: "teamspace", parentId: ts.id })}
                onCreateDatabase={() =>
                  createDatabase({ parentType: "teamspace", parentId: ts.id })
                }
                menu={
                  <>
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
                    <MenuItem
                      icon={<Plus size={15} />}
                      onSelect={() => createPage({ parentType: "teamspace", parentId: ts.id })}
                    >
                      Add a page
                    </MenuItem>
                  </>
                }
              >
                {ts.pages.length ? (
                  ts.pages.map((node, index) => (
                    <TreeItem
                      key={node.id}
                      node={node}
                      depth={0}
                      index={index}
                      siblings={ts.pages}
                      container={{ parentType: "teamspace", parentId: ts.id }}
                      onRefresh={refresh}
                    />
                  ))
                ) : (
                  <EmptyHint>No pages inside</EmptyHint>
                )}
              </Section>
            ))}
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("easel:open-settings", { detail: "teamspaces" }),
                )
              }
              className="easel-hover mt-1 flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              <Plus size={14} /> Add new
            </button>
          </div>
        </div>

        <div className="shrink-0 border-t border-[var(--border)] px-2 py-2">
          <div className="easel-hover flex items-center gap-1 rounded-[8px] px-1 py-1 hover:bg-[var(--bg-hover)]">
            <Menu>
              <MenuTrigger asChild>
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5">
                  {workspace.iconFileId ? (
                    <img
                      src={`/api/files/${workspace.iconFileId}?v=thumb`}
                      alt=""
                      className="h-5 w-5 shrink-0 rounded-[4px] object-cover"
                    />
                  ) : (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-[var(--accent)] text-[11px] font-bold text-white">
                      {workspace.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="truncate text-[14px] font-medium">{workspace.name}</span>
                  <ChevronDown size={12} className="text-[var(--text-tertiary)]" />
                </button>
              </MenuTrigger>
              <MenuContent className="w-[260px]">
                <div className="flex items-center gap-2 px-2 py-1.5">
                  <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={28} />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium">{user.name}</div>
                    <div className="truncate text-[12px] text-[var(--text-secondary)]">
                      @{user.username}
                    </div>
                  </div>
                </div>
                <MenuSeparator />
                <MenuItem
                  icon={<Settings size={15} />}
                  onSelect={() =>
                    window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" }))
                  }
                >
                  Settings
                </MenuItem>
                <MenuItem
                  icon={<Users size={15} />}
                  onSelect={() =>
                    window.dispatchEvent(
                      new CustomEvent("easel:open-settings", { detail: "members" }),
                    )
                  }
                >
                  Members
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon={<LogOut size={15} />}
                  onSelect={async () => {
                    await apiPost("/api/auth/logout");
                    router.push("/login");
                  }}
                >
                  Log out
                </MenuItem>
              </MenuContent>
            </Menu>
            <Tooltip label="Settings">
              <button
                type="button"
                className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
                aria-label="Settings"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" }))
                }
              >
                <Settings2 size={14} />
              </button>
            </Tooltip>
            <Menu>
              <MenuTrigger asChild>
                <button
                  type="button"
                  className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
                  aria-label="More"
                >
                  <Grid3X3 size={14} />
                </button>
              </MenuTrigger>
              <MenuContent align="end" className="w-[200px]">
                <MenuItem icon={<Trash2 size={15} />} onSelect={() => router.push("/trash")}>
                  Trash
                </MenuItem>
                <MenuItem
                  icon={<LayoutTemplate size={15} />}
                  onSelect={() => router.push("/templates")}
                >
                  Templates
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>

        {mobile ? null : (
          <div
            onPointerDown={startResize}
            onDoubleClick={resetWidth}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") applyWidth(widthRef.current - 16);
              if (e.key === "ArrowRight") applyWidth(widthRef.current + 16);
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
      </aside>
    </SidebarDndProvider>
  );
}

function AddMenu({
  onCreatePage,
  onCreateDatabase,
  label,
  className,
  children,
}: {
  onCreatePage: () => void;
  onCreateDatabase: () => void;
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
  pageId,
}: {
  icon: React.ReactNode;
  label: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  pageId?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const className = cn(
    "easel-hover flex h-[30px] w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 text-[14px]",
    active
      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
  );
  const content = (
    <>
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex-1 truncate text-left">{label}</span>
    </>
  );
  const row = href ? (
    <Link href={href} className={className} aria-current={active ? "page" : undefined}>
      {content}
    </Link>
  ) : (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  );
  if (!pageId) return row;
  const refreshAll = () => window.dispatchEvent(new Event("easel:sidebar-refresh"));
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem
          icon={<Copy size={15} />}
          onSelect={() => {
            navigator.clipboard.writeText(`${location.origin}/${pageId}`);
            toast("Link copied");
          }}
        >
          Copy link
        </ContextMenuItem>
        <ContextMenuItem
          icon={<Copy size={15} />}
          onSelect={async () => {
            await apiPost(`/api/pages/${pageId}/duplicate`);
            refreshAll();
            toast("Page duplicated");
          }}
        >
          Duplicate
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          icon={<Trash2 size={15} />}
          destructive
          onSelect={async () => {
            await apiDelete(`/api/pages/${pageId}`);
            refreshAll();
            toast("Moved to Trash");
            if (location.pathname === `/${pageId}`) router.push("/");
          }}
        >
          Move to Trash
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function Section({
  title,
  icon,
  children,
  container,
  onCreatePage,
  onCreateDatabase,
  menu,
  defaultOpen = true,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  container?: Container;
  onCreatePage?: () => void;
  onCreateDatabase?: () => void;
  menu?: React.ReactNode;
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
          {icon}
          <span className="truncate text-[12px] font-medium text-[var(--text-tertiary)]">
            {title}
          </span>
        </button>
        {menu ? (
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
                aria-label={`${title} options`}
              >
                <MoreHorizontal size={13} />
              </button>
            </MenuTrigger>
            <MenuContent>{menu}</MenuContent>
          </Menu>
        ) : null}
        {onCreatePage && onCreateDatabase ? (
          <AddMenu
            label={`Add to ${title}`}
            onCreatePage={onCreatePage}
            onCreateDatabase={onCreateDatabase}
            className="easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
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
      >
        <div className="overflow-hidden">
          <div className="mt-0.5 flex flex-col gap-0.5">{children}</div>
        </div>
      </div>
    </div>
  );
}

const EmptyHint = ({ children }: { children: React.ReactNode }) => (
  <div className="px-2 py-1 text-[12px] text-[var(--text-tertiary)]">{children}</div>
);

function TreeItem({
  node,
  depth,
  index,
  siblings,
  container,
  onRefresh,
}: {
  node: SidebarNode;
  depth: number;
  index: number;
  siblings: SidebarNode[];
  container: Container;
  onRefresh: () => Promise<void>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<SidebarNode[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { draggingId, overId, zone, begin, end, hover, leave, drop } = useSidebarDnd();
  const active = pathname === `/${node.id}`;
  const isOver = overId === node.id && draggingId !== node.id;
  const expandable = node.hasChildren || !!children?.length;
  const indent = 4 + depth * 12;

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
    if (!open && !children) await loadChildren();
    setOpen((v) => !v);
  };

  const addChild = async (kind: "page" | "database") => {
    const body = {
      parentType: node.kind === "database" ? "database" : "page",
      parentId: node.id,
    };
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
    await apiPost(`/api/pages/${node.id}/favorite`);
    await onRefresh();
  };
  const doDuplicate = async () => {
    await apiPost(`/api/pages/${node.id}/duplicate`);
    await onRefresh();
    toast("Page duplicated");
  };
  const doTrash = async () => {
    await apiDelete(`/api/pages/${node.id}`);
    await onRefresh();
    toast("Moved to Trash", {
      action: {
        label: "Undo",
        onClick: async () => {
          await apiPost(`/api/pages/${node.id}/restore`);
          await onRefresh();
        },
      },
    });
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!draggingId || draggingId === node.id) return end();
    const target: MoveTarget =
      zone === "inside"
        ? {
            parentType: node.kind === "database" ? "database" : "page",
            parentId: node.id,
            index: 0,
          }
        : {
            ...container,
            index: siblings.findIndex((s) => s.id === node.id) + (zone === "after" ? 1 : 0),
          };
    if (zone === "inside") {
      setOpen(true);
      setChildren(null);
    }
    await drop(target);
    if (zone === "inside") await loadChildren();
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
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group easel-hover relative flex h-[30px] cursor-pointer select-none items-center rounded-[6px] pr-1",
              active
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "hover:bg-[var(--bg-hover)]",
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
                "easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)]",
                expandable && "hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]",
              )}
              onClick={(e) => {
                e.preventDefault();
                if (expandable) void toggle();
              }}
              tabIndex={expandable ? 0 : -1}
              aria-label={open ? "Collapse" : "Expand"}
            >
              {hovered && expandable ? (
                open ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )
              ) : (
                <PageIcon icon={node.icon} size={15} kind={node.kind} />
              )}
            </button>
            <Link
              href={`/${node.id}`}
              draggable={false}
              className={cn(
                "ml-1.5 flex min-w-0 flex-1 items-center py-1",
                active ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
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
                  className="easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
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
              className="easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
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
            children.map((child, childIndex) => (
              <TreeItem
                key={child.id}
                node={child}
                depth={depth + 1}
                index={childIndex}
                siblings={children}
                container={{
                  parentType: node.kind === "database" ? "database" : "page",
                  parentId: node.id,
                }}
                onRefresh={onRefresh}
              />
            ))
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
}
