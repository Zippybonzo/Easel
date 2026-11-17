"use client";

import { BasePendingSkeleton } from "@/bases/ui/skeletons";
import { cn } from "@/lib/cn";
import { coverImageUrl } from "@/lib/cover-url";
import { useImageReady } from "@/lib/motion";
import { DEFAULT_PAGE_STYLE } from "@/lib/page-style-core";
import { useEffect, useMemo } from "react";
import type { CoverValue } from "../gradients";
import { gradientCss } from "../gradients";
import { PageIcon, type PageIconValue } from "../page-icon";
import { SkeletonChain } from "../reveal";
import { DatabaseSkeleton, PageBodySkeleton, Skeleton } from "../skeleton";
import type { NavIntent } from "./nav-intent";
import {
  PAGE_ACTIONS_CLASS,
  PAGE_DESCRIPTION_CLASS,
  PAGE_TITLE_TEXT_CLASS,
  PageFrame,
  pageIconPixels,
} from "./page-frame";
import { PAGE_ICON_BOX_CLASS, recallPageLayout } from "./page-layout";
import { useShell } from "./shell";

export function PendingPage({
  pending,
  crumbs = true,
}: {
  pending: NavIntent | null;
  /** Off while the shell's overlay crossfades out, so it leaves the arriving page's trail be. */
  crumbs?: boolean;
}) {
  const { setBreadcrumbs } = useShell();

  useEffect(() => {
    if (!pending || !crumbs) return;
    setBreadcrumbs([
      { id: pending.id, title: pending.title, icon: pending.icon, kind: pending.kind },
    ]);
    return () => setBreadcrumbs([]);
  }, [pending, crumbs, setBreadcrumbs]);

  const icon = (pending?.icon ?? null) as PageIconValue;
  const kind = pending?.kind ?? "page";
  const { known, style, cover, hasCover } = useMemo(() => pendingShape(pending), [pending]);
  if (kind === "base") return <BasePendingSkeleton title={pending?.title ?? null} />;

  return (
    <PageFrame
      aria-busy="true"
      style={style}
      kind={kind}
      hasCover={hasCover}
      hasIcon={!!icon}
      fullWidth={!!known?.fullWidth}
      cover={<RememberedCover cover={cover} />}
      icon={
        <div className={PAGE_ICON_BOX_CLASS}>
          <PageIcon icon={icon} size={pageIconPixels(style)} kind={kind} />
        </div>
      }
      actions={<div className={PAGE_ACTIONS_CLASS} />}
      title={
        pending ? (
          <div
            className={cn(
              PAGE_TITLE_TEXT_CLASS,
              "whitespace-pre-wrap break-words",
              pending.title ? "text-[var(--text-primary)]" : "text-[var(--text-quaternary)]",
            )}
          >
            {pending.title || "Untitled"}
          </div>
        ) : (
          <SkeletonChain className={cn(PAGE_TITLE_TEXT_CLASS, "flex h-[1.2em] items-center")}>
            <Skeleton className="h-[0.8em] w-2/3" />
          </SkeletonChain>
        )
      }
      description={
        known?.hasDescription && !style.descriptionHidden ? (
          <div className={cn(PAGE_DESCRIPTION_CLASS, "flex h-[20px] items-center")}>
            <Skeleton className="h-[12px] w-1/2" />
          </div>
        ) : null
      }
    >
      <span className="sr-only" role="status">
        Loading page
      </span>
      <SkeletonChain>
        {kind === "database" ? <DatabaseSkeleton /> : <PageBodySkeleton />}
      </SkeletonChain>
    </PageFrame>
  );
}

/**
 * The header the page on its way in will have: what this browser remembers of it, with the
 * cover the link knew (fresher than the memory, and there on a first visit) taking precedence.
 */
export function pendingShape(pending: NavIntent | null) {
  const kind = pending?.kind ?? "page";
  const known = kind === "page" ? recallPageLayout(pending?.id) : null;
  const style = known?.style ?? DEFAULT_PAGE_STYLE;
  const hinted = kind !== "base" && pending?.cover !== undefined;
  const cover = hinted ? (pending?.cover ?? null) : (known?.cover ?? null);
  const covered = hinted ? !!cover : !!known?.hasCover;
  return { known, style, cover, hasCover: covered && !style.coverHidden };
}

function RememberedCover({ cover }: { cover: unknown }) {
  const value = (cover ?? null) as CoverValue;
  const image = coverImageUrl(value);
  const ready = useImageReady(image);
  return (
    <div
      className="easel-page-cover easel-cover-bg relative w-full"
      data-ready={ready}
      style={
        {
          ...(value?.type === "gradient" ? { background: gradientCss(value.id) } : {}),
          ...(image ? { "--cover-image": `url(${image})` } : {}),
          "--cover-position": `${value?.position ?? 50}%`,
        } as React.CSSProperties
      }
    />
  );
}
