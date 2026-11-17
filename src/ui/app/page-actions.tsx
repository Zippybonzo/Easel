"use client";

import { apiDelete, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { workspacePath } from "@/lib/paths";
import {
  ArrowUpRight,
  Copy,
  CornerUpRight,
  Database,
  ExternalLink,
  Grid3X3,
  LayoutTemplate,
  Link2,
  Pencil,
  Plus,
  Star,
  StarOff,
  Trash2,
} from "@/ui/icons";
import { usePathname, useRouter } from "next/navigation";
import { type ReactElement, useMemo, useRef } from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  type ContextMenuTriggerProps,
} from "../context-menu";
import { ContextMenuEntries, MenuEntries } from "../menu-entries";
import { useToast } from "../toast";
import { announceFavorite, isFavoriteId, useIsFavorite } from "./favorites";
import { markLanded } from "./landed";
import { openMoveTo } from "./move-to-host";
import { announceNavigation } from "./nav-intent";
import { useWorkspace } from "./providers";

export type PageRef = {
  id: string;
  title?: string;
  icon?: unknown;
  kind?: "page" | "database" | "base";
  /** Where a plain click goes, when that is not `/<id>`. */
  href?: string;
  parentId?: string | null;
};

export const pageHref = (page: Pick<PageRef, "id" | "href">) => page.href ?? `/${page.id}`;

const absolute = (href: string) => new URL(href, location.origin).href;

/** Tells the sidebar to reload; with a parent id, that parent's loaded children reload too. */
export function refreshSidebar(parentId?: string | null) {
  window.dispatchEvent(new CustomEvent("easel:sidebar-refresh", { detail: { parentId } }));
}

export function useLinkActions() {
  const { toast } = useToast();
  return useMemo(
    () => ({
      openInNewTab(href: string) {
        window.open(href, "_blank", "noopener,noreferrer");
      },
      async copyLink(href: string) {
        try {
          await navigator.clipboard.writeText(absolute(href));
          toast("Link copied");
        } catch {
          toast("The link could not be copied", { tone: "error" });
        }
      },
    }),
    [toast],
  );
}

export function usePageActions() {
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const { workspace } = useWorkspace();
  const links = useLinkActions();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  return useMemo(() => {
    const noun = (page: PageRef) =>
      page.kind === "database" ? "Database" : page.kind === "base" ? "Base" : "Page";

    const restore = async (page: PageRef): Promise<boolean> => {
      try {
        await apiPost(`/api/pages/${page.id}/restore`);
      } catch {
        toast(`Couldn’t restore the ${noun(page).toLowerCase()}`, { tone: "error" });
        return false;
      }
      // It slides back into the tree where it was, with a moment's glow.
      markLanded(page.id, "restored");
      refreshSidebar(page.parentId);
      return true;
    };

    return {
      ...links,
      open(page: PageRef) {
        announceNavigation({
          id: page.id,
          title: page.title ?? "",
          icon: page.icon,
          kind: page.kind,
        });
        router.push(pageHref(page));
      },
      async toggleFavorite(page: PageRef) {
        // Favourites change on the click; the server's answer then confirms or undoes it.
        const was = isFavoriteId(page.id);
        announceFavorite(page, !was);
        try {
          const next = await apiPost<{ favorite: boolean }>(`/api/pages/${page.id}/favorite`);
          if (next.favorite === was) announceFavorite(page, next.favorite);
          toast(next.favorite ? "Added to Favourites" : "Removed from Favourites");
        } catch {
          announceFavorite(page, was);
          toast("Couldn’t update Favourites", { tone: "error" });
          return;
        }
        refreshSidebar();
      },
      async duplicate(page: PageRef) {
        try {
          await apiPost(`/api/pages/${page.id}/duplicate`);
        } catch {
          toast(`Couldn’t duplicate the ${noun(page).toLowerCase()}`, { tone: "error" });
          return;
        }
        refreshSidebar(page.parentId);
        toast(`${noun(page)} duplicated`);
      },
      moveTo(page: PageRef) {
        openMoveTo(page.id);
      },
      async trash(page: PageRef) {
        // The row leaves the sidebar on the click; if the server says no, the reload brings
        // it back.
        window.dispatchEvent(new CustomEvent("easel:page-trashed", { detail: { id: page.id } }));
        try {
          await apiDelete(`/api/pages/${page.id}`);
        } catch {
          refreshSidebar(page.parentId);
          toast("Couldn’t move to Trash", { tone: "error" });
          return;
        }
        refreshSidebar(page.parentId);
        const wasOpen = pathRef.current.startsWith(`/${page.id}`);
        if (wasOpen) router.push(workspacePath(workspace.slug));
        // Undo puts the page back and, if you were reading it, puts you back on it too.
        const undo = async () => {
          if ((await restore(page)) && wasOpen) router.push(pageHref(page));
        };
        toast("Moved to Trash", { action: { label: "Undo", onClick: () => void undo() } });
      },
    };
  }, [links, router, toast, workspace.slug]);
}

export type PageActions = ReturnType<typeof usePageActions>;

