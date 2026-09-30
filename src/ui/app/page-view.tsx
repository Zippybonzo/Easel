"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiPatch } from "@/lib/fetcher";
import { fileSrc } from "@/lib/upload";
import { isEmptyDocument } from "@/templates/empty";
import { requestComment } from "@/ui/comments/compose-request";
import { ImagePlus, Info, Lock, MessageSquarePlus, Smile } from "lucide-react";
import dynamic from "next/dynamic";
import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../button";
import { CoverPicker, type CoverValue, gradientCss } from "../cover-picker";
import { IconPicker } from "../emoji-picker";
import { PageIcon, type PageIconValue } from "../page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Skeleton } from "../skeleton";
import { EmptyPageStarter } from "../templates/empty-starter";
import { useEmptyDocument } from "../templates/use-empty-document";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { PageExtras } from "../wiki/page-extras";
import { useWorkspace } from "./providers";
import { useShell } from "./shell";

const PageEditor = dynamic(() => import("@/editor/editor").then((m) => m.PageEditor), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col gap-3 pt-2">
      <Skeleton className="h-[20px] w-full" />
      <Skeleton className="h-[20px] w-[92%]" />
      <Skeleton className="h-[20px] w-[70%]" />
    </div>
  ),
});

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});

const DatabaseSurface = dynamic(
  () => import("@/database/database-surface").then((m) => m.DatabaseSurface),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);

const PropertiesStripStandalone = dynamic(
  () => import("@/database/ui/row-properties").then((m) => m.RowProperties),
  { ssr: false },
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
    locked: boolean;
    databaseId: string | null;
    teamspaceId: string | null;
    wiki?: boolean;
  };
  document: any[];
  canEdit: boolean;
  backlinks: { id: string; title: string; icon_json: string | null }[];
  viewId?: string;
};

const PageAction = forwardRef<
  HTMLButtonElement,
  {
    icon: React.ReactNode;
    children: React.ReactNode;
  } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ icon, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    {...props}
    className="easel-hover inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-1.5 text-[14px] font-medium text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
  >
    <span className="flex h-[15px] w-[15px] items-center justify-center">{icon}</span>
    {children}
  </button>
));
PageAction.displayName = "PageAction";

