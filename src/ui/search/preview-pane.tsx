"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { PagePreview } from "@/server/db/queries/preview";
import { ArrowUpRight, Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PageIcon, type PageIconValue } from "../page-icon";
import { BlockPreview, isEmptyDocument } from "./block-preview";
import { DatabasePreviewTable, RowProperties } from "./database-preview";

export type PreviewSeed = {
  id: string;
  title: string;
  icon: PageIconValue;
  kind: "page" | "database";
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
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
    >
      {children}
    </button>
  );
}

function BodySkeleton() {
  return (
    <div className="mt-5 flex flex-col gap-2.5" aria-hidden>
      <div className="easel-skeleton h-3 w-full" />
      <div className="easel-skeleton h-3 w-5/6" />
      <div className="easel-skeleton h-3 w-4/6" />
      <div className="easel-skeleton mt-2 h-3 w-3/4" />
      <div className="easel-skeleton h-3 w-2/3" />
    </div>
  );
}

function PreviewBody({ data }: { data: PagePreview }) {
  if (data.database) return <DatabasePreviewTable database={data.database} />;
  const empty = isEmptyDocument(data.blocks);
  return (
    <>
      <RowProperties properties={data.properties} />
      {!empty ? (
        <BlockPreview blocks={data.blocks} className="mt-4" />
      ) : data.properties.length ? null : (
        <p className="mt-4 text-[12px] text-[var(--text-tertiary)]">This page is empty</p>
      )}
    </>
  );
}

export function PreviewPane({
  seed,
  cache,
  teamspaces,
  onOpen,
  onCopyLink,
  className,
}: {
  seed: PreviewSeed | null;
  cache: PreviewCache;
  teamspaces: Map<string, string>;
  onOpen: (page: {
    id: string;
    title: string;
    icon: PageIconValue;
    kind: "page" | "database";
  }) => void;
  onCopyLink: (id: string) => void;
  className?: string;
}) {
  const pageId = seed?.id ?? null;
  const [result, setResult] = useState<{ id: string; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(0);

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
  const crumbs = [
    ...(teamspace ? [teamspace] : []),
    ...(data?.path ?? []).map((p) => p.title || "Untitled"),
  ];

  return (
    <aside
      aria-label="Preview"
      className={cn(
        "w-[320px] shrink-0 flex-col border-l border-[var(--border)] lg:w-[420px]",
        className,
      )}
    >
      {!seed ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-[12px] text-[var(--text-tertiary)]">
          Select a result to preview it
        </div>
      ) : (
        <>
          <div className="flex h-9 shrink-0 items-center gap-1 border-b border-[var(--border)] pl-4 pr-2">
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-tertiary)]">
              {data ? crumbs.join(" / ") : seed.crumb}
            </span>
            <IconButton label="Copy link" onClick={() => onCopyLink(seed.id)}>
              <Link2 size={13} />
            </IconButton>
            <IconButton
              label={seed.kind === "database" ? "Open database" : "Open page"}
              onClick={() =>
                onOpen({
                  id: seed.id,
                  title: data?.title ?? seed.title,
                  icon: data ? (data.icon as PageIconValue) : seed.icon,
                  kind: data?.kind ?? seed.kind,
                })
              }
            >
              <ArrowUpRight size={13} />
            </IconButton>
          </div>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="px-5 pb-10 pt-5">
              <PageIcon
                icon={data ? (data.icon as PageIconValue) : seed.icon}
                size={32}
                kind={data?.kind ?? seed.kind}
              />
              <h3 className="mt-2 line-clamp-3 break-words text-[20px] font-bold leading-[1.25] text-[var(--text-primary)]">
                {(data?.title ?? seed.title) || "Untitled"}
              </h3>
              <p className="mt-1 h-[17px] text-[11.5px] leading-[17px] text-[var(--text-tertiary)]">
                {data?.lastEditedAt ? `Edited ${relativeTime(data.lastEditedAt)}` : null}
              </p>
              {data ? (
                <PreviewBody data={data} />
              ) : failed ? (
                <p className="mt-5 text-[12px] text-[var(--text-tertiary)]">
                  Couldn’t load preview ·{" "}
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setResult(null);
                      setAttempt((n) => n + 1);
                    }}
                    className="easel-hover rounded-[4px] font-medium text-[var(--text-secondary)] underline decoration-[var(--text-quaternary)] underline-offset-2 hover:text-[var(--text-primary)]"
                  >
                    Try again
                  </button>
                </p>
              ) : (
                <BodySkeleton />
              )}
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
