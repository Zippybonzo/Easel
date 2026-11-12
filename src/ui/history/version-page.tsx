"use client";

import { cn } from "@/lib/cn";
import { fileSrc } from "@/lib/upload";
import {
  PAGE_ACTIONS_CLASS,
  PAGE_DESCRIPTION_CLASS,
  PAGE_TITLE_TEXT_CLASS,
  PageFrame,
  pageIconPixels,
} from "@/ui/app/page-frame";
import { PAGE_ICON_BOX_CLASS } from "@/ui/app/page-layout";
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

  const style = page.style;
  const showCover = !!cover && !style.coverHidden;

  return (
    <PageFrame
      className="easel-history-page pb-24"
      underTopbar={false}
      data-highlight={view.highlighted}
      style={style}
      kind={page.kind}
      hasCover={showCover}
      hasIcon={!!icon}
      fullWidth={page.fullWidth}
      cover={
        <div
          className={cn(
            "easel-page-cover relative w-full bg-cover",
            view.coverChanged && "easel-diff-cover",
          )}
          style={coverStyle(cover)}
        />
      }
      icon={
        <div
          className={cn(
            PAGE_ICON_BOX_CLASS,
            "rounded-[10px]",
            view.iconChanged && "easel-diff-box",
          )}
        >
          <PageIcon icon={icon} size={pageIconPixels(style)} kind={page.kind} />
        </div>
      }
      actions={<div className={PAGE_ACTIONS_CLASS} />}
      title={
        <h1
          className={cn(
            PAGE_TITLE_TEXT_CLASS,
            "whitespace-pre-wrap break-words text-[var(--text-primary)]",
            !view.titleText && "text-[var(--text-quaternary)]",
          )}
          style={{ fontFamily }}
        >
          {view.titleText ? <Marked pieces={view.title} /> : "Untitled"}
        </h1>
      }
      description={
        view.description.length && !style.descriptionHidden ? (
          <p className={cn(PAGE_DESCRIPTION_CLASS, "whitespace-pre-wrap")}>
            <Marked pieces={view.description} />
          </p>
        ) : null
      }
    >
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
        <div className="mt-2 flex items-start gap-2 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2.5 text-[14px] leading-5 text-[var(--text-secondary)] [text-wrap:pretty]">
          <Database size={16} className="mt-0.5 shrink-0" aria-hidden />
          Rows and views are not part of page history. This version keeps the title, icon and cover.
        </div>
      )}
    </PageFrame>
  );
}
