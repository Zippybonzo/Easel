"use client";

import { cn } from "@/lib/cn";
import { useEffect } from "react";
import { PageIcon, type PageIconValue } from "../page-icon";
import { SkeletonChain } from "../reveal";
import { DatabaseSkeleton, PageBodySkeleton, Skeleton } from "../skeleton";
import type { NavIntent } from "./nav-intent";
import {
  PAGE_COLUMN_CLASS,
  PAGE_ICON_BOX_CLASS,
  PAGE_ICON_SIZE,
  PAGE_TITLE_CLASS,
  pageColumnStyle,
  pageHeaderPadding,
} from "./page-layout";
import { useShell } from "./shell";

export function PendingPage({ pending }: { pending: NavIntent | null }) {
  const { setBreadcrumbs } = useShell();

  useEffect(() => {
    if (!pending) return;
    setBreadcrumbs([
      { id: pending.id, title: pending.title, icon: pending.icon, kind: pending.kind },
    ]);
    return () => setBreadcrumbs([]);
  }, [pending, setBreadcrumbs]);

  const icon = (pending?.icon ?? null) as PageIconValue;
  const kind = pending?.kind ?? "page";

  return (
    <article className="pb-32" aria-busy="true">
      <span className="sr-only" role="status">
        Loading page
      </span>
      <div className={PAGE_COLUMN_CLASS} style={pageColumnStyle(kind === "database")}>
        <div className={cn("flex flex-col", pageHeaderPadding(false, !!icon))}>
          {icon ? (
            <div className={PAGE_ICON_BOX_CLASS}>
              <PageIcon icon={icon} size={PAGE_ICON_SIZE} kind={kind} />
            </div>
          ) : null}
          <div className="mt-2 min-h-[28px]" />
          {pending ? (
            <div
              className={cn(
                PAGE_TITLE_CLASS,
                "whitespace-pre-wrap break-words",
                pending.title ? "text-[var(--text-primary)]" : "text-[var(--text-quaternary)]",
              )}
            >
              {pending.title || "Untitled"}
            </div>
          ) : (
            <SkeletonChain className={cn(PAGE_TITLE_CLASS, "flex h-[1.2em] items-center")}>
              <Skeleton className="h-[0.8em] w-2/3" />
            </SkeletonChain>
          )}
          <div className="mb-2" />
        </div>
        <SkeletonChain>
          {kind === "database" ? <DatabaseSkeleton /> : <PageBodySkeleton />}
        </SkeletonChain>
      </div>
    </article>
  );
}
