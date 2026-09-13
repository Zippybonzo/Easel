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
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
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

const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const DEFAULT_WIDTH = 240;

export function Sidebar({
  tree,
  onOpenSearch,
  collapsed,
  onCollapsedChange,
}: {
  tree: SidebarTree;
  onOpenSearch: () => void;
  collapsed: boolean;
  onCollapsedChange: (v: boolean) => void;
}) {
  const { user, workspace, unreadCount } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [peeking, setPeeking] = useState(false);
  const [data, setData] = useState(tree);
  const [recent, setRecent] = useState<{ id: string; title: string; icon_json: string | null }[]>(
    [],
  );
  const resizing = useRef(false);

  useEffect(() => setData(tree), [tree]);

  useEffect(() => {
    const stored = Number(localStorage.getItem("easel-sidebar-width"));
    if (stored >= MIN_WIDTH && stored <= MAX_WIDTH) setWidth(stored);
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

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizing.current = true;
    const move = (ev: MouseEvent) => {
      if (!resizing.current) return;
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, ev.clientX));
      setWidth(next);
    };
    const up = () => {
      resizing.current = false;
      localStorage.setItem("easel-sidebar-width", String(width));
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  const createPage = async (
    parentType: "teamspace" | "page" | "workspace_private",
    parentId: string | null,
  ) => {
    const page = await apiPost<{ id: string }>("/api/pages", { parentType, parentId });
    await refresh();
    router.push(`/${page.id}`);
  };

  const visible = !collapsed || peeking;

  return (
    <>
      {collapsed ? (
        <div className="fixed left-0 top-0 z-30 h-full w-3" onMouseEnter={() => setPeeking(true)} />
      ) : null}
      <aside
        onMouseLeave={() => setPeeking(false)}
        className={cn(
          "relative z-30 flex h-full shrink-0 flex-col bg-[var(--bg-sidebar)] text-[14px] transition-transform duration-150",
          collapsed && "fixed left-0 top-0 rounded-r-[8px]",
          collapsed && !peeking && "-translate-x-full",
        )}
        style={{
          width,
          boxShadow: collapsed && peeking ? "var(--shadow-popover)" : undefined,
          height: collapsed ? "calc(100% - 16px)" : "100%",
          marginTop: collapsed ? 8 : 0,
        }}
        aria-hidden={!visible}
      >
        <div className="flex h-[45px] shrink-0 items-center justify-end px-2">
          <Tooltip label="Close sidebar" shortcut="mod+\">
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
              onClick={() => onCollapsedChange(true)}
              aria-label="Close sidebar"
            >
              <ChevronsLeft size={16} />
            </button>
          </Tooltip>
        </div>

        <div className="px-2 pb-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex h-8 w-full items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
          >
            <Search size={14} className="shrink-0" />
            <span className="flex-1 text-left">Search or ask</span>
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

        <div className="flex-1 overflow-y-auto easel-scroll px-2 pb-2">
          <SectionSimple title="Recents">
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
            ) : data.favorites.length ? (
              data.favorites.map((node) => (
                <TreeItem key={node.id} node={node} depth={0} onRefresh={refresh} compact />
              ))
            ) : (
              <EmptyHint>Recent pages will appear here</EmptyHint>
            )}
          </SectionSimple>

          <SectionSimple
            title="Private"
            onAdd={() => createPage("workspace_private", null)}
            addLabel="Add new"
          >
            {data.private.length ? (
              data.private.map((node) => (
                <TreeItem key={node.id} node={node} depth={0} onRefresh={refresh} compact />
              ))
            ) : (
              <EmptyHint>No pages inside</EmptyHint>
            )}
          </SectionSimple>

          <div className="mb-3">
            <div className="flex h-6 w-full items-center gap-1 px-2 text-left text-[11px] font-medium tracking-wide text-[var(--color-text-gray)]">
              <span className="w-3 shrink-0" />
              Teamspaces
            </div>
            {data.teamspaces.map((ts) => (
              <Section
                key={ts.id}
                title={ts.name}
                icon={
                  ts.icon ? (
                    <TeamspaceIconDisplay icon={ts.icon} size={13} />
                  ) : (
                    <Grid3X3 size={13} className="text-[var(--text-tertiary)]" />
                  )
                }
                onAdd={() => createPage("teamspace", ts.id)}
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
                      onSelect={() => createPage("teamspace", ts.id)}
                    >
                      Add a page
                    </MenuItem>
                  </>
                }
              >
                {ts.pages.length ? (
                  ts.pages.map((node) => (
                    <TreeItem key={node.id} node={node} depth={0} onRefresh={refresh} compact />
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
              className="mt-1 flex h-7 w-full items-center gap-2 rounded-[4px] px-2 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              <Plus size={14} /> Add new
            </button>
          </div>
        </div>

        <div className="shrink-0 border-t border-[var(--border)] px-2 py-2">
          <div className="flex items-center gap-1 rounded-[6px] px-1 py-1 hover:bg-[var(--bg-hover)]">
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
                  <span className="truncate text-[13px] font-medium">{workspace.name}</span>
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
                className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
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
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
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

        <div
          onMouseDown={startResize}
          className="absolute right-0 top-0 h-full w-1 cursor-col-resize hover:bg-[var(--border-strong)]"
          role="separator"
          aria-orientation="vertical"
        />
      </aside>
    </>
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
    "flex h-[28px] w-full cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 text-[13px] transition-colors",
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

function SectionSimple({
  title,
  children,
  onAdd,
  addLabel = "Add new",
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  onAdd?: () => void;
  addLabel?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-3">
      <button
        type="button"
        className="flex h-6 w-full items-center gap-1 px-2 text-left text-[11px] font-medium tracking-wide text-[var(--color-text-gray)] hover:text-[var(--text-secondary)]"
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight
          size={12}
          className={cn("shrink-0 transition-transform", open && "rotate-90")}
        />
        {title}
      </button>
      {open ? (
        <div className="mt-0.5 flex flex-col gap-0.5">
          {children}
          {onAdd ? (
            <button
              type="button"
              className="flex h-7 items-center gap-2 rounded-[4px] px-2 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
              onClick={onAdd}
            >
              <Plus size={13} /> {addLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Section({
  title,
  icon,
  children,
  onAdd,
  menu,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  onAdd?: () => void;
  menu?: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mb-2">
      <div className="group flex h-6 items-center gap-1 rounded-[4px] px-2 hover:bg-[var(--bg-hover)]">
        <button
          type="button"
          className="flex flex-1 items-center gap-1 truncate text-left"
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight
            size={12}
            className={cn("shrink-0 transition-transform", open && "rotate-90")}
          />
          {icon}
          <span className="truncate text-[11px] font-medium tracking-wide text-[var(--color-text-gray)]">
            {title}
          </span>
        </button>
        {menu ? (
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
              >
                <MoreHorizontal size={13} />
              </button>
            </MenuTrigger>
            <MenuContent>{menu}</MenuContent>
          </Menu>
        ) : null}
        {onAdd ? (
          <button
            type="button"
            className="flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
            onClick={onAdd}
            aria-label={`Add a page to ${title}`}
          >
            <Plus size={13} />
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="ml-1 flex flex-col gap-0.5 border-l border-transparent pl-3">
          {children}
        </div>
      ) : null}
    </div>
  );
}

const EmptyHint = ({ children }: { children: React.ReactNode }) => (
  <div className="px-2 py-1 text-[12px] text-[var(--text-tertiary)]">{children}</div>
);

function TreeItem({
  node,
  depth,
  onRefresh,
  compact = false,
}: {
  node: SidebarNode;
  depth: number;
  onRefresh: () => Promise<void>;
  compact?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<SidebarNode[] | null>(null);
  const [loading, setLoading] = useState(false);
  const active = pathname === `/${node.id}`;

  const toggle = async () => {
    if (!open && !children) {
      setLoading(true);
      try {
        const kids = await apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`);
        setChildren(kids);
      } finally {
        setLoading(false);
      }
    }
    setOpen((v) => !v);
  };

  const addChild = async () => {
    const page = await apiPost<{ id: string }>("/api/pages", {
      parentType: node.kind === "database" ? "database" : "page",
      parentId: node.id,
    });
    const kids = await apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`);
    setChildren(kids);
    setOpen(true);
    router.push(`/${page.id}`);
    await onRefresh();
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

  return (
    <div role="treeitem" aria-expanded={open}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex h-[28px] cursor-pointer select-none items-center rounded-[4px] pr-1 transition-colors",
              active
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "hover:bg-[var(--bg-hover)]",
            )}
            style={{ paddingLeft: compact ? 4 + depth * 10 : 8 + depth * 12 }}
          >
            <button
              type="button"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
              onClick={toggle}
              aria-label={open ? "Collapse" : "Expand"}
            >
              {node.hasChildren || children?.length ? (
                open ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )
              ) : (
                <ChevronRight size={13} className="opacity-0 group-hover:opacity-30" />
              )}
            </button>
            <Link
              href={`/${node.id}`}
              className={cn(
                "flex min-w-0 flex-1 items-center gap-1.5 py-1",
                active ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
              )}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                <PageIcon icon={node.icon} size={14} kind={node.kind} />
              </span>
              <span className="truncate text-[13px]">{node.title || "Untitled"}</span>
            </Link>
            <Menu>
              <MenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
                  aria-label="Page options"
                >
                  <MoreHorizontal size={13} />
                </button>
              </MenuTrigger>
              <MenuContent>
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
              </MenuContent>
            </Menu>
            <button
              type="button"
              className="flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] group-hover:opacity-100"
              onClick={addChild}
              aria-label="Add a page inside"
            >
              <Plus size={13} />
            </button>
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
          <ContextMenuItem icon={<Plus size={15} />} onSelect={() => void addChild()}>
            Add a page inside
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem icon={<Trash2 size={15} />} destructive onSelect={() => void doTrash()}>
            Move to Trash
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {open ? (
        loading ? (
          <div
            style={{ paddingLeft: 28 + depth * 12 }}
            className="py-1 text-[12px] text-[var(--text-tertiary)]"
          >
            Loading…
          </div>
        ) : children?.length ? (
          children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              onRefresh={onRefresh}
              compact={compact}
            />
          ))
        ) : (
          <div
            style={{ paddingLeft: 28 + depth * 12 }}
            className="py-1 text-[12px] text-[var(--text-tertiary)]"
          >
            No pages inside
          </div>
        )
      ) : null}
    </div>
  );
}
