"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { PagePreview } from "@/server/db/queries/preview";
import { ArrowUpRight, Link2 } from "@/ui/icons";
import { PageTitle } from "@/ui/page-title";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageIcon, type PageIconValue } from "../page-icon";
import { BlockPreview, blockText, isEmptyDocument, toggleAncestors } from "./block-preview";
import { DatabasePreviewTable, RowProperties } from "./database-preview";
import { PreviewOutline } from "./outline";

export type PreviewSeed = {
  id: string;
  title: string;
  icon: PageIconValue;
  kind: "page" | "database" | "base";
  crumb?: string;
};

export type PreviewCache = Map<string, PagePreview>;

const PREVIEW_DELAY_MS = 120;

const viewerTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

export const previewUrl = (pageId: string) =>
  `/api/pages/${encodeURIComponent(pageId)}/preview?tz=${encodeURIComponent(viewerTimezone())}`;

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        aria-label={label}
        className="easel-hover easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
      >
        {children}
      </button>
    </Tooltip>
  );
}

function BodySkeleton() {
  return (
    <div className="mt-4 flex flex-col gap-2.5" aria-hidden>
      <div className="easel-skeleton h-3 w-full" />
      <div className="easel-skeleton h-3 w-5/6" />
      <div className="easel-skeleton h-3 w-4/6" />
      <div className="easel-skeleton mt-2 h-3 w-3/4" />
      <div className="easel-skeleton h-3 w-2/3" />
    </div>
  );
}

