"use client";

import { BasePendingSkeleton } from "@/bases/ui/skeletons";
import { cn } from "@/lib/cn";
import { coverImageUrl } from "@/lib/cover-url";
import { useImageReady } from "@/lib/motion";
import { DEFAULT_PAGE_STYLE } from "@/lib/page-style-core";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { CoverValue } from "../gradients";
import { gradientCss } from "../gradients";
import { PageIcon, type PageIconValue } from "../page-icon";
import { SkeletonChain } from "../reveal";
import { DatabaseSkeleton, PageBodySkeleton, Skeleton } from "../skeleton";
import {
  type NavIntent,
  catchEarlyKeys,
  peekNavigation,
  readFreshTitle,
  stopEarlyKeys,
  writeFreshTitle,
} from "./nav-intent";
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
  // A page being made is empty: no body to wait for, and a title to type into right away.
  const fresh = !!pending?.fresh && kind === "page";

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
        fresh && pending ? (
          <FreshTitle id={pending.id} />
        ) : pending ? (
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
      {fresh ? null : (
        <>
          <span className="sr-only" role="status">
            Loading page
          </span>
          <SkeletonChain>
            {kind === "database" ? <DatabaseSkeleton /> : <PageBodySkeleton />}
          </SkeletonChain>
        </>
      )}
    </PageFrame>
  );
}

const fitHeight = (el: HTMLTextAreaElement) => {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
};

/**
 * A new page's title while the page is being made: it has the caret at once and takes what is
 * typed, which the page claims when it arrives (PageView, `takeFreshTitle`). Looks exactly like
 * the page's own title, so the hand-over can't be seen.
 */
function FreshTitle({ id }: { id: string }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const moved = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    stopEarlyKeys();
    const draft = readFreshTitle(id);
    if (draft) el.value = draft.text;
    else writeFreshTitle(id, el.value, el.value.length);
    fitHeight(el);
    el.focus({ preventScroll: true });
    const caret = Math.min(draft?.caret ?? el.value.length, el.value.length);
    el.setSelectionRange(caret, caret);
    return () => {
      // Going because the page is arriving: keys typed before its own title takes the caret
      // (a frame or so) are kept for it too.
      const pending = peekNavigation();
      const focused = document.activeElement === el || document.activeElement === document.body;
      if (focused && !moved.current && pending?.fresh && readFreshTitle(pending.id))
        catchEarlyKeys(pending.id);
    };
  }, [id]);

  // A menu that made the page puts focus back on its button as it closes; the caret stays here
  // unless the person moves it themselves.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      moved.current = true;
    };
    const onLeave = () => {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        const restored =
          !active || active === document.body || !!active.closest("aside, [role='menu']");
        if (!moved.current && restored && el.isConnected) el.focus({ preventScroll: true });
      });
    };
    document.addEventListener("pointerdown", mark, true);
    el.addEventListener("blur", onLeave);
    const stop = setTimeout(mark, 1000);
    return () => {
      clearTimeout(stop);
      document.removeEventListener("pointerdown", mark, true);
      el.removeEventListener("blur", onLeave);
    };
  }, []);

  return (
    <textarea
      ref={ref}
      data-bare
      data-fresh-title
      rows={1}
      placeholder="Untitled"
      aria-label="Page title"
      className={cn(
        PAGE_TITLE_TEXT_CLASS,
        "resize-none overflow-hidden bg-transparent text-[var(--text-primary)] outline-none placeholder:text-[var(--text-quaternary)]",
      )}
      onInput={(e) => {
        const el = e.currentTarget;
        fitHeight(el);
        writeFreshTitle(id, el.value, el.selectionEnd);
      }}
      onKeyDown={(e) => {
        if (e.key === "Tab") moved.current = true;
        // One line, as on the page; Enter moves on there, so it does nothing here.
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
      }}
    />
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
