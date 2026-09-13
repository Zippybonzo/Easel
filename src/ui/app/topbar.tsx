"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import {
  ChevronsRight,
  Clock,
  Download,
  Lock,
  MessageSquare,
  MoreHorizontal,
  PanelRight,
  Star,
  Trash2,
  Type,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AvatarStack } from "../avatar";
import { Button } from "../button";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "../menu";
import { PageIcon } from "../page-icon";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useWorkspace } from "./providers";
import { ShareDialog } from "./share-dialog";

export type BreadcrumbEntry = { id: string; title: string; icon?: any; kind?: "page" | "database" };

export type PageMeta = {
  id: string;
  title: string;
  icon?: any;
  kind: "page" | "database";
  fullWidth: boolean;
  smallText: boolean;
  font: "default" | "serif" | "mono";
  locked: boolean;
  lastEditedAt: string | null;
  favorite: boolean;
  published: boolean;
  canEdit: boolean;
  canShare: boolean;
  openThreads: number;
};

export function Topbar({
  breadcrumbs,
  page,
  sidebarCollapsed,
  onExpandSidebar,
  onTogglePanel,
  activePanel,
}: {
  breadcrumbs: BreadcrumbEntry[];
  page: PageMeta | null;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onTogglePanel: (panel: "comments" | "history" | "updates" | null) => void;
  activePanel: "comments" | "history" | "updates" | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { presence, user } = useWorkspace();
  const [favorite, setFavorite] = useState(page?.favorite ?? false);
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => setFavorite(page?.favorite ?? false), [page?.favorite, page?.id]);

  const onPage = page ? presence.filter((p) => p.pageId === page.id && p.userId !== user.id) : [];

  const patch = async (body: Record<string, unknown>) => {
    if (!page) return;
    await apiPatch(`/api/pages/${page.id}`, body);
    router.refresh();
  };

  const shown =
    breadcrumbs.length > 4
      ? [
          breadcrumbs[0]!,
          { id: "__ellipsis", title: "…" } as BreadcrumbEntry,
          ...breadcrumbs.slice(-2),
        ]
      : breadcrumbs;

  return (
    <header className="flex h-[45px] shrink-0 items-center gap-1 px-3">
      {sidebarCollapsed ? (
        <Tooltip label="Open sidebar" shortcut="mod+\">
          <button
            type="button"
            className="flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            onClick={onExpandSidebar}
            aria-label="Open sidebar"
          >
            <ChevronsRight size={18} />
          </button>
        </Tooltip>
      ) : null}

      <nav className="flex min-w-0 flex-1 items-center gap-0.5 text-[14px]" aria-label="Breadcrumb">
        {shown.map((entry, i) => (
          <span key={entry.id} className="flex min-w-0 items-center">
            {i > 0 ? <span className="px-1 text-[var(--text-tertiary)]">/</span> : null}
            {entry.id === "__ellipsis" ? (
              <span className="px-1 text-[var(--text-tertiary)]">…</span>
            ) : (
              <Link
                href={`/${entry.id}`}
                className="flex min-w-0 items-center gap-1 rounded-[4px] px-1.5 py-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <PageIcon icon={entry.icon} size={15} kind={entry.kind} fallback={false} />
                <span className="max-w-[220px] truncate">{entry.title || "Untitled"}</span>
              </Link>
            )}
          </span>
        ))}
      </nav>

      <div className="flex shrink-0 items-center gap-1">
        {page?.lastEditedAt ? (
          <Tooltip label={`Last edited ${relativeTime(page.lastEditedAt)}`}>
            <span className="hidden px-2 text-[12px] text-[var(--text-tertiary)] md:inline">
              Edited {relativeTime(page.lastEditedAt)}
            </span>
          </Tooltip>
        ) : null}

        {onPage.length ? (
          <AvatarStack
            users={onPage.map((p) => ({ id: p.userId, name: p.name, avatarUrl: p.avatarUrl }))}
            size={22}
          />
        ) : null}

        {page?.published ? (
          <span className="rounded-[4px] bg-[var(--accent-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
            Published
          </span>
        ) : null}

        {page ? (
          <>
            <Button size="sm" variant="subtle" onClick={() => setShareOpen(true)}>
              Share
            </Button>
            <Tooltip label="Comments">
              <button
                type="button"
                className={cn(
                  "relative flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                  activePanel === "comments" && "bg-[var(--bg-hover)]",
                )}
                onClick={() => onTogglePanel(activePanel === "comments" ? null : "comments")}
                aria-label="Comments"
              >
                <MessageSquare size={17} />
                {page.openThreads ? (
                  <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--accent)] px-0.5 text-[9px] font-semibold text-white">
                    {page.openThreads}
                  </span>
                ) : null}
              </button>
            </Tooltip>
            <Tooltip label="Updates and history">
              <button
                type="button"
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                  activePanel === "updates" && "bg-[var(--bg-hover)]",
                )}
                onClick={() => onTogglePanel(activePanel === "updates" ? null : "updates")}
                aria-label="Updates"
              >
                <Clock size={17} />
              </button>
            </Tooltip>
            <Tooltip label={favorite ? "Remove from Favorites" : "Add to Favorites"}>
              <button
                type="button"
                className="flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                aria-label="Favorite"
                onClick={async () => {
                  const next = await apiPost<{ favorite: boolean }>(
                    `/api/pages/${page.id}/favorite`,
                  );
                  setFavorite(next.favorite);
                  window.dispatchEvent(new Event("easel:sidebar-refresh"));
                }}
              >
                <Star
                  size={17}
                  className={favorite ? "fill-[#f5c518] text-[#f5c518]" : undefined}
                />
              </button>
            </Tooltip>
            <Menu>
              <MenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  aria-label="More options"
                >
                  <MoreHorizontal size={18} />
                </button>
              </MenuTrigger>
              <MenuContent align="end" className="w-[260px]">
                <MenuCheckboxItem
                  checked={page.smallText}
                  onCheckedChange={(v) => patch({ smallText: v })}
                  icon={<Type size={15} />}
                >
                  Small text
                </MenuCheckboxItem>
                <MenuCheckboxItem
                  checked={page.fullWidth}
                  onCheckedChange={(v) => patch({ fullWidth: v })}
                  icon={<PanelRight size={15} />}
                >
                  Full width
                </MenuCheckboxItem>
                <MenuCheckboxItem
                  checked={page.locked}
                  onCheckedChange={(v) => patch({ locked: v })}
                  icon={<Lock size={15} />}
                >
                  Lock page
                </MenuCheckboxItem>
                <MenuSeparator />
                <MenuSub>
                  <MenuSubTrigger icon={<Type size={15} />}>Font</MenuSubTrigger>
                  <MenuSubContent>
                    {(["default", "serif", "mono"] as const).map((font) => (
                      <MenuItem key={font} onSelect={() => patch({ font })}>
                        <span
                          className="capitalize"
                          style={{
                            fontFamily: `var(--font-${font === "default" ? "sans" : font})`,
                          }}
                        >
                          {font}
                        </span>
                      </MenuItem>
                    ))}
                  </MenuSubContent>
                </MenuSub>
                <MenuSeparator />
                <MenuItem
                  icon={<Clock size={15} />}
                  onSelect={() => onTogglePanel("history")}
                  shortcut=""
                >
                  Page history
                </MenuItem>
                <MenuSub>
                  <MenuSubTrigger icon={<Download size={15} />}>Export</MenuSubTrigger>
                  <MenuSubContent>
                    <MenuItem
                      onSelect={() => window.open(`/api/pages/${page.id}/export?format=markdown`)}
                    >
                      Markdown
                    </MenuItem>
                    <MenuItem
                      onSelect={() => window.open(`/api/pages/${page.id}/export?format=html`)}
                    >
                      HTML
                    </MenuItem>
                    {page.kind === "database" ? (
                      <MenuItem
                        onSelect={() => window.open(`/api/databases/${page.id}/export.csv`)}
                      >
                        CSV
                      </MenuItem>
                    ) : null}
                    <MenuItem
                      onSelect={() =>
                        window.open(`/api/pages/${page.id}/export?format=markdown&zip=1`)
                      }
                    >
                      Everything (.zip)
                    </MenuItem>
                  </MenuSubContent>
                </MenuSub>
                <MenuItem
                  onSelect={async () => {
                    const copy = await apiPost<{ id: string }>(`/api/pages/${page.id}/duplicate`);
                    window.dispatchEvent(new Event("easel:sidebar-refresh"));
                    router.push(`/${copy.id}`);
                  }}
                >
                  Duplicate
                </MenuItem>
                <MenuItem
                  onSelect={() => {
                    navigator.clipboard.writeText(`${location.origin}/${page.id}`);
                    toast("Link copied");
                  }}
                >
                  Copy link
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon={<Trash2 size={15} />}
                  destructive
                  onSelect={async () => {
                    await apiDelete(`/api/pages/${page.id}`);
                    window.dispatchEvent(new Event("easel:sidebar-refresh"));
                    toast("Moved to Trash");
                    router.push("/");
                  }}
                >
                  Move to Trash
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        ) : null}
      </div>

      {page ? (
        <ShareDialog
          pageId={page.id}
          open={shareOpen}
          onOpenChange={setShareOpen}
          canShare={page.canShare}
        />
      ) : null}
    </header>
  );
}