function PreviewBody({
  data,
  blockId,
  reveal,
  onSelect,
}: {
  data: PagePreview;
  blockId: string | null;
  reveal: string[];
  onSelect: (id: string) => void;
}) {
  if (data.database) return <DatabasePreviewTable database={data.database} />;
  const empty = isEmptyDocument(data.blocks);
  return (
    <>
      <RowProperties properties={data.properties} />
      {!empty ? (
        <BlockPreview
          key={data.id}
          blocks={data.blocks}
          className="mt-4"
          selectedId={blockId}
          onSelect={onSelect}
          expandedIds={reveal}
        />
      ) : data.properties.length ? null : (
        <p className="mt-4 text-[13px] text-[var(--text-tertiary)]">This page is empty</p>
      )}
    </>
  );
}

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function PreviewPane({
  seed,
  cache,
  teamspaces,
  blockId,
  onBlockChange,
  onOpen,
  onCopyLink,
  className,
}: {
  seed: PreviewSeed | null;
  cache: PreviewCache;
  teamspaces: Map<string, string>;
  /** The heading or toggle picked in the preview; opening the page jumps straight to it. */
  blockId: string | null;
  onBlockChange: (pageId: string, blockId: string | null) => void;
  onOpen: (
    page: {
      id: string;
      title: string;
      icon: PageIconValue;
      kind: "page" | "database" | "base";
    },
    blockId: string | null,
  ) => void;
  onCopyLink: (id: string, blockId: string | null) => void;
  className?: string;
}) {
  const pageId = seed?.id ?? null;
  const [result, setResult] = useState<{ id: string; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  const [reveal, setReveal] = useState<string[]>([]);

  useEffect(() => {
    const token = ++requestRef.current;
    if (!pageId || cache.has(pageId)) return;
    const timer = setTimeout(() => {
      apiGet<PagePreview>(previewUrl(pageId))
        .then((data) => {
          cache.set(pageId, data);
          if (token === requestRef.current) setResult({ id: pageId, failed: false });
        })
        .catch(() => {
          if (token === requestRef.current) setResult({ id: pageId, failed: true });
        });
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pageId, attempt, cache]);

  const data = pageId ? cache.get(pageId) : undefined;
  const failed = !data && !!pageId && result?.id === pageId && result.failed;
  const teamspace = data?.teamspaceId ? teamspaces.get(data.teamspaceId) : undefined;
  const outline = data?.outline ?? [];

  const pick = useCallback(
    (id: string) => {
      if (pageId) onBlockChange(pageId, blockId === id ? null : id);
    },
    [pageId, blockId, onBlockChange],
  );

  const jumpTo = useCallback(
    (id: string) => {
      if (!pageId) return;
      onBlockChange(pageId, id);
      setReveal(data ? (toggleAncestors(data.blocks, id) ?? []) : []);
      setJump((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
    },
    [pageId, data, onBlockChange],
  );

  useEffect(() => {
    const box = scrollRef.current;
    if (!jump || !box) return;
    const el = box.querySelector<HTMLElement>(`[data-preview-id="${CSS.escape(jump.id)}"]`);
    if (!el) return;
    const top =
      el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 12;
    box.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? "auto" : "smooth" });
  }, [jump]);

  // A different page starts from its top, with nothing forced open.
  useEffect(() => {
    setJump(null);
    setReveal([]);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [pageId]);

  const openAt = (id: string | null) => {
    if (!seed) return;
    onOpen(
      {
        id: seed.id,
        title: data?.title ?? seed.title,
        icon: data ? (data.icon as PageIconValue) : seed.icon,
        kind: data?.kind ?? seed.kind,
      },
      id,
    );
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "ArrowLeft" && !e.altKey && !e.metaKey && !e.ctrlKey) {
      // Back to the search box.
      stop();
      document.querySelector<HTMLInputElement>("[cmdk-input]")?.focus();
      return;
    }
    const jumpable = target.closest<HTMLElement>("[data-outline-id], [data-preview-target]");
    const id = jumpable?.dataset.outlineId ?? jumpable?.dataset.previewTarget ?? null;
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
      // cmdk would otherwise open the highlighted result.
      e.stopPropagation();
      if (id) {
        e.preventDefault();
        openAt(id);
      }
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Home" || e.key === "End") {
      const list = target.closest("[data-preview-outline]");
      if (!list) {
        e.stopPropagation();
        return;
      }
      stop();
      const buttons = [...list.querySelectorAll<HTMLButtonElement>("[data-outline-id]")];
      const at = buttons.indexOf(target as HTMLButtonElement);
      const next =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? buttons.length - 1
            : Math.min(buttons.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
      const button = buttons[next];
      if (!button) return;
      button.focus();
      if (button.dataset.outlineId) jumpTo(button.dataset.outlineId);
    }
  };

  const crumbs = [
    ...(teamspace ? [teamspace] : []),
    ...(data?.path ?? []).map((p) => p.title || "Untitled"),
  ];

  return (
    <aside
      aria-label="Preview"
      onKeyDown={onKeyDown}
      className={cn(
        "w-[320px] shrink-0 flex-col border-l border-[var(--border)] lg:w-[420px]",
        className,
      )}
    >
      {!seed ? (
        // Empty until a result is highlighted (the first one is, as soon as there is one).
        <div aria-hidden className="flex-1" />
      ) : (
        <>
          <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-[var(--border)] pl-4 pr-1">
            <span
              className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-secondary)]"
              title={data ? crumbs.join(" / ") : seed.crumb}
            >
              {data ? crumbs.join(" / ") : seed.crumb}
            </span>
            <IconButton label="Copy link" onClick={() => onCopyLink(seed.id, blockId)}>
              <Link2 size={15} aria-hidden />
            </IconButton>
            <IconButton
              label={seed.kind === "database" ? "Open database" : "Open page"}
              onClick={() => openAt(blockId)}
            >
              <ArrowUpRight size={15} aria-hidden />
            </IconButton>
          </div>

          {data ? (
            <PreviewOutline
              items={outline}
              selectedId={blockId}
              selectedLabel={blockId && data ? blockText(data.blocks, blockId) : null}
              onSelect={jumpTo}
              onClear={() => pageId && onBlockChange(pageId, null)}
            />
          ) : null}

          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              className="easel-scroll absolute inset-0 overflow-y-auto px-5 pb-10 pt-5"
            >
              {/* A different page fades in over the old one's place instead of snapping. */}
              <div key={pageId} className="easel-fade">
                <PageIcon
                  icon={data ? (data.icon as PageIconValue) : seed.icon}
                  size={32}
                  kind={data?.kind ?? seed.kind}
                />
                <h3 className="mt-2 line-clamp-3 break-words text-[20px] font-semibold leading-[1.25] tracking-[-0.01em] text-[var(--text-primary)] [text-wrap:balance]">
                  <PageTitle
                    title={data?.title ?? seed.title}
                    firstLine={data?.firstLine}
                    max={160}
                  />
                </h3>
                <p
                  className="mt-1 h-4 truncate text-[12px] leading-4 text-[var(--text-tertiary)]"
                  title={
                    data?.lastEditedAt ? new Date(data.lastEditedAt).toLocaleString() : undefined
                  }
                  suppressHydrationWarning
                >
                  {data?.lastEditedAt ? `Edited ${relativeTime(data.lastEditedAt)}` : null}
                </p>
                {data ? (
                  <PreviewBody data={data} blockId={blockId} reveal={reveal} onSelect={pick} />
                ) : failed ? (
                  <p role="alert" className="mt-4 text-[13px] text-[var(--text-secondary)]">
                    Couldn’t load the preview ·{" "}
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setResult(null);
                        setAttempt((n) => n + 1);
                      }}
                      className="easel-hover rounded-[4px] font-medium text-[var(--text-primary)] underline decoration-[var(--text-quaternary)] underline-offset-2 hover:decoration-[var(--text-tertiary)]"
                    >
                      Try again
                    </button>
                  </p>
                ) : (
                  <BodySkeleton />
                )}
              </div>
            </div>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-14"
              style={{ background: "linear-gradient(to bottom, transparent, var(--bg-primary))" }}
            />
          </div>
        </>
      )}
    </aside>
  );
}