export type PageMenuOptions = {
  /** Leave out Open, for rows where a click already opens the page. */
  open?: boolean;
  /** Only the navigation actions: Open, Open in new tab and Copy link. */
  linksOnly?: boolean;
  /** Keyboard hints for the surface's own keys, for example Enter in quick find. */
  shortcuts?: { open?: string; newTab?: string };
  /** Runs after Open or Open in new tab, for surfaces that close themselves once you leave. */
  afterOpen?: () => void;
  onRename?: () => void;
  inside?: { page: () => void; database: () => void; base?: () => void; template?: () => void };
};

export function pageMenuEntries(
  page: PageRef,
  ctx: { actions: PageActions; favorite: boolean; member: boolean },
  { open = true, linksOnly = false, shortcuts, afterOpen, onRename, inside }: PageMenuOptions = {},
): MenuInput[] {
  const { actions, favorite } = ctx;
  const member = ctx.member && !linksOnly;
  const href = pageHref(page);
  const insideEntries: MenuInput[] =
    member && inside
      ? [
          { type: "separator" },
          {
            type: "item",
            label: "New page inside",
            icon: <Plus size={15} />,
            onSelect: inside.page,
          },
          {
            type: "item",
            label: "New database inside",
            icon: <Database size={15} />,
            onSelect: inside.database,
          },
          ...(inside.base
            ? [
                {
                  type: "item" as const,
                  label: "New base inside",
                  icon: <Grid3X3 size={15} />,
                  onSelect: inside.base,
                },
              ]
            : []),
          ...(inside.template
            ? [
                {
                  type: "item" as const,
                  label: "New from template",
                  icon: <LayoutTemplate size={15} />,
                  onSelect: inside.template,
                },
              ]
            : []),
        ]
      : [];
  return [
    open && {
      type: "item",
      label: "Open",
      icon: <ArrowUpRight size={15} />,
      shortcut: shortcuts?.open,
      onSelect: () => {
        actions.open(page);
        afterOpen?.();
      },
    },
    {
      type: "item",
      label: "Open in new tab",
      icon: <ExternalLink size={15} />,
      shortcut: shortcuts?.newTab,
      onSelect: () => {
        actions.openInNewTab(href);
        afterOpen?.();
      },
    },
    { type: "separator" },
    !linksOnly && {
      type: "item",
      label: favorite ? "Remove from Favourites" : "Add to Favourites",
      icon: favorite ? <StarOff size={15} /> : <Star size={15} />,
      onSelect: () => void actions.toggleFavorite(page),
    },
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void actions.copyLink(href),
    },
    member &&
      page.kind !== "base" && {
        type: "item",
        label: "Duplicate",
        icon: <Copy size={15} />,
        onSelect: () => void actions.duplicate(page),
      },
    (member || linksOnly) &&
      onRename && {
        type: "item",
        label: "Rename",
        icon: <Pencil size={15} />,
        onSelect: onRename,
      },
    member && {
      type: "item",
      label: "Move to",
      icon: <CornerUpRight size={15} />,
      onSelect: () => actions.moveTo(page),
    },
    ...insideEntries,
    member && { type: "separator" },
    member && {
      type: "item",
      label: "Move to Trash",
      icon: <Trash2 size={15} />,
      danger: true,
      onSelect: () => void actions.trash(page),
    },
  ];
}

export function PageMenuBody({
  page,
  variant,
  ...options
}: { page: PageRef; variant: "context" | "dropdown" } & PageMenuOptions) {
  const actions = usePageActions();
  const favorite = useIsFavorite(page.id);
  const { user } = useWorkspace();
  const entries = pageMenuEntries(
    page,
    { actions, favorite, member: user.role !== "guest" },
    options,
  );
  return variant === "dropdown" ? (
    <MenuEntries entries={entries} />
  ) : (
    <ContextMenuEntries entries={entries} />
  );
}

/** Right-click menu for anything that stands for one page: a card, a result, a crumb. */
export function PageContextMenu({
  page,
  children,
  native,
  onCloseAutoFocus,
  ...options
}: {
  page: PageRef;
  children: ReactElement;
  native?: ContextMenuTriggerProps["native"];
  onCloseAutoFocus?: (event: Event) => void;
} & PageMenuOptions) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild native={native}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={onCloseAutoFocus}>
        <PageMenuBody page={page} variant="context" {...options} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Right-click menu for a plain destination such as Templates or a settings screen. */
export function LinkContextMenu({
  href,
  children,
  extra,
}: {
  href: string;
  children: ReactElement;
  extra?: MenuInput[];
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <LinkMenuBody href={href} extra={extra} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function LinkMenuBody({ href, extra }: { href: string; extra?: MenuInput[] }) {
  const router = useRouter();
  const actions = useLinkActions();
  return (
    <ContextMenuEntries
      entries={[
        {
          type: "item",
          label: "Open",
          icon: <ArrowUpRight size={15} />,
          onSelect: () => router.push(href),
        },
        {
          type: "item",
          label: "Open in new tab",
          icon: <ExternalLink size={15} />,
          onSelect: () => actions.openInNewTab(href),
        },
        {
          type: "item",
          label: "Copy link",
          icon: <Link2 size={15} />,
          onSelect: () => void actions.copyLink(href),
        },
        ...(extra?.length ? [{ type: "separator" as const }, ...extra] : []),
      ]}
    />
  );
}