export function PageView({
  page,
  document: initialDocument,
  canEdit,
  backlinks,
  viewId,
}: PageViewProps) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const { openPanel } = useShell();
  const [title, setTitle] = useState(page.title);
  const [description, setDescription] = useState(page.description);
  const [showDescription, setShowDescription] = useState(!!page.description);
  const [icon, setIcon] = useState<PageIconValue>(page.icon);
  const [cover, setCover] = useState<CoverValue>(page.cover);
  const [repositioning, setRepositioning] = useState(false);
  const [draftPosition, setDraftPosition] = useState<number | null>(null);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const coverRef = useRef<HTMLDivElement | null>(null);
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
    setDraftPosition(null);
  }, [page.id, page.title, page.description, page.icon, page.cover]);

  const autosize = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  useEffect(() => autosize(titleRef.current), [title]);

  useEffect(() => {
    if (location.hash.startsWith("#comment-")) openPanel("comments");
  }, [page.id]);
  useEffect(() => autosize(descriptionRef.current), [description, showDescription]);

  const saveTitle = useCallback(
    debounce(async (next: string) => {
      await apiPatch(`/api/pages/${page.id}`, { title: next });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    }, 500),
    [page.id],
  );

  const saveDescription = useCallback(
    debounce(async (next: string) => {
      await apiPatch(`/api/pages/${page.id}`, { description: next });
    }, 500),
    [page.id],
  );

  const patch = async (body: Record<string, unknown>) => {
    await apiPatch(`/api/pages/${page.id}`, body);
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
  };

  const position = draftPosition ?? cover?.position ?? 50;

  const startReposition = (e: React.PointerEvent) => {
    if (!repositioning || !cover) return;
    const element = coverRef.current;
    if (!element) return;
    e.preventDefault();
    element.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startPosition = position;
    const travel = Math.max(1, element.clientHeight);

    const move = (ev: PointerEvent) => {
      const delta = ((ev.clientY - startY) / travel) * 100;
      setDraftPosition(Math.min(100, Math.max(0, startPosition - delta)));
    };
    const up = () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
  };

  const coverStyle =
    cover?.type === "gradient"
      ? { background: gradientCss(cover.id) }
      : cover?.type === "file"
        ? { backgroundImage: `url(${fileSrc(cover.fileId, "large")})` }
        : cover?.type === "external"
          ? { backgroundImage: `url(${cover.url})` }
          : undefined;

  const fontFamily =
    page.font === "serif"
      ? "var(--font-serif)"
      : page.font === "mono"
        ? "var(--font-mono)"
        : undefined;

  const columnStyle = {
    maxWidth:
      page.fullWidth || page.kind === "database"
        ? "none"
        : "calc(var(--editor-width) + var(--editor-gutter) * 2)",
  };

  const openDescription = () => {
    setShowDescription(true);
    requestAnimationFrame(() => descriptionRef.current?.focus());
  };

  return (
    <article
      className={cn("pb-32", cover && "-mt-[var(--topbar-height)]")}
      data-has-cover={!!cover}
    >
      {cover ? (
        <div
          ref={coverRef}
          onPointerDown={startReposition}
          className={cn(
            "group relative w-full bg-cover",
            repositioning ? "cursor-grab active:cursor-grabbing" : null,
          )}
          style={{
            ...coverStyle,
            height: "var(--cover-height)",
            paddingTop: "var(--topbar-height)",
            backgroundPosition: `center ${position}%`,
          }}
        >
          {repositioning ? (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[13px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
              Drag image to reposition
            </div>
          ) : null}
          {canEdit ? (
            <div
              className="absolute bottom-3 right-0 flex flex-wrap justify-end gap-1 px-[var(--editor-gutter)] opacity-0 transition-opacity duration-100 group-hover:opacity-100 data-[active=true]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              data-active={repositioning}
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
                  <Popover>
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
                  <Button
                    size="xs"
                    variant="outline"
                    className="bg-[var(--bg-primary)]"
                    onClick={() => setRepositioning(true)}
                  >
                    Reposition
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="group/page mx-auto px-[var(--editor-gutter)]" style={columnStyle}>
        <div
          className={cn(
            "flex flex-col",
            cover ? (icon ? "" : "pt-8") : icon ? "pt-[72px]" : "pt-[88px]",
          )}
        >
          {icon ? (
            <div className={cn("relative z-[1]", cover && "-mt-[42px]")}>
              <Popover>
                <PopoverTrigger asChild disabled={!canEdit}>
                  <button
                    type="button"
                    className="easel-hover -ml-1.5 flex h-[86px] w-[86px] items-center justify-center rounded-[8px] hover:bg-[var(--bg-hover)]"
                    aria-label="Change page icon"
                  >
                    <PageIcon icon={icon} size={78} kind={page.kind} />
                  </button>
                </PopoverTrigger>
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
            </div>
          ) : null}

          <div className="mt-2 flex min-h-[28px] items-center gap-1">
            {canEdit ? (
              <div className="-ml-1.5 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/page:opacity-100">
                {!icon ? (
                  <Popover>
                    <PopoverTrigger asChild>
                      <PageAction icon={<Smile size={15} />}>Add icon</PageAction>
                    </PopoverTrigger>
                    <PopoverContent>
                      <IconPicker
                        onChange={async (next) => {
                          setIcon(next);
                          await patch({ icon: next });
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                ) : null}
                {!cover ? (
                  <Popover>
                    <PopoverTrigger asChild>
                      <PageAction icon={<ImagePlus size={15} />}>Add cover</PageAction>
                    </PopoverTrigger>
                    <PopoverContent>
                      <CoverPicker
                        onChange={async (next) => {
                          setCover(next);
                          await patch({ cover: next });
                        }}
                        onRemove={() => setCover(null)}
                      />
                    </PopoverContent>
                  </Popover>
                ) : null}
                {!showDescription ? (
                  <PageAction icon={<Info size={15} />} onClick={openDescription}>
                    Add description
                  </PageAction>
                ) : null}
                <PageAction
                  icon={<MessageSquarePlus size={15} />}
                  onClick={() => {
                    openPanel("comments");
                    requestComment({ kind: "compose", pageId: page.id, blockId: null, quote: "" });
                  }}
                >
                  Add comment
                </PageAction>
              </div>
            ) : null}
            {page.locked ? (
              <Tooltip label="This page is locked">
                <span className="flex items-center gap-1 px-1.5 text-[12px] text-[var(--text-tertiary)]">
                  <Lock size={12} /> Locked
                </span>
              </Tooltip>
            ) : null}
          </div>

          <textarea
            ref={titleRef}
            value={title}
            readOnly={!canEdit || page.locked}
            placeholder="Untitled"
            rows={1}
            className="mt-1 w-full resize-none overflow-hidden bg-transparent text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-quaternary)]"
            style={{ fontFamily }}
            onChange={(e) => {
              setTitle(e.target.value);
              saveTitle(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                window.dispatchEvent(new CustomEvent("easel:focus-editor-start"));
              }
            }}
          />

          {showDescription ? (
            <textarea
              ref={descriptionRef}
              value={description}
              readOnly={!canEdit || page.locked}
              placeholder="Add a description"
              rows={1}
              className="mt-1 w-full resize-none overflow-hidden bg-transparent text-[14px] leading-[20px] text-[var(--text-secondary)] outline-none placeholder:text-[var(--text-quaternary)]"
              onChange={(e) => {
                setDescription(e.target.value);
                saveDescription(e.target.value);
              }}
              onBlur={() => {
                if (!description.trim()) setShowDescription(false);
              }}
            />
          ) : null}
          <div className="mb-2" />
        </div>

        {showStarter ? <EmptyPageStarter pageId={page.id} /> : null}

        <PageExtras pageId={page.id} backlinks={backlinks} />

        {page.databaseId ? (
          <div className="mb-6">
            <PropertiesStripStandalone
              pageId={page.id}
              databaseId={page.databaseId}
              readOnly={!canEdit}
            />
          </div>
        ) : null}

        {page.kind !== "database" || page.wiki ? (
          canEdit && !page.locked ? (
            <div ref={editorRef}>
              <PageEditor
                key={page.id}
                pageId={page.id}
                user={{
                  id: user.id,
                  name: user.name,
                  color: user.color,
                  avatarUrl: user.avatarUrl,
                }}
                initialContent={initialDocument}
                editable
                font={page.font}
                smallText={page.smallText}
                teamspaceId={page.teamspaceId}
              />
            </div>
          ) : (
            <ReadOnlyEditor
              key={page.id}
              content={initialDocument}
              font={page.font}
              smallText={page.smallText}
            />
          )
        ) : null}
        {page.kind === "database" ? (
          <div className={page.wiki ? "mt-6" : undefined}>
            <DatabaseSurface
              databaseId={page.id}
              initialViewId={viewId}
              readOnly={!canEdit}
              ownerBlockId={null}
            />
          </div>
        ) : null}
      </div>
    </article>
  );
}
