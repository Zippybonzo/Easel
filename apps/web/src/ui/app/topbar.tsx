"use client";

import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { PAGE_STYLE_EVENT, type PageStyle, type PageStyleEventDetail } from "@/lib/page-style-core";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import {
  BarChart3,
  CalendarDays,
  Clock,
  Clock3,
  Copy,
  CornerUpRight,
  Download,
  Grid3X3,
  History,
  Home,
  Inbox,
  LayoutTemplate,
  Link2,
  Lock,
  Menu as MenuIcon,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Share2,
  Star,
  Trash2,
  Type,
} from "@/ui/icons";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactElement, memo, useEffect, useMemo, useRef, useState } from "react";
import { AgentTopbarButton } from "../ai/agent/entry";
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
import { PageTitle } from "../page-title";
import { printPage } from "../print";
import { EditModeMenuItems, SuggestingBadge } from "../suggestions/mode-switch";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useLatch } from "../use-latch";
import { PageBacklinksMenu, PageKnowledgeMenu } from "../wiki/page-menu";
import { ExportMenuItems } from "./export-menu";
import { announceFavorite } from "./favorites";
import { onFirstLine } from "./first-line";
import { announceNavigation } from "./nav-intent";
import { LinkContextMenu, PageContextMenu, usePageActions } from "./page-actions";
import { openPageLayout } from "./page-layout";
import { PageStyleMenu, announcePageStyle } from "./page-style-menu";
import { usePresence, useWorkspace } from "./providers";

const loadShareDialog = () => import("./share-dialog").then((m) => m.ShareDialog);

const ShareDialog = dynamic(loadShareDialog, { ssr: false });

const AnchoredShareDialog = dynamic(loadShareDialog, {
  ssr: false,
  loading: () => (
    <Button size="sm" variant="subtle" className="text-[var(--tb-text)] hover:bg-[var(--tb-hover)]">
      Share
    </Button>
  ),
});

const MoveToDialog = dynamic(() => import("./move-to").then((m) => m.MoveToDialog), {
  ssr: false,
});

const EDITOR_ROOT = ".easel-editor .bn-editor";

function countWords(): number | null {
  const root = document.querySelector<HTMLElement>(EDITOR_ROOT);
  if (!root) return null;
  const text = root.innerText.trim();
  return text ? text.split(/\s+/).length : 0;
}

const SCREEN_GLYPHS: Record<string, ReactElement> = {
  home: <Home size={15} />,
  search: <Search size={15} />,
  inbox: <Inbox size={15} />,
  calendar: <CalendarDays size={15} />,
  updates: <Clock3 size={15} />,
  templates: <LayoutTemplate size={15} />,
  trash: <Trash2 size={15} />,
  bases: <Grid3X3 size={15} />,
  settings: <Settings size={15} />,
};

export type BreadcrumbEntry = {
  id: string;
  title: string;
  /** Shown, muted, when the title is empty. */
  firstLine?: string | null;
  icon?: any;
  kind?: "page" | "database" | "base";
  href?: string;
};

export type PageMeta = {
  id: string;
  title: string;
  firstLine?: string | null;
  icon?: any;
  kind: "page" | "database";
  fullWidth: boolean;
  smallText: boolean;
  font: "default" | "serif" | "mono";
  style: PageStyle;
  locked: boolean;
  hasCover: boolean;
  lastEditedAt: string | null;
  favorite: boolean;
  published: boolean;
  canEdit: boolean;
  canShare: boolean;
  openThreads: number;
};

function CrumbMenu({
  entry,
  onRename,
  children,
}: {
  entry: BreadcrumbEntry;
  onRename?: () => void;
  children: ReactElement;
}) {
  if (entry.href) return <LinkContextMenu href={entry.href}>{children}</LinkContextMenu>;
  return (
    <PageContextMenu
      page={{ id: entry.id, title: entry.title, icon: entry.icon, kind: entry.kind }}
      linksOnly
      onRename={onRename}
    >
      {children}
    </PageContextMenu>
  );
}

const topbarIconClass =
  "easel-hover easel-press easel-tap-target relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--tb-text)] hover:bg-[var(--tb-hover)] data-[state=open]:bg-[var(--tb-hover)]";

