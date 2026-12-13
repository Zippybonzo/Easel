"use client";

import { seedDatabase } from "@/database/seed";
import type { DatabaseDTO, RowDTO } from "@/database/types";
import { DatabaseAiBar } from "@/database/ui/ai-bar";
import { oneLine, splitTitlePaste } from "@/editor/paste-lines";
import { cn } from "@/lib/cn";
import { coverImageUrl } from "@/lib/cover-url";
import { api, apiPatch } from "@/lib/fetcher";
import { leadingEmoji } from "@/lib/leading-emoji";
import { useImageReady } from "@/lib/motion";
import {
  DEFAULT_PAGE_STYLE,
  LAYOUT_KEYS,
  PAGE_STYLE_EVENT,
  type PageModule,
  type PageStyle,
  type PageStyleEventDetail,
  compactPageStyle,
  effectiveHeader,
  moduleOn,
  resetKeys,
} from "@/lib/page-style-core";
import { pageTitleText } from "@/lib/page-title";
import { suggestIcon } from "@/lib/suggest-icon";
import { useSuggestionsOf } from "@/suggestions/client";
import { isEmptyDocument } from "@/templates/empty";
import { requestComment } from "@/ui/comments/compose-request";
import {
  ImageMinus,
  ImagePlus,
  Info,
  LayoutTemplate,
  Lock,
  MessageSquarePlus,
  Move,
  Smile,
  SmilePlus,
  Trash2,
} from "@/ui/icons";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../context-menu";
import { CoverPicker, type CoverValue, gradientCss } from "../cover-picker";
import { IconPicker } from "../emoji-picker";
import { ErrorBoundary } from "../error-boundary";
import { type CoverCredit, GRADIENTS } from "../gradients";
import { MailEmailSlot } from "../mail/email-slot";
import { ContextMenuEntries } from "../menu-entries";
import { markOnboardingStep } from "../onboarding/use-onboarding";
import { PageIcon, type PageIconValue } from "../page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { RevealOnReady, SkeletonChain } from "../reveal";
import { DatabaseSkeleton, PageBodySkeleton } from "../skeleton";
import { EmptyPageStarter } from "../templates/empty-starter";
import { useEmptyDocument } from "../templates/use-empty-document";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { PageBacklinks } from "../wiki/page-backlinks";
import { PageExtras } from "../wiki/page-extras";
import { type PageExtras as PageExtrasValue, usePageExtras } from "../wiki/use-page-extras";
import { WikiHome, WikiHomeLink } from "../wiki/wiki-home";
import { useDiscardOnLeave } from "./discard-on-leave";
import { announceFirstLine, editorHasContent, firstLineFromEditor } from "./first-line";
import { latestSaver } from "./latest-saver";
import { clearNavigation, stopEarlyKeys, takeFreshTitle } from "./nav-intent";
import {
  PAGE_ACTIONS_CLASS,
  PAGE_DESCRIPTION_CLASS,
  PAGE_TITLE_TEXT_CLASS,
  PageFrame,
  pageIconPixels,
} from "./page-frame";
import { OPEN_PAGE_LAYOUT_EVENT, PAGE_ICON_BOX_CLASS, rememberPageLayout } from "./page-layout";
import { Byline, SubpagesList, usePageModuleData } from "./page-modules/blocks";
import { PageDiscussion } from "./page-modules/discussion";
import {
  type DocHeading,
  TocInline,
  TocRail,
  useAutoContents,
  useDocumentHeadings,
} from "./page-modules/toc";
import { useWorkspace } from "./providers";
import { useShell } from "./shell";
import { useLockedNudge } from "./use-locked-nudge";

const PageLayoutPanel = dynamic(
  () => import("./page-layout-panel").then((m) => m.PageLayoutPanel),
  { ssr: false },
);

const PageEditor = memo(
  dynamic(() => import("@/editor/editor").then((m) => m.PageEditor), {
    ssr: false,
    // Sits under PageBody's RevealOnReady wireframe; only seen if that gives up waiting.
    loading: () => <PageBodySkeleton />,
  }),
);

const ReadOnlyEditor = memo(
  dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
    ssr: false,
    loading: () => <PageBodySkeleton />,
  }),
);

const DatabaseSurface = memo(
  dynamic(() => import("@/database/database-surface").then((m) => m.DatabaseSurface), {
    ssr: false,
    loading: () => (
      <SkeletonChain>
        <DatabaseSkeleton />
      </SkeletonChain>
    ),
  }),
);

const PropertiesStripStandalone = memo(
  dynamic(() => import("@/database/ui/row-properties").then((m) => m.RowProperties), {
    ssr: false,
    loading: () => <PageBodySkeleton />,
  }),
);

export type PageViewProps = {
  page: {
    id: string;
    title: string;
    description: string;
    icon: PageIconValue;
    cover: CoverValue;
    kind: "page" | "database";
    fullWidth: boolean;
    smallText: boolean;
    font: "default" | "serif" | "mono";
    style: PageStyle;
    locked: boolean;
    databaseId: string | null;
    teamspaceId: string | null;
    /** An email in someone's Mail database: shown as the email, with no body to write in. */
    mailRow?: boolean;
    wiki?: boolean;
    /** The body's first line as last stored: the tab title of an untitled page. */
    firstLine?: string;
    /** The viewer made this page in the last day and it is empty: leaving may discard it. */
    untouched?: boolean;
    lastEditedAt?: string | null;
    lastEditedBy?: string | null;
  };
  document: any[];
  canEdit: boolean;
  /** Full access: the "Locked" label unlocks the page when clicked. */
  canLock?: boolean;
  backlinks: { id: string; title: string; icon_json: string | null }[];
  viewId?: string;
  /** The database's schema, rendered on the server so the client need not fetch it first. */
  database?: DatabaseDTO | null;
  /** A page in a database: its values, rendered on the server with the page. */
  row?: RowDTO | null;
  /** Verification, wiki and backlinks settings, rendered on the server (see `pageExtrasOf`). */
  extras?: PageExtrasValue | null;
};

