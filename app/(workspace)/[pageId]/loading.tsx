"use client";

import { cn } from "@/lib/cn";
import { useNavIntent } from "@/ui/app/nav-intent";
import {
  PAGE_COLUMN_CLASS,
  PAGE_ICON_BOX_CLASS,
  PAGE_ICON_SIZE,
  PAGE_TITLE_CLASS,
  pageColumnStyle,
  pageHeaderPadding,
} from "@/ui/app/page-layout";
import { useShell } from "@/ui/app/shell";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import { Skeleton } from "@/ui/skeleton";
import { useParams } from "next/navigation";
import { useEffect } from "react";

const reveal = { animation: "easel-fade-in 150ms var(--ease-out) 150ms both" };

export default function PageLoading() {
  const params = useParams<{ pageId: string }>();
  const intent = useNavIntent();
  const pending = intent && intent.id === params?.pageId ? intent : null;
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
            <div className={cn(PAGE_TITLE_CLASS, "flex h-[1.2em] items-center")} style={reveal}>
              <Skeleton className="h-[0.8em] w-2/3" />
            </div>
          )}
          <div className="mb-2" />
        </div>
        <div style={reveal}>
          {kind === "database" ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <div className="flex flex-col gap-3 pt-2">
              <Skeleton className="h-[20px] w-full" />
              <Skeleton className="h-[20px] w-[92%]" />
              <Skeleton className="h-[20px] w-[70%]" />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