function TopbarImpl({
  breadcrumbs,
  page,
  sidebarCollapsed,
  onExpandSidebar,
  onTogglePanel,
  activePanel,
  overCover = false,
  mobile = false,
  onOpenMobileNav,
}: {
  breadcrumbs: BreadcrumbEntry[];
  page: PageMeta | null;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onTogglePanel: (panel: "comments" | "history" | "updates" | "analytics" | null) => void;
  activePanel: "comments" | "history" | "updates" | "analytics" | null;
  overCover?: boolean;
  /** Phone layout: chrome collapses into the hamburger and overflow menu. */
  mobile?: boolean;
  onOpenMobileNav?: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { user, workspace } = useWorkspace();
  const pageActions = usePageActions();
  const presence = usePresence();
  const [favorite, setFavorite] = useState(page?.favorite ?? false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const shareMounted = useLatch(shareOpen);
  const moveMounted = useLatch(moveOpen);
  // "counting" holds the line's place while the count waits for the menu's first paint.
  const [wordCount, setWordCount] = useState<number | "counting" | null>(null);
  const [liveTitle, setLiveTitle] = useState<{ id: string; title: string; at: string } | null>(
    null,
  );

  useEffect(() => setFavorite(page?.favorite ?? false), [page?.favorite, page?.id]);

  // The ⋯ menu's toggles answer the click at once instead of after the server round trip and
  // the refresh behind it; the server's answer then replaces these.
  type Look = Partial<Pick<PageMeta, "smallText" | "fullWidth" | "locked" | "font">>;
  const [look, setLook] = useState<Look>({});
  useEffect(
    () => setLook({}),
    [page?.id, page?.smallText, page?.fullWidth, page?.locked, page?.font],
  );
  const smallText = look.smallText ?? page?.smallText ?? false;
  const fullWidth = look.fullWidth ?? page?.fullWidth ?? false;
  const locked = look.locked ?? page?.locked ?? false;
  const font = look.font ?? page?.font ?? "default";
  // The page's look as last announced (Customize may have changed it since this page loaded).
  const styleRef = useRef(page?.style);
  useEffect(() => {
    styleRef.current = page?.style;
  }, [page?.style]);
  useEffect(() => {
    const onStyle = (e: Event) => {
      const detail = (e as CustomEvent<PageStyleEventDetail>).detail;
      if (detail?.pageId === page?.id) styleRef.current = detail.style;
    };
    window.addEventListener(PAGE_STYLE_EVENT, onStyle);
    return () => window.removeEventListener(PAGE_STYLE_EVENT, onStyle);
  }, [page?.id]);

  const pageId = page?.id;

  useEffect(() => setLiveTitle(null), [pageId]);

  useEffect(() => {
    const onTitle = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: unknown; title?: unknown } | null>).detail;
      if (!detail || typeof detail.id !== "string" || typeof detail.title !== "string") return;
      setLiveTitle({ id: detail.id, title: detail.title, at: new Date().toISOString() });
    };
    window.addEventListener("easel:page-title", onTitle);
    return () => window.removeEventListener("easel:page-title", onTitle);
  }, []);

  // An untitled page's crumb follows its first line as it is typed.
  const [liveLine, setLiveLine] = useState<{ id: string; firstLine: string } | null>(null);
  useEffect(() => setLiveLine(null), [pageId]);
  useEffect(() => onFirstLine((id, firstLine) => setLiveLine({ id, firstLine })), []);

  // Renaming is an edit: "Edited 2 hours ago" turns to "just now" as you type, not after a reload.
  const lastEditedAt =
    liveTitle && liveTitle.id === pageId && liveTitle.title !== page?.title
      ? liveTitle.at
      : (page?.lastEditedAt ?? null);

  const crumbs = useMemo(
    () =>
      liveTitle || liveLine
        ? breadcrumbs.map((entry) => {
            if (entry.href) return entry;
            let next = entry;
            if (liveTitle && entry.id === liveTitle.id) next = { ...next, title: liveTitle.title };
            if (liveLine && entry.id === liveLine.id)
              next = { ...next, firstLine: liveLine.firstLine };
            return next;
          })
        : breadcrumbs,
    [breadcrumbs, liveTitle, liveLine],
  );

  const openCrumb = (entry: BreadcrumbEntry) => {
    if (entry.href || entry.id === pageId) return;
    announceNavigation({ id: entry.id, title: entry.title, icon: entry.icon, kind: entry.kind });
  };

  const onPage = useMemo(
    () => (pageId ? presence.filter((p) => p.pageId === pageId && p.userId !== user.id) : []),
    [presence, pageId, user.id],
  );

  const patch = async (body: Record<string, unknown>) => {
    if (!page) return false;
    try {
      await apiPatch(`/api/pages/${page.id}`, body);
      router.refresh();
      return true;
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not update the page", {
        tone: "error",
      });
      return false;
    }
  };

  const setLookKey = async <K extends keyof Look>(key: K, value: NonNullable<Look[K]>) => {
    if (!page) return false;
    const previous = look[key];
    setLook((l) => ({ ...l, [key]: value }));
    const announce = (v: unknown) => {
      if ((key === "smallText" || key === "fullWidth") && styleRef.current)
        announcePageStyle(page.id, styleRef.current, { [key]: v as boolean });
    };
    announce(value);
    const ok = await patch({ [key]: value });
    if (!ok) {
      setLook((l) => ({ ...l, [key]: previous }));
      announce(previous ?? page[key]);
    }
    return ok;
  };

  const fail = (error: unknown, fallback: string) =>
    toast(error instanceof Error && error.message ? error.message : fallback, { tone: "error" });

  const toggleFavorite = async () => {
    if (!page) return;
    // The star answers the click at once; the server's answer then settles it.
    // The sidebar's Favourites follow along (src/ui/app/favorites.ts).
    const previous = favorite;
    const ref = { id: page.id, title: page.title, icon: page.icon, kind: page.kind };
    setFavorite(!previous);
    announceFavorite(ref, !previous);
    try {
      const next = await apiPost<{ favorite: boolean }>(`/api/pages/${page.id}/favorite`);
      setFavorite(next.favorite);
      if (next.favorite === previous) announceFavorite(ref, next.favorite);
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    } catch (error) {
      setFavorite(previous);
      announceFavorite(ref, previous);
      fail(error, "Could not update Favourites");
    }
  };

  // A phone has room for the current page only; wider screens keep the trail.
  const shown = mobile
    ? crumbs.slice(-1)
    : crumbs.length > 4
      ? [crumbs[0]!, { id: "__ellipsis", title: "…" } as BreadcrumbEntry, ...crumbs.slice(-2)]
      : crumbs;
  const hidden = !mobile && crumbs.length > 4 ? crumbs.slice(1, -2) : [];

  return (
    <header
      data-over-cover={overCover}
      style={{ paddingTop: "var(--safe-top)" }}
      className={cn(
        "sticky top-0 z-20 flex h-[var(--topbar-height)] shrink-0 items-center gap-1 px-2 transition-colors duration-[var(--dur-fade)] sm:px-3",
        overCover
          ? "text-white [--tb-hover:rgba(255,255,255,0.18)] [--tb-text:rgba(255,255,255,0.92)]"
          : "bg-[var(--bg-primary)] [--tb-hover:var(--bg-hover)] [--tb-text:var(--text-secondary)]",
      )}
    >
      {/* Always there, so it fades with the bar's background as you scroll off the cover. */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-[72px] transition-opacity duration-(--dur-fade)",
          overCover ? "opacity-100" : "opacity-0",
        )}
        style={{
          background: "linear-gradient(to bottom, rgba(0,0,0,0.5), rgba(0,0,0,0))",
        }}
        aria-hidden
      />
      <div className="relative flex w-full items-center gap-1">
        {mobile && onOpenMobileNav ? (
          <button
            type="button"
            className={cn(topbarIconClass, "easel-tap-target h-9 w-9")}
            onClick={onOpenMobileNav}
            aria-label="Open navigation"
          >
            <MenuIcon size={20} />
          </button>
        ) : sidebarCollapsed && !mobile ? (
          <Tooltip label="Open sidebar" shortcut="mod+\">
            <button
              type="button"
              className={cn(topbarIconClass, "easel-fade easel-desktop-hide")}
              onClick={onExpandSidebar}
              aria-label="Open sidebar"
            >
              <PanelLeft size={16} />
            </button>
          </Tooltip>
        ) : null}

        <nav
          className="flex min-w-0 flex-1 items-center gap-0.5 text-[14px]"
          aria-label="Breadcrumb"
        >
          {shown.map((entry, i) => (
            <span key={entry.id} className="flex min-w-0 items-center">
              {i > 0 ? <span className="px-1 text-[var(--tb-text)] opacity-50">/</span> : null}
              {entry.id === "__ellipsis" ? (
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Show hidden pages in path"
                      className="easel-hover rounded-[6px] px-1.5 py-1 text-[var(--tb-text)] hover:bg-[var(--tb-hover)]"
                    >
                      …
                    </button>
                  </MenuTrigger>
                  <MenuContent align="start" className="w-[240px]">
                    {hidden.map((crumb) => (
                      <MenuItem
                        key={crumb.id}
                        icon={
                          <PageIcon
                            icon={crumb.icon}
                            size={15}
                            kind={crumb.kind}
                            fallback={false}
                          />
                        }
                        onSelect={() => {
                          openCrumb(crumb);
                          router.push(crumb.href ?? `/${crumb.id}`);
                        }}
                      >
                        <PageTitle
                          title={crumb.title}
                          firstLine={crumb.firstLine}
                          className="truncate"
                        />
                      </MenuItem>
                    ))}
                  </MenuContent>
                </Menu>
              ) : (
                <CrumbMenu
                  entry={entry}
                  onRename={
                    entry.id === pageId && page?.canEdit && !page.locked
                      ? () => window.dispatchEvent(new Event("easel:focus-title"))
                      : undefined
                  }
                >
                  <Link
                    href={entry.href ?? `/${entry.id}`}
                    prefetch={false}
                    onPointerEnter={() => router.prefetch(entry.href ?? `/${entry.id}`)}
                    onFocus={() => router.prefetch(entry.href ?? `/${entry.id}`)}
                    onNavigate={() => openCrumb(entry)}
                    className="easel-hover flex min-w-0 items-center gap-1 rounded-[6px] px-1.5 py-1 text-[var(--tb-text)] hover:bg-[var(--tb-hover)]"
                  >
                    {entry.href && !entry.icon && SCREEN_GLYPHS[entry.id] ? (
                      <span className="shrink-0 text-[var(--tb-text)] opacity-70">
                        {SCREEN_GLYPHS[entry.id]}
                      </span>
                    ) : (
                      <PageIcon icon={entry.icon} size={15} kind={entry.kind} fallback={false} />
                    )}
                    <PageTitle
                      title={entry.title}
                      firstLine={entry.firstLine}
                      max={40}
                      className="max-w-[140px] truncate sm:max-w-[220px]"
                      mutedClassName="opacity-60"
                    />
                  </Link>
                </CrumbMenu>
              )}
            </span>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-0.5">
          {lastEditedAt ? (
            <Tooltip label={`Last edited ${relativeTime(lastEditedAt)}`}>
              <span
                className={cn(
                  "mr-1 hidden px-1 text-[12px] text-[var(--tb-text)] lg:inline",
                  !overCover && "opacity-70",
                )}
                suppressHydrationWarning
              >
                Edited {relativeTime(lastEditedAt)}
              </span>
            </Tooltip>
          ) : null}

          {onPage.length ? (
            // Someone arriving on the page fades in beside the actions rather than popping in.
            <span className="easel-fade flex">
              <AvatarStack
                users={onPage.map((p) => ({ id: p.userId, name: p.name, avatarUrl: p.avatarUrl }))}
                size={22}
              />
            </span>
          ) : null}

          {page?.published ? (
            <span className="hidden rounded-[4px] bg-[var(--accent-bg)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent-text)] sm:inline">
              Published
            </span>
          ) : null}

          <AgentTopbarButton className={topbarIconClass} />

          {page ? (
            // Between two pages the cluster goes with the page that left; it fades back in with
            // the next one rather than popping.
            <div className="easel-fade flex items-center gap-0.5">
              <SuggestingBadge
                key={page.id}
                pageId={page.id}
                canEdit={page.canEdit && !page.locked}
                className="mr-0.5"
              />
              {mobile ? null : (
                <AnchoredShareDialog
                  pageId={page.id}
                  open={shareOpen}
                  onOpenChange={setShareOpen}
                  canShare={page.canShare}
                  anchor={
                    <Button
                      size="sm"
                      variant="subtle"
                      className="text-[var(--tb-text)] hover:bg-[var(--tb-hover)]"
                      data-tour="share"
                    >
                      Share
                    </Button>
                  }
                />
              )}
              <Tooltip label="Comments">
                <button
                  type="button"
                  className={cn(
                    topbarIconClass,
                    "easel-tap-target",
                    activePanel === "comments" && "bg-[var(--tb-hover)]",
                  )}
                  onClick={() => onTogglePanel(activePanel === "comments" ? null : "comments")}
                  aria-label={page.openThreads ? `Comments (${page.openThreads} open)` : "Comments"}
                  aria-pressed={activePanel === "comments"}
                >
                  <MessageSquare size={16} />
                  {page.openThreads ? (
                    <span
                      aria-hidden
                      className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--accent-fill)] px-[3px] text-[9px] font-semibold leading-none tabular-nums text-white"
                    >
                      {page.openThreads > 99 ? "99+" : page.openThreads}
                    </span>
                  ) : null}
                </button>
              </Tooltip>
              {mobile ? null : (
                <>
                  <Tooltip label="Updates and history">
                    <button
                      type="button"
                      className={cn(
                        topbarIconClass,
                        activePanel === "updates" && "bg-[var(--tb-hover)]",
                      )}
                      onClick={() => onTogglePanel(activePanel === "updates" ? null : "updates")}
                      aria-label="Updates"
                      aria-pressed={activePanel === "updates"}
                    >
                      <Clock size={16} />
                    </button>
                  </Tooltip>
                  <Tooltip label={favorite ? "Remove from Favourites" : "Add to Favourites"}>
                    <button
                      type="button"
                      className={topbarIconClass}
                      aria-label={favorite ? "Remove from Favourites" : "Add to Favourites"}
                      aria-pressed={favorite}
                      onClick={toggleFavorite}
                    >
                      <Star
                        size={16}
                        className={cn(
                          "transition-colors",
                          favorite && "fill-[#f5c518] text-[#f5c518]",
                        )}
                      />
                    </button>
                  </Tooltip>
                </>
              )}
              <Menu
                onOpenChange={(open) => {
                  if (!open) return;
                  // Reading the editor's text forces a layout of the whole document, which
                  // would hold up the menu's opening; count once the menu is on screen.
                  if (!document.querySelector(EDITOR_ROOT)) return setWordCount(null);
                  setWordCount("counting");
                  requestAnimationFrame(() => setTimeout(() => setWordCount(countWords()), 0));
                }}
              >
                <MenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(topbarIconClass, "easel-tap-target")}
                    aria-label="More options"
                    data-tour="share-menu"
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </MenuTrigger>
                <MenuContent
                  align="end"
                  className="w-[265px]"
                  // The longest menu in the app: let it use the whole window before it scrolls.
                  style={{ maxHeight: "var(--radix-dropdown-menu-content-available-height)" }}
                >
                  {page.canEdit && !locked ? (
                    <div
                      role="group"
                      aria-label="Font"
                      className="grid grid-cols-3 gap-1 px-1 pb-1 pt-0.5"
                    >
                      {(["default", "serif", "mono"] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => void setLookKey("font", option)}
                          aria-pressed={font === option}
                          className={cn(
                            "easel-hover flex flex-col items-center gap-0.5 rounded-[6px] py-1.5 hover:bg-[var(--bg-hover)]",
                            font === option && "text-[var(--accent)]",
                          )}
                        >
                          <span
                            className="text-[22px] leading-[1.2]"
                            style={{
                              fontFamily: `var(--font-${option === "default" ? "sans" : option})`,
                            }}
                          >
                            Ag
                          </span>
                          <span
                            className={cn(
                              "text-[12px] capitalize",
                              font === option
                                ? "text-[var(--accent)]"
                                : "text-[var(--text-tertiary)]",
                            )}
                          >
                            {option}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <MenuSeparator />
                  <EditModeMenuItems pageId={page.id} canEdit={page.canEdit && !locked} />
                  <MenuItem
                    icon={<Link2 size={15} />}
                    onSelect={() => void pageActions.copyLink(`/${page.id}`)}
                  >
                    Copy link
                  </MenuItem>
                  {mobile ? (
                    <>
                      <MenuItem icon={<Share2 size={15} />} onSelect={() => setShareOpen(true)}>
                        Share
                      </MenuItem>
                      <MenuItem
                        icon={
                          <Star
                            size={15}
                            className={favorite ? "fill-[#f5c518] text-[#f5c518]" : undefined}
                          />
                        }
                        onSelect={toggleFavorite}
                      >
                        {favorite ? "Remove from Favourites" : "Add to Favourites"}
                      </MenuItem>
                    </>
                  ) : null}
                  {page.canEdit ? (
                    <>
                      <MenuItem
                        icon={<Copy size={15} />}
                        onSelect={async () => {
                          try {
                            const copy = await apiPost<{ id: string }>(
                              `/api/pages/${page.id}/duplicate`,
                            );
                            window.dispatchEvent(new Event("easel:sidebar-refresh"));
                            router.push(`/${copy.id}`);
                          } catch (error) {
                            fail(error, "Could not duplicate the page");
                          }
                        }}
                      >
                        Duplicate
                      </MenuItem>
                      {page.canShare ? (
                        <MenuItem
                          icon={<CornerUpRight size={15} />}
                          onSelect={() => setMoveOpen(true)}
                        >
                          Move to
                        </MenuItem>
                      ) : null}
                      <MenuItem
                        icon={<Trash2 size={15} />}
                        destructive
                        onSelect={() =>
                          void pageActions.trash({
                            id: page.id,
                            title: page.title,
                            icon: page.icon,
                            kind: page.kind,
                          })
                        }
                      >
                        Move to Trash
                      </MenuItem>
                    </>
                  ) : null}
                  {page.canEdit ? (
                    <>
                      <MenuSeparator />
                      {/* A locked page keeps its look too, so these wait for the unlock. */}
                      {locked ? null : (
                        <>
                          <MenuCheckboxItem
                            checked={smallText}
                            onCheckedChange={(v) => void setLookKey("smallText", v)}
                            icon={<Type size={15} />}
                          >
                            Small text
                          </MenuCheckboxItem>
                          <MenuCheckboxItem
                            checked={fullWidth}
                            onCheckedChange={(v) => void setLookKey("fullWidth", v)}
                            icon={<PanelRight size={15} />}
                          >
                            Full width
                          </MenuCheckboxItem>
                        </>
                      )}
                      {/* Only full access can lock or unlock; anyone else got an error. */}
                      {page.canShare ? (
                        <MenuCheckboxItem
                          checked={locked}
                          onCheckedChange={async (v) => {
                            if (!(await setLookKey("locked", v))) return;
                            toast(v ? "Page locked" : "Page unlocked", {
                              action: {
                                label: "Undo",
                                onClick: () => void patch({ locked: !v }),
                              },
                            });
                          }}
                          icon={<Lock size={15} />}
                        >
                          Lock page
                        </MenuCheckboxItem>
                      ) : null}
                    </>
                  ) : null}
                  {page.canEdit ? (
                    <>
                      <MenuSeparator />
                      {page.kind === "page" && !locked ? (
                        <>
                          <MenuItem
                            icon={<LayoutTemplate size={15} />}
                            onSelect={() => openPageLayout(page.id)}
                          >
                            Customize page
                          </MenuItem>
                          <PageStyleMenu pageId={page.id} style={page.style} font={page.font} />
                        </>
                      ) : null}
                      <PageBacklinksMenu pageId={page.id} canEdit={page.canEdit} />
                    </>
                  ) : null}
                  <PageKnowledgeMenu pageId={page.id} kind={page.kind} canShare={page.canShare} />
                  <MenuSeparator />
                  {mobile ? (
                    <MenuItem icon={<Clock size={15} />} onSelect={() => onTogglePanel("updates")}>
                      Updates
                    </MenuItem>
                  ) : null}
                  <MenuItem icon={<History size={15} />} onSelect={() => onTogglePanel("history")}>
                    Page history
                  </MenuItem>
                  {user.role === "guest" ? null : (
                    <MenuItem
                      icon={<BarChart3 size={15} />}
                      onSelect={() => onTogglePanel("analytics")}
                    >
                      Page analytics
                    </MenuItem>
                  )}
                  <MenuSeparator />
                  <MenuSub>
                    <MenuSubTrigger icon={<Download size={15} />}>Export</MenuSubTrigger>
                    <MenuSubContent>
                      <ExportMenuItems page={page} onPrint={printPage} />
                    </MenuSubContent>
                  </MenuSub>
                  {wordCount !== null || lastEditedAt ? (
                    <>
                      <MenuSeparator />
                      <div className="px-2 pb-1 pt-0.5 text-[12px] leading-[18px] text-[var(--text-tertiary)]">
                        {wordCount === "counting" ? (
                          <div aria-hidden className="invisible">
                            0 words
                          </div>
                        ) : wordCount !== null ? (
                          <div>
                            {wordCount.toLocaleString()} {wordCount === 1 ? "word" : "words"}
                          </div>
                        ) : null}
                        {lastEditedAt ? (
                          <div suppressHydrationWarning>
                            Last edited {relativeTime(lastEditedAt)}
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </MenuContent>
              </Menu>
            </div>
          ) : null}
        </div>
      </div>
      {page && moveMounted ? (
        <MoveToDialog pageId={page.id} open={moveOpen} onOpenChange={setMoveOpen} />
      ) : null}
      {page && mobile && shareMounted ? (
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

export const Topbar = memo(TopbarImpl);