/** Warms the emoji data before the picker opens, so it never shows a spinner. */
const preloadEmoji = () => void import("@emoji-mart/data").catch(() => {});

const PageAction = forwardRef<
  HTMLButtonElement,
  {
    icon: React.ReactNode;
    children: React.ReactNode;
  } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ icon, children, className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    {...props}
    // On a phone these stay on screen (there is no hover), so they keep their words: a row of
    // bare icons under the title read as a puzzle. The tap target grows to a finger's size.
    className={cn(
      "easel-hover easel-page-action easel-tap-target inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-1.5 text-[14px] active:bg-[var(--bg-active)]",
      className,
    )}
  >
    <span className="flex h-[15px] w-[15px] items-center justify-center">{icon}</span>
    <span>{children}</span>
  </button>
));
PageAction.displayName = "PageAction";

const ownMetaEvents = new WeakSet<Event>();

function emitPageMeta(detail: Record<string, unknown>) {
  const event = new CustomEvent("easel:page-meta", { detail });
  ownMetaEvents.add(event);
  window.dispatchEvent(event);
}

function isBusyElement(element: Element | null): boolean {
  if (!element || element === document.body) return false;
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  return !!element.closest(
    "input, textarea, select, article, [role='dialog'], [role='menu'], [role='listbox']",
  );
}

function caretOnLastLine(el: HTMLTextAreaElement): boolean {
  if (el.selectionStart !== el.selectionEnd) return false;
  const caret = el.selectionEnd;
  if (caret === el.value.length) return true;
  const style = getComputedStyle(el);
  const lineHeight = Number.parseFloat(style.lineHeight);
  if (!lineHeight || el.scrollHeight < lineHeight * 1.5) return true;
  const mirror = document.createElement("div");
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    top: "0",
    left: "-9999px",
    width: `${el.clientWidth}px`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
  });
  const marker = document.createElement("span");
  mirror.textContent = el.value.slice(0, caret);
  mirror.appendChild(marker);
  mirror.appendChild(document.createTextNode(el.value.slice(caret)));
  document.body.appendChild(mirror);
  const last = marker.offsetTop + lineHeight * 1.5 > mirror.scrollHeight;
  mirror.remove();
  return last;
}

/** Puts text in at a field's caret the way typing does, so the field's own undo takes it back. */
function insertAtCaret(el: HTMLTextAreaElement, text: string, fallback: (value: string) => void) {
  if (document.activeElement === el && document.execCommand?.("insertText", false, text)) return;
  fallback(el.value.slice(0, el.selectionStart) + text + el.value.slice(el.selectionEnd));
}

type PageBodyProps = {
  page: PageViewProps["page"];
  document: any[];
  canEdit: boolean;
  backlinks: PageViewProps["backlinks"];
  viewId?: string;
  extras?: PageExtrasValue | null;
  showStarter: boolean;
  editorRef: React.RefObject<HTMLDivElement | null>;
  style: PageStyle;
  headings: DocHeading[];
  row?: RowDTO | null;
};

