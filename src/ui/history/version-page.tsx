"use client";

import { cn } from "@/lib/cn";
import { fileSrc } from "@/lib/upload";
import {
  PAGE_COLUMN_CLASS,
  PAGE_ICON_BOX_CLASS,
  PAGE_ICON_SIZE,
  PAGE_TITLE_CLASS,
  pageColumnStyle,
  pageHeaderPadding,
} from "@/ui/app/page-layout";
import type { PageMeta } from "@/ui/app/topbar";
import { gradientCss } from "@/ui/cover-picker";
import type { CoverValue } from "@/ui/gradients";
import { Database } from "@/ui/icons";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import { Skeleton } from "@/ui/skeleton";
import dynamic from "next/dynamic";
import { useEffect } from "react";
import type { HistoryView } from "./view";

const VersionDocument = dynamic(() => import("./version-document"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col gap-3 pt-2">
      <Skeleton className="h-[20px] w-full" />
      <Skeleton className="h-[20px] w-[88%]" />
      <Skeleton className="h-[20px] w-[64%]" />
    </div>
  ),
});

function coverStyle(cover: CoverValue): React.CSSProperties | undefined {
  if (!cover) return undefined;
  const position = `center ${cover.position ?? 50}%`;
  if (cover.type === "gradient") return { background: gradientCss(cover.id) };
  if (cover.type === "file")
    return {
      backgroundImage: `url(${fileSrc(cover.fileId, "large")})`,
      backgroundPosition: position,
    };
  if (cover.type === "external")
    return { backgroundImage: `url(${cover.url})`, backgroundPosition: position };
  return undefined;
}

function Marked({ pieces }: { pieces: HistoryView["title"] }) {
  return (
    <>
      {pieces.map((piece, index) =>
        piece.mark === "ins" ? (
          <ins key={index} className="easel-diff-ins">
            {piece.text}
          </ins>
        ) : piece.mark === "del" ? (
          <del key={index} className="easel-diff-del">
            {piece.text}
          </del>
        ) : (
          <span key={index}>{piece.text}</span>
        ),
      )}
    </>
  );
}

export function VersionPage({
  view,
  page,
  userId,
  documentKey,
  onReady,
}: {
  view: HistoryView;
  page: PageMeta;
  userId: string | null;
  documentKey: string;
  onReady: () => void;
}) {
  const cover = view.cover as CoverValue;
  const icon = view.icon as PageIconValue;
  const fontFamily =
    page.font === "serif"
      ? "var(--font-serif)"
      : page.font === "mono"
        ? "var(--font-mono)"
        : undefined;
  const hasDocument = page.kind !== "database" || view.blocks.length > 0;

  useEffect(() => {
    if (!hasDocument) onReady();
  }, [documentKey, hasDocument]);

  return (
    <article className="easel-history-page pb-24" data-highlight={view.highlighted}>
      {cover ? (
        <div
          className={cn("relative w-full bg-cover", view.coverChanged && "easel-diff-cover")}
          style={{ ...coverStyle(cover), height: "var(--cover-height)" }}
        />
      ) : null}
      <div
        className={PAGE_COLUMN_CLASS}
        style={pageColumnStyle(page.fullWidth || page.kind === "database")}
      >
        <div className={cn("flex flex-col", pageHeaderPadding(!!cover, !!icon))}>
          {icon ? (
            <div className={cn("relative z-[1] w-fit", cover && "-mt-[42px]")}>
              <div
                className={cn(
                  PAGE_ICON_BOX_CLASS,
                  "rounded-[10px]",
                  view.iconChanged && "easel-diff-box",
                )}
              >
                <PageIcon icon={icon} size={PAGE_ICON_SIZE} kind={page.kind} />
              </div>
            </div>
          ) : null}
          <div className="mt-2 min-h-[28px]" />
          <h1
            className={cn(
              PAGE_TITLE_CLASS,
              "whitespace-pre-wrap break-words text-[var(--text-primary)]",
              !view.titleText && "text-[var(--text-quaternary)]",
            )}
            style={{ fontFamily }}
          >
            {view.titleText ? <Marked pieces={view.title} /> : "Untitled"}
          </h1>
          {view.description.length ? (
            <p className="mt-1 whitespace-pre-wrap text-[14px] leading-[20px] text-[var(--text-secondary)]">
              <Marked pieces={view.description} />
            </p>
          ) : null}
          <div className="mb-2" />
        </div>
        {hasDocument ? (
          <VersionDocument
            key={documentKey}
            blocks={view.blocks}
            changes={view.changes}
            pageId={page.id}
            userId={userId}
            font={page.font}
            smallText={page.smallText}
            onReady={onReady}
          />
        ) : (
          <div className="mt-2 flex items-center gap-2 rounded-[10px] bg-[var(--bg-secondary)] px-3 py-2.5 text-[14px] text-[var(--text-secondary)]">
            <Database size={16} className="shrink-0" />
            Rows and views are not part of page history. This version keeps the title, icon and
            cover.
          </div>
        )}
      </div>
    </article>
  );
}