const PageBody = memo(function PageBody({
  page,
  document: initialDocument,
  canEdit,
  backlinks,
  viewId,
  extras: extrasSeed,
  showStarter,
  editorRef,
  style,
  headings,
  row,
}: PageBodyProps) {
  const { user } = useWorkspace();
  // The editor mounts behind a page-shaped wireframe, which wipes away once it has content.
  const [readyPage, setReadyPage] = useState<string | null>(null);
  const pageId = page.id;
  const onEditorReady = useCallback(() => setReadyPage(pageId), [pageId]);
  const editorUser = useMemo(
    () => ({ id: user.id, name: user.name, color: user.color, avatarUrl: user.avatarUrl }),
    [user.id, user.name, user.color, user.avatarUrl],
  );
  const isPage = page.kind === "page";
  const on = (id: PageModule) => isPage && moduleOn(style, id);
  // Someone who may suggest gets the live editor too (read-only until they suggest), so their
  // suggestions, and everyone else's, are drawn on the page as it is now.
  const { payload: suggestionPayload } = useSuggestionsOf(canEdit ? null : page.id);
  const liveEditor = !page.locked && (canEdit || !!suggestionPayload?.rights.suggest);
  const { extras } = usePageExtras(
    page.id,
    extrasSeed ? { pageId: page.id, extras: extrasSeed } : undefined,
  );
  const tocOn = on("toc");
  const moduleData = usePageModuleData(page.id, {
    byline: on("byline"),
    subpages: on("subpages"),
  });
  const propertiesInPanel = !!page.databaseId && style.propertiesPlacement === "panel";
  const showProperties = !!page.databaseId && (!isPage || moduleOn(style, "properties"));
  const rowLayoutInline = showProperties && !propertiesInPanel;
  // A wiki opens on its home (notes and pages); a view's own link opens the table.
  const wikiHome = page.kind === "database" && !!page.wiki && !viewId;

  const properties = page.databaseId ? (
    <ErrorBoundary label="Properties" resetKey={page.id}>
      <PropertiesStripStandalone
        pageId={page.id}
        databaseId={page.databaseId}
        readOnly={!canEdit}
        initialRow={row}
      />
    </ErrorBoundary>
  ) : null;

  const content = (
    <>
      {page.databaseId ? (
        <MailEmailSlot pageId={page.id} databaseId={page.databaseId} mailRow={page.mailRow} />
      ) : null}
      {showStarter ? <EmptyPageStarter pageId={page.id} title={page.title} /> : null}
      {(() => {
        // An email's page is the email: no body to type notes into (comments are for that).
        const body = page.mailRow ? null : page.kind !== "database" || page.wiki ? (
          liveEditor ? (
            <div ref={editorRef} data-tour="slash">
              <RevealOnReady
                key={page.id}
                ready={readyPage === page.id}
                skeleton={<PageBodySkeleton />}
                maxCoverMs={6000}
              >
                <PageEditor
                  key={page.id}
                  pageId={page.id}
                  user={editorUser}
                  initialContent={initialDocument}
                  editable={canEdit}
                  font={page.font}
                  smallText={page.smallText}
                  teamspaceId={page.teamspaceId}
                  onShown={onEditorReady}
                  edited={{ at: page.lastEditedAt ?? null, by: page.lastEditedBy ?? null }}
                  aiDock
                />
              </RevealOnReady>
            </div>
          ) : (
            <ReadOnlyEditor
              key={page.id}
              content={initialDocument}
              font={page.font}
              smallText={page.smallText}
            />
          )
        ) : null;
        // A wiki's home: its notes beside the list of its pages, with no table under them.
        if (wikiHome)
          return (
            <WikiHome wikiId={page.id} canEdit={canEdit && !page.locked}>
              {body}
            </WikiHome>
          );
        // Inline, the database's row layout arranges the properties around the page body.
        return rowLayoutInline && page.databaseId ? (
          <ErrorBoundary label="Properties" resetKey={page.id}>
            <PropertiesStripStandalone
              pageId={page.id}
              databaseId={page.databaseId}
              readOnly={!canEdit}
              initialRow={row}
            >
              {body}
            </PropertiesStripStandalone>
          </ErrorBoundary>
        ) : (
          body
        );
      })()}
      {page.kind === "database" && !wikiHome ? (
        <div className={page.wiki ? "mt-6" : undefined}>
          {page.wiki ? <WikiHomeLink wikiId={page.id} /> : null}
          <ErrorBoundary label="Database" resetKey={`${page.id}:${viewId ?? ""}`}>
            <DatabaseSurface
              databaseId={page.id}
              initialViewId={viewId}
              readOnly={!canEdit}
              ownerBlockId={null}
            />
          </ErrorBoundary>
          {canEdit && !page.locked && !page.wiki ? <DatabaseAiBar databaseId={page.id} /> : null}
        </div>
      ) : null}
    </>
  );

  const badgesOn = !isPage || moduleOn(style, "verification");
  const modules = isPage ? style.modules : DEFAULT_PAGE_STYLE.modules;

  const render = (id: PageModule) => {
    switch (id) {
      case "verification":
        return badgesOn ? (
          <ErrorBoundary key={id} label="Page details" compact resetKey={page.id}>
            <PageExtras pageId={page.id} backlinks={[]} seed={extrasSeed} />
          </ErrorBoundary>
        ) : null;
      case "backlinks":
        return <PageBacklinks key={id} links={backlinks} mode={extras.backlinksMode} />;
      case "properties":
        // Inline properties are placed by the row layout inside the content module.
        return null;
      case "discussion":
        // An email's page is the email: no discussion thread under it.
        return on("discussion") && !page.mailRow ? (
          <ErrorBoundary key={id} label="Comments" compact resetKey={page.id}>
            <PageDiscussion pageId={page.id} canComment={canEdit} />
          </ErrorBoundary>
        ) : null;
      case "toc":
        return tocOn && style.tocMode === "inline" ? (
          <TocInline key={id} headings={headings} editable={canEdit} />
        ) : null;
      case "subpages":
        return on("subpages") ? (
          <SubpagesList
            key={id}
            items={moduleData?.subpages ?? []}
            loading={!moduleData}
            view={style.subpagesView}
            emptyHint={canEdit ? "Pages you add inside this one show up here" : null}
          />
        ) : null;
      case "byline":
        return on("byline") ? (
          <Byline key={id} data={moduleData?.byline} loading={!moduleData} />
        ) : null;
      case "content":
        return <div key={id}>{content}</div>;
    }
  };

  const stack = (
    <>
      {badgesOn ? null : (
        <ErrorBoundary label="Page details" compact resetKey={page.id}>
          <PageExtras pageId={page.id} backlinks={[]} badges={false} seed={extrasSeed} />
        </ErrorBoundary>
      )}
      {modules.map((m) => render(m.id))}
    </>
  );

  if (!propertiesInPanel || !showProperties) return stack;
  return (
    <div className="easel-page-details">
      <aside aria-label="Properties">{properties}</aside>
      <div className="min-w-0">{stack}</div>
    </div>
  );
});

export function PageView({
  page,
  document: initialDocument,
  canEdit,
  canLock = false,
  backlinks,
  viewId,
  database,
  row,
  extras,
}: PageViewProps) {
  // Before the database surface (a lazy chunk) can mount, and idempotent per payload.
  if (database) seedDatabase(database);
  const { toast } = useToast();
  const router = useRouter();
  const { openPanel } = useShell();
  const [title, setTitle] = useState(page.title);
  const [description, setDescription] = useState(page.description);
  const [showDescription, setShowDescription] = useState(!!page.description);
  const [icon, setIcon] = useState<PageIconValue>(page.icon);
  const [cover, setCover] = useState<CoverValue>(page.cover);
  const [repositioning, setRepositioning] = useState(false);
  const [coverMenuOpen, setCoverMenuOpen] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  // Set when "Add icon" conjures one, so only that icon arrives with the .easel-conjure entrance.
  const [conjured, setConjured] = useState(false);
  const iconButtonRef = useRef<HTMLButtonElement | null>(null);
  const pickerRequested = useRef(false);
  const [draftPosition, setDraftPosition] = useState<number | null>(null);
  const [style, setStyle] = useState<PageStyle>(page.style);
  const [fullWidth, setFullWidth] = useState(page.fullWidth);
  const [smallText, setSmallText] = useState(page.smallText);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const articleRef = useRef<HTMLElement | null>(null);
  // A database's row layout can make all of its pages full width.
  const [layoutWide, setLayoutWide] = useState<string | null>(null);
  useEffect(() => {
    const onLayout = (e: Event) => {
      const { pageId, fullWidth } = (e as CustomEvent<{ pageId: string; fullWidth: boolean }>)
        .detail;
      if (pageId === page.id) setLayoutWide(fullWidth ? pageId : null);
    };
    window.addEventListener("easel:row-layout", onLayout);
    return () => window.removeEventListener("easel:row-layout", onLayout);
  }, [page.id]);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const coverRef = useRef<HTMLDivElement | null>(null);
  const coverSize = useRef<{ width: number; height: number } | null>(null);
  const columnRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const showStarter = useEmptyDocument(
    page.id,
    isEmptyDocument(initialDocument),
    canEdit && !page.locked && page.kind === "page" && !page.databaseId,
    editorRef,
  );

  useEffect(() => {
    setTitle(page.title);
    setDescription(page.description);
    setShowDescription(!!page.description);
    setIcon(page.icon);
    setCover(page.cover);
    setRepositioning(false);
    setCoverMenuOpen(false);
    setDraftPosition(null);
  }, [page.id, page.title, page.description, page.icon, page.cover]);

  const autosize = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  useEffect(() => autosize(titleRef.current), [title]);

  const editable = canEdit && !page.locked;
  const lockedRef = useRef<HTMLElement | null>(null);
  useLockedNudge(page.locked, articleRef, lockedRef);

  // Locked or unlocked from another tab or by someone else: refresh so the header follows.
  useEffect(() => {
    const onLockChanged = (e: Event) => {
      if ((e as CustomEvent<{ pageId?: string }>).detail?.pageId === page.id) router.refresh();
    };
    window.addEventListener("easel:lock-changed", onLockChanged);
    return () => window.removeEventListener("easel:lock-changed", onLockChanged);
  }, [page.id, router]);
  /** Lock covers the page itself: title, description, icon, cover and look as well as the body. */
  const dressable = editable;
  const hasEditor = page.kind !== "database" || !!page.wiki;

  // Anything put into the page during this visit (even if cleared again) means it was used:
  // leaving it then never asks for it to be discarded. See ./discard-on-leave.ts.
  const touchedRef = useRef(false);
  const firstLineRef = useRef(page.firstLine ?? "");
  // A leading emoji moves to the icon at most once per visit (see commitLeadingEmoji).
  const movedEmojiRef = useRef(false);
  const composingRef = useRef(false);
  const commitEmojiRef = useRef<() => void>(() => {});
  useEffect(() => {
    touchedRef.current = false;
    firstLineRef.current = page.firstLine ?? "";
    movedEmojiRef.current = false;
  }, [page.id]);

  const showTitle = useCallback(
    (next: string) => {
      document.title = `${pageTitleText(next, firstLineRef.current)} · Easel`;
      window.dispatchEvent(
        new CustomEvent("easel:page-title", { detail: { id: page.id, title: next } }),
      );
    },
    [page.id],
  );

  useEffect(() => {
    // A page just made may have had its title typed already, into the stand-in shown while the
    // server made it (PendingPage): carry on from there, caret and all. After the reset of
    // `touchedRef` above, so that typing counts as use.
    const typed = takeFreshTitle(page.id);
    if (typed) stopEarlyKeys();
    clearNavigation(page.id);
    const el = titleRef.current;
    if (!el || !editable || page.title || !isEmptyDocument(initialDocument)) return;
    const active = document.activeElement;
    if (!active?.closest("[data-fresh-title]") && isBusyElement(active)) return;
    if (typed?.text) {
      el.value = typed.text;
      setTitle(typed.text);
      saveTitle(typed.text);
      showTitle(typed.text);
      autosize(el);
    }
    el.focus({ preventScroll: true });
    const caret = Math.min(typed?.caret ?? el.value.length, el.value.length);
    el.setSelectionRange(caret, caret);
  }, [page.id]);

  useEffect(() => {
    const onMeta = (event: Event) => {
      if (ownMetaEvents.has(event)) return;
      const detail = (event as CustomEvent<{ id?: unknown; title?: unknown } | null>).detail;
      if (!detail || detail.id !== page.id) return;
      if ("icon" in detail) setIcon((detail as { icon: PageIconValue }).icon ?? null);
      if (typeof detail.title !== "string") return;
      if (document.activeElement === titleRef.current) return;
      setTitle(detail.title);
      showTitle(detail.title);
    };
    window.addEventListener("easel:page-meta", onMeta);
    return () => window.removeEventListener("easel:page-meta", onMeta);
  }, [page.id, showTitle]);

  useEffect(() => {
    if (!editable) return;
    const focusTitle = () => {
      const el = titleRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    };
    window.addEventListener("easel:focus-title", focusTitle);
    return () => window.removeEventListener("easel:focus-title", focusTitle);
  }, [editable]);

  useEffect(() => setStyle(page.style), [page.id, JSON.stringify(page.style)]);
  useEffect(() => setFullWidth(page.fullWidth), [page.id, page.fullWidth]);
  useEffect(() => setSmallText(page.smallText), [page.id, page.smallText]);
  useEffect(() => setLayoutOpen(false), [page.id]);

  useEffect(() => {
    const onStyle = (e: Event) => {
      const detail = (e as CustomEvent<PageStyleEventDetail>).detail;
      if (detail?.pageId !== page.id) return;
      setStyle(detail.style);
      if (detail.fullWidth !== undefined) setFullWidth(detail.fullWidth);
      if (detail.smallText !== undefined) setSmallText(detail.smallText);
    };
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ pageId?: string }>).detail;
      if (detail?.pageId !== page.id) return;
      openPanel(null);
      setLayoutOpen(true);
    };
    window.addEventListener(PAGE_STYLE_EVENT, onStyle);
    window.addEventListener(OPEN_PAGE_LAYOUT_EVENT, onOpen);
    return () => {
      window.removeEventListener(PAGE_STYLE_EVENT, onStyle);
      window.removeEventListener(OPEN_PAGE_LAYOUT_EVENT, onOpen);
    };
  }, [page.id]);

  useEffect(() => {
    if (location.hash.startsWith("#comment-")) openPanel("comments");
  }, [page.id]);
  useEffect(() => autosize(descriptionRef.current), [description, showDescription]);

  useEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    let width = column.clientWidth;
    const fit = () => {
      autosize(titleRef.current);
      autosize(descriptionRef.current);
    };
    const observer = new ResizeObserver(() => {
      if (column.clientWidth === width) return;
      width = column.clientWidth;
      fit();
    });
    observer.observe(column);
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, []);

  // Title and description save as you type, in order, and whatever is still waiting goes out
  // when you leave the page or close the tab, so the last few keystrokes are never dropped.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const titleSaver = useMemo(
    () =>
      latestSaver<string>(
        async (next, { keepalive }) => {
          await api(`/api/pages/${page.id}`, { method: "PATCH", json: { title: next }, keepalive });
          emitPageMeta({ id: page.id, title: next });
          // A save with the input out of focus is a commit too; while it has focus, blur is.
          if (!keepalive && document.activeElement !== titleRef.current) commitEmojiRef.current();
        },
        500,
        () => toastRef.current("Couldn’t save the title", { tone: "error" }),
      ),
    [page.id],
  );
  const descriptionSaver = useMemo(
    () =>
      latestSaver<string>(
        (next, { keepalive }) =>
          api(`/api/pages/${page.id}`, {
            method: "PATCH",
            json: { description: next },
            keepalive,
          }),
        500,
        () => toastRef.current("Couldn’t save the description", { tone: "error" }),
      ),
    [page.id],
  );
  useEffect(() => {
    const onHide = () => {
      void titleSaver.flush(true);
      void descriptionSaver.flush(true);
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void titleSaver.flush();
      void descriptionSaver.flush();
    };
  }, [titleSaver, descriptionSaver]);
  const saveTitle = (next: string) => {
    touchedRef.current = true;
    titleSaver.set(next);
  };
  const saveDescription = (next: string) => {
    touchedRef.current = true;
    descriptionSaver.set(next);
  };
  useDiscardOnLeave(
    page.id,
    !!page.untouched && editable && page.kind === "page" && !page.databaseId,
    () => touchedRef.current,
    () => Promise.all([titleSaver.flush(), descriptionSaver.flush()]),
  );

  // An untitled page is named by its first line (muted) in the sidebar, breadcrumbs and tab
  // title; this keeps them in step as the body is typed. Typing in the body also counts as use.
  useEffect(() => {
    const root = editorRef.current;
    if (!root || !hasEditor) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      timer = null;
      // Nothing to read until the editor has drawn the document (a skeleton has no blocks).
      if (!root.querySelector(".bn-editor [data-content-type]")) return;
      if (editorHasContent(root)) touchedRef.current = true;
      const line = firstLineFromEditor(root);
      if (line === firstLineRef.current) return;
      firstLineRef.current = line;
      announceFirstLine(page.id, line);
      const typed = titleRef.current?.value ?? "";
      if (!typed.trim()) document.title = `${pageTitleText(typed, line)} · Easel`;
    };
    const schedule = () => {
      if (!timer) timer = setTimeout(read, 300);
    };
    const used = () => {
      touchedRef.current = true;
    };
    const observer = new MutationObserver(schedule);
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    root.addEventListener("beforeinput", used);
    root.addEventListener("paste", used);
    root.addEventListener("drop", used);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
      root.removeEventListener("beforeinput", used);
      root.removeEventListener("paste", used);
      root.removeEventListener("drop", used);
    };
  }, [page.id, hasEditor]);

  /** Unlocking from the "Locked" label says so, and Undo locks the page again. */
  const setLocked = async (locked: boolean) => {
    try {
      await apiPatch(`/api/pages/${page.id}`, { locked });
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not save the change", {
        tone: "error",
      });
      return;
    }
    router.refresh();
    if (!locked)
      toast("Page unlocked", {
        action: { label: "Undo", onClick: () => void setLocked(true) },
      });
  };

  const patch = async (body: Record<string, unknown>) => {
    if (body.icon || body.cover) touchedRef.current = true;
    try {
      await apiPatch(`/api/pages/${page.id}`, body);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not save the change", {
        tone: "error",
      });
      return;
    }
    if ("icon" in body) emitPageMeta({ id: page.id, icon: body.icon ?? null });
    if (body.icon) markOnboardingStep("icon");
    // The top bar turns clear over a cover. Gaining or losing one refreshes the chrome, so the bar
    // doesn't hide the top of a new cover, or keep white text over a page that no longer has one.
    if ("cover" in body && !body.cover !== !cover) router.refresh();
  };

  // Like Notion: "Add icon" and "Add cover" fill in at once, and clicking what appeared changes
  // it. The icon follows the title when the title says what the page is for.
  const conjureIcon = () => {
    const next: PageIconValue = { type: "emoji", emoji: suggestIcon(title) };
    setConjured(true);
    setIcon(next);
    requestAnimationFrame(() => iconButtonRef.current?.focus({ preventScroll: true }));
    void patch({ icon: next });
  };
  const conjureCover = () => {
    const gradient = GRADIENTS[Math.floor(Math.random() * GRADIENTS.length)]!;
    const next = { type: "gradient", id: gradient.id, position: 50 } as CoverValue;
    setCover(next);
    void patch({ cover: next });
  };

  // Undo puts the emoji back at the start of the title as it is now, so edits made since the move
  // survive. The toast's closure is from the move, so the live textarea is read, not `title`.
  const undoLeadingEmoji = (emoji: string) => {
    const current = titleRef.current?.value ?? title;
    const restored = current.trim() ? `${emoji} ${current}` : emoji;
    setIcon(null);
    setTitle(restored);
    saveTitle(restored);
    showTitle(restored);
    void patch({ icon: null });
  };
  // "🚀 Launch plan" on a page with no icon: the emoji becomes the icon and leaves the title.
  // Once per visit, and only when the title is committed (blur, or a save with focus elsewhere),
  // never mid-composition and never on a read-only page.
  const commitLeadingEmoji = () => {
    const el = titleRef.current;
    if (!el || !editable || icon || movedEmojiRef.current || composingRef.current) return;
    const split = leadingEmoji(el.value);
    if (!split) return;
    movedEmojiRef.current = true;
    const nextIcon: PageIconValue = { type: "emoji", emoji: split.emoji };
    setIcon(nextIcon);
    setTitle(split.rest);
    saveTitle(split.rest);
    showTitle(split.rest);
    void patch({ icon: nextIcon });
    toast(`Moved ${split.emoji} to the page icon`, {
      action: { label: "Undo", onClick: () => undoLeadingEmoji(split.emoji) },
    });
  };
  commitEmojiRef.current = commitLeadingEmoji;

  const position = draftPosition ?? cover?.position ?? 50;
  const coverImage = coverImageUrl(cover);

  useEffect(() => {
    coverSize.current = null;
    if (!repositioning || !coverImage) return;
    const image = new Image();
    image.onload = () => {
      coverSize.current = { width: image.naturalWidth, height: image.naturalHeight };
    };
    image.src = coverImage;
    return () => {
      image.onload = null;
    };
  }, [repositioning, coverImage]);

  useEffect(() => {
    if (!repositioning) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setRepositioning(false);
      setDraftPosition(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [repositioning]);

  const startReposition = (e: React.PointerEvent) => {
    if (!repositioning || !cover || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest("button, a")) return;
    const element = coverRef.current;
    if (!element) return;
    const travel = coverTravel(element, coverSize.current);
    if (travel < 1) return;
    e.preventDefault();
    element.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startPosition = position;
    let latest = startPosition;

    const move = (ev: PointerEvent) => {
      const delta = ((ev.clientY - startY) / travel) * 100;
      latest = Math.min(100, Math.max(0, startPosition - delta));
      element.style.setProperty("--cover-position", `${latest}%`);
    };
    const up = () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
      if (latest !== startPosition) setDraftPosition(latest);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
  };

  const credit = cover?.type === "external" ? cover.credit : undefined;

  const coverReady = useImageReady(coverImage);
  const coverStyle = {
    ...(cover?.type === "gradient"
      ? { background: gradientCss(cover.id) }
      : coverImage
        ? { "--cover-image": `url(${coverImage})` }
        : {}),
    "--cover-position": `${position}%`,
  } as unknown as React.CSSProperties;

  const titleFont = style.headingFont === "default" ? page.font : style.headingFont;
  const fontFamily =
    titleFont === "serif"
      ? "var(--font-serif)"
      : titleFont === "mono"
        ? "var(--font-mono)"
        : titleFont === "sans"
          ? "var(--font-sans)"
          : undefined;

  const isPage = page.kind === "page";
  const frameStyle = useMemo(
    () => (isPage ? style : resetKeys(style, LAYOUT_KEYS)),
    [isPage, style],
  );
  const showCover = !!cover && !frameStyle.coverHidden;
  const header = effectiveHeader(frameStyle, showCover);
  const descriptionShown = showDescription && !frameStyle.descriptionHidden;
  const tocOn = isPage && moduleOn(frameStyle, "toc");
  // Off by default, the contents still shows by itself on a page long enough to want it,
  // unless the person turned it off here. See src/lib/contents-rail.ts.
  const tocAutoAllowed = isPage && !tocOn && !frameStyle.tocAutoOff && hasEditor;
  const headings = useDocumentHeadings(articleRef, tocOn || tocAutoAllowed);
  const tocAuto = useAutoContents(articleRef, headings.length, tocAutoAllowed);
  const hideAutoContents = () => {
    const apply = (tocAutoOff: boolean) => {
      const next = { ...style, tocAutoOff };
      window.dispatchEvent(
        new CustomEvent<PageStyleEventDetail>(PAGE_STYLE_EVENT, {
          detail: { pageId: page.id, style: next },
        }),
      );
      void patch({ style: compactPageStyle(next) });
    };
    apply(true);
    toast("Contents hidden on this page", {
      action: { label: "Undo", onClick: () => apply(false) },
    });
  };
  const livePage = useMemo(() => ({ ...page, fullWidth, smallText }), [page, fullWidth, smallText]);

  useEffect(() => {
    if (!isPage) return;
    rememberPageLayout(page.id, {
      style,
      cover,
      hasDescription: !!description,
      fullWidth,
    });
  }, [page.id, isPage, style, cover, !!description, fullWidth]);

  const keepFocusForPicker = (event: Event) => {
    if (!pickerRequested.current) return;
    pickerRequested.current = false;
    event.preventDefault();
  };
  const openPicker = (open: () => void) => {
    pickerRequested.current = true;
    open();
  };

  const openDescription = () => {
    setShowDescription(true);
    requestAnimationFrame(() => descriptionRef.current?.focus());
  };

  const coverElement = cover ? (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={!dressable || repositioning}>
        <div
          ref={coverRef}
          onPointerDown={startReposition}
          data-ready={coverReady}
          className={cn(
            "easel-page-cover easel-cover-bg group relative w-full",
            repositioning ? "cursor-grab touch-none active:cursor-grabbing" : null,
          )}
          style={coverStyle}
        >
          {repositioning ? (
            <div className="easel-fade pointer-events-none absolute inset-x-0 top-1/2 z-[2] -translate-y-1/2 text-center text-[13px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
              Drag image to reposition
            </div>
          ) : null}
          {dressable || credit ? (
            <div
              className="easel-cover-controls absolute bottom-3 right-0 z-[2] flex flex-wrap items-center justify-end gap-1 px-[var(--editor-gutter)] opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 data-[active=true]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              data-active={repositioning || coverMenuOpen}
            >
              {repositioning ? (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    className="bg-[var(--bg-primary)]"
                    onClick={() => {
                      setRepositioning(false);
                      setDraftPosition(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={async () => {
                      const next = { ...cover, position } as CoverValue;
                      setRepositioning(false);
                      setDraftPosition(null);
                      setCover(next);
                      await patch({ cover: next });
                    }}
                  >
                    Save position
                  </Button>
                </>
              ) : (
                <>
                  {credit ? <CoverCreditLink credit={credit} /> : null}
                  {dressable ? (
                    <>
                      <Popover open={coverMenuOpen} onOpenChange={setCoverMenuOpen}>
                        <PopoverTrigger asChild>
                          <Button size="xs" variant="outline" className="bg-[var(--bg-primary)]">
                            Change cover
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end">
                          <CoverPicker
                            onChange={async (next) => {
                              setCover(next);
                              await patch({ cover: next });
                            }}
                            onRemove={async () => {
                              setCover(null);
                              await patch({ cover: null });
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                      {coverImage ? (
                        <Button
                          size="xs"
                          variant="outline"
                          className="bg-[var(--bg-primary)]"
                          onClick={() => setRepositioning(true)}
                        >
                          Reposition
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={keepFocusForPicker}>
        <ContextMenuEntries
          entries={[
            {
              type: "item",
              label: "Change cover",
              icon: <ImagePlus size={15} />,
              onSelect: () => openPicker(() => setCoverMenuOpen(true)),
            },
            !!coverImage && {
              type: "item",
              label: "Reposition",
              icon: <Move size={15} />,
              onSelect: () => setRepositioning(true),
            },
            { type: "separator" },
            {
              type: "item",
              label: "Remove cover",
              icon: <ImageMinus size={15} />,
              danger: true,
              onSelect: async () => {
                setCover(null);
                await patch({ cover: null });
              },
            },
          ]}
        />
      </ContextMenuContent>
    </ContextMenu>
  ) : null;

  const iconElement = icon ? (
    <Popover open={iconPickerOpen} onOpenChange={setIconPickerOpen}>
      <ContextMenu>
        <ContextMenuTrigger asChild disabled={!dressable}>
          <PopoverTrigger asChild disabled={!dressable}>
            <button
              ref={iconButtonRef}
              type="button"
              className={cn(
                "easel-hover rounded-[8px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
                PAGE_ICON_BOX_CLASS,
                conjured && "easel-conjure",
              )}
              aria-label="Change page icon"
              data-tour="icon"
              onPointerEnter={preloadEmoji}
              onFocus={preloadEmoji}
            >
              <PageIcon icon={icon} size={pageIconPixels(frameStyle)} kind={page.kind} />
            </button>
          </PopoverTrigger>
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={keepFocusForPicker}>
          <ContextMenuEntries
            entries={[
              {
                type: "item",
                label: "Change icon",
                icon: <SmilePlus size={15} />,
                onSelect: () => openPicker(() => setIconPickerOpen(true)),
              },
              !cover && {
                type: "item",
                label: "Add cover",
                icon: <ImagePlus size={15} />,
                onSelect: conjureCover,
              },
              { type: "separator" },
              {
                type: "item",
                label: "Remove icon",
                icon: <Trash2 size={15} />,
                danger: true,
                onSelect: async () => {
                  setIcon(null);
                  await patch({ icon: null });
                },
              },
            ]}
          />
        </ContextMenuContent>
      </ContextMenu>
      <PopoverContent>
        <IconPicker
          value={icon}
          onChange={async (next) => {
            setIcon(next);
            await patch({ icon: next });
          }}
          onRemove={async () => {
            setIcon(null);
            await patch({ icon: null });
          }}
        />
      </PopoverContent>
    </Popover>
  ) : null;

  const actions = (
    <div className={PAGE_ACTIONS_CLASS}>
      {canEdit ? (
        <div className="-ml-1.5 flex flex-wrap items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/page:opacity-100 has-[[data-state=open]]:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(pointer:coarse)]:opacity-100">
          {dressable && !icon && header !== "minimal" ? (
            <PageAction icon={<Smile size={15} />} data-tour="icon" onClick={conjureIcon}>
              Add icon
            </PageAction>
          ) : null}
          {dressable && !cover ? (
            <PageAction icon={<ImagePlus size={15} />} onClick={conjureCover}>
              Add cover
            </PageAction>
          ) : null}
          {dressable && !showDescription && !frameStyle.descriptionHidden ? (
            <PageAction icon={<Info size={15} />} onClick={openDescription}>
              Add description
            </PageAction>
          ) : null}
          {page.mailRow ? null : (
            <PageAction
              icon={<MessageSquarePlus size={15} />}
              // Phones have Comments in the top bar; here it only crowded the title.
              className="max-sm:hidden"
              onClick={() => {
                openPanel("comments");
                requestComment({ kind: "compose", pageId: page.id, blockId: null, quote: "" });
              }}
            >
              Add comment
            </PageAction>
          )}
          {dressable && isPage ? (
            <PageAction
              icon={<LayoutTemplate size={15} />}
              className="max-sm:hidden"
              aria-expanded={layoutOpen}
              onClick={() => {
                openPanel(null);
                setLayoutOpen(true);
              }}
            >
              Customize
            </PageAction>
          ) : null}
        </div>
      ) : null}
      {page.locked && canLock ? (
        <Tooltip label="Locked to prevent edits. Click to unlock">
          <button
            ref={(el) => {
              lockedRef.current = el;
            }}
            type="button"
            onClick={() => void setLocked(false)}
            className="easel-hover easel-page-action order-first -ml-1.5 flex h-[22px] items-center gap-1 rounded-[4px] px-1.5 text-[12px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
          >
            <Lock size={12} /> Locked
          </button>
        </Tooltip>
      ) : page.locked ? (
        <Tooltip label="This page is locked">
          <span
            ref={(el) => {
              lockedRef.current = el;
            }}
            className="easel-page-action order-first -ml-1.5 flex items-center gap-1 px-1.5 text-[12px]"
          >
            <Lock size={12} /> Locked
          </span>
        </Tooltip>
      ) : null}
    </div>
  );

  const titleElement = (
    <textarea
      ref={titleRef}
      data-bare
      value={title}
      readOnly={!editable}
      placeholder="Untitled"
      aria-label="Page title"
      rows={1}
      className={cn(
        PAGE_TITLE_TEXT_CLASS,
        "resize-none overflow-hidden bg-transparent text-[var(--text-primary)] outline-none placeholder:text-[var(--text-quaternary)]",
      )}
      style={{ fontFamily }}
      onChange={(e) => {
        setTitle(e.target.value);
        saveTitle(e.target.value);
        showTitle(e.target.value);
      }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
      }}
      onBlur={() => commitLeadingEmoji()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const plain = !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey;
        if (
          e.key === "Enter" ||
          (e.key === "ArrowDown" &&
            plain &&
            editable &&
            hasEditor &&
            caretOnLastLine(e.currentTarget))
        ) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("easel:focus-editor-start"));
        }
      }}
      onPaste={(e) => {
        if (!editable) return;
        const split = splitTitlePaste(e.clipboardData.getData("text/plain"));
        if (!split) return;
        // Pasted lines: the first is the title and the rest starts the page, in the editor
        // (which takes the caret once the title has its line). Without one, paste as usual.
        if (split.body) {
          const claim = new CustomEvent("easel:paste-into-body", {
            detail: { pageId: page.id, text: split.body },
            cancelable: true,
          });
          // Nobody took the body (the editor isn't ready): every line stays in the title, on one
          // line, rather than lines pasted into a one-line field.
          if (!hasEditor || window.dispatchEvent(claim)) {
            e.preventDefault();
            insertAtCaret(
              e.currentTarget,
              oneLine(e.clipboardData.getData("text/plain")),
              (next) => {
                setTitle(next);
                saveTitle(next);
                showTitle(next);
              },
            );
            return;
          }
        }
        e.preventDefault();
        insertAtCaret(e.currentTarget, split.title, (next) => {
          setTitle(next);
          saveTitle(next);
          showTitle(next);
        });
      }}
    />
  );

  const descriptionElement = descriptionShown ? (
    <textarea
      ref={descriptionRef}
      data-bare
      value={description}
      readOnly={!canEdit || page.locked}
      placeholder="Add a description"
      aria-label="Page description"
      rows={1}
      className={cn(
        PAGE_DESCRIPTION_CLASS,
        "resize-none overflow-hidden bg-transparent outline-none placeholder:text-[var(--text-quaternary)]",
      )}
      onChange={(e) => {
        setDescription(e.target.value);
        saveDescription(e.target.value);
      }}
      onBlur={() => {
        if (!description.trim()) setShowDescription(false);
      }}
    />
  ) : null;

  return (
    <>
      <PageFrame
        ref={articleRef}
        headRef={columnRef}
        style={frameStyle}
        kind={page.kind}
        hasCover={showCover}
        hasIcon={!!icon}
        fullWidth={fullWidth || layoutWide === page.id}
        cover={coverElement}
        icon={iconElement}
        actions={actions}
        title={titleElement}
        description={descriptionElement}
        mainExtraWidth={
          page.databaseId && isPage && frameStyle.propertiesPlacement === "panel" ? 300 : 0
        }
        rail={
          tocOn && frameStyle.tocMode === "rail" ? (
            <TocRail headings={headings} articleRef={articleRef} />
          ) : tocAuto ? (
            <TocRail
              headings={headings}
              articleRef={articleRef}
              onHide={dressable ? hideAutoContents : undefined}
            />
          ) : null
        }
      >
        <PageBody
          page={livePage}
          document={initialDocument}
          extras={extras}
          canEdit={canEdit}
          backlinks={backlinks}
          viewId={viewId}
          showStarter={showStarter}
          editorRef={editorRef}
          style={frameStyle}
          headings={headings}
          row={row?.id === page.id ? row : null}
        />
      </PageFrame>
      {layoutOpen && dressable && isPage ? (
        <PageLayoutPanel
          page={{
            id: page.id,
            kind: page.kind,
            font: page.font,
            databaseId: page.databaseId,
            hasCover: !!cover,
            coverImage,
            coverGradient: cover?.type === "gradient" ? cover.id : null,
            hasIcon: !!icon,
            hasDescription: !!description,
          }}
          style={style}
          fullWidth={fullWidth}
          smallText={smallText}
          onClose={() => setLayoutOpen(false)}
        />
      ) : null}
    </>
  );
}

function coverTravel(element: HTMLElement, natural: { width: number; height: number } | null) {
  const { clientWidth: width, clientHeight: height } = element;
  if (!natural?.width || !natural.height) return Math.max(1, height);
  const scale = Math.max(width / natural.width, height / natural.height);
  return natural.height * scale - height;
}

const UNSPLASH_REFERRAL = "https://unsplash.com/?utm_source=easel&utm_medium=referral";

function CoverCreditLink({ credit }: { credit: CoverCredit }) {
  return (
    <span className="mr-1 inline-flex h-6 max-w-[320px] items-center gap-[3px] truncate rounded-[4px] bg-black/45 px-2 text-[12px] text-white/85 backdrop-blur-sm">
      Photo by
      <a
        href={credit.url}
        target="_blank"
        rel="noopener noreferrer"
        className="truncate font-medium text-white underline-offset-2 hover:underline"
      >
        {credit.name}
      </a>
      on
      <a
        href={UNSPLASH_REFERRAL}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-white underline-offset-2 hover:underline"
      >
        Unsplash
      </a>
    </span>
  );
}
