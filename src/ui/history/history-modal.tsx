"use client";

import { cn } from "@/lib/cn";
import { readStorage, writeStorage } from "@/lib/storage";
import { useIsMobile } from "@/lib/use-media-query";
import { useWorkspace } from "@/ui/app/providers";
import type { PageMeta } from "@/ui/app/topbar";
import { Button, iconButtonClass } from "@/ui/button";
import { Dialog, DialogContent } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { History, List, Loader2, X } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./history.css";
import {
  CURRENT,
  type VersionDetail,
  loadMoreVersions,
  loadVersion,
  restoreVersionById,
  setVersionParam,
  useVersionList,
} from "./api";
import { ChangeSummaryCard, SummariseChangesButton, useChangeSummary } from "./change-summary";
import { reasonLabel, versionHeading, versionPhrase } from "./format";
import { type ListEntry, VersionList } from "./version-list";
import { VersionPage } from "./version-page";
import { buildView, changeSummary } from "./view";

const HIGHLIGHT_KEY = "easel-history-highlight";

type Shown = { version: VersionDetail; previous: VersionDetail | null };

/** Changes whenever the rendered document must be rebuilt; the live page also changes as it is edited. */
const documentKeyFor = (version: VersionDetail, previous: VersionDetail | null) =>
  `${version.id}@${version.createdAt}:${previous ? `${previous.id}@${previous.createdAt}` : "plain"}`;

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export default function HistoryModal({ page, versionId }: { page: PageMeta; versionId: string }) {
  const { user } = useWorkspace();
  const router = useRouter();
  const { toast } = useToast();
  const mobile = useIsMobile();
  const list = useVersionList(page.id);
  const [highlight, setHighlight] = useState(() => readStorage(HIGHLIGHT_KEY) === "1");
  const [shown, setShown] = useState<Shown | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [currentAt, setCurrentAt] = useState<string | null>(page.lastEditedAt);
  const [minHeight, setMinHeight] = useState<number | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pendingScroll = useRef<number | null>(null);
  const shownKey = useRef("");

  const saved = useMemo<ListEntry[]>(
    () =>
      list.versions.map((v) => ({
        id: v.id,
        createdAt: v.createdAt,
        reason: v.reason,
        author: v.author,
      })),
    [list.versions],
  );
  const order = useMemo(() => [CURRENT, ...saved.map((entry) => entry.id)], [saved]);

  const index = order.indexOf(versionId);
  const previousId = index >= 0 ? (order[index + 1] ?? null) : null;
  const awaitingPrevious =
    list.status === "loading" || (index >= 0 && !previousId && !!list.nextCursor) || index < 0;

  const close = useCallback(() => setVersionParam(null), []);
  const select = useCallback((id: string) => {
    setVersionParam(id);
    setListOpen(false);
  }, []);

  useEffect(() => {
    if (list.status !== "ready" || list.loadingMore || !list.nextCursor) return;
    if (index < 0 || (highlight && !previousId)) void loadMoreVersions(page.id).catch(() => {});
  }, [list.status, list.loadingMore, list.nextCursor, index, highlight, previousId, page.id]);

  useEffect(() => {
    let live = true;
    const wantPrevious = highlight && previousId ? previousId : null;
    setLoading(true);
    setFailed(null);
    Promise.all([
      loadVersion(page.id, versionId),
      wantPrevious ? loadVersion(page.id, wantPrevious) : Promise.resolve(null),
    ])
      .then(([version, previous]) => {
        if (!live) return;
        const el = scrollRef.current;
        if (el && shownKey.current && shownKey.current !== documentKeyFor(version, previous)) {
          pendingScroll.current = el.scrollTop;
          setMinHeight(el.scrollHeight);
        }
        if (version.id === CURRENT) setCurrentAt(version.createdAt);
        setShown((prev) =>
          prev?.version === version && prev.previous === previous ? prev : { version, previous },
        );
        setLoading(false);
      })
      .catch((error) => {
        if (!live) return;
        setFailed(errorText(error, "This version could not be loaded"));
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [page.id, versionId, previousId, highlight]);

  useEffect(() => {
    if (index < 0) return;
    for (const offset of [-1, 1, 2]) {
      const neighbour = order[index + offset];
      if (neighbour && neighbour !== CURRENT) void loadVersion(page.id, neighbour).catch(() => {});
    }
  }, [index, order, page.id]);

  const onDocumentReady = useCallback(() => {
    const el = scrollRef.current;
    if (el && pendingScroll.current !== null) el.scrollTop = pendingScroll.current;
    pendingScroll.current = null;
    setMinHeight(undefined);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (confirming || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      const next = order[(index < 0 ? 0 : index) + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) select(next);
      else if (event.key === "ArrowDown" && list.nextCursor)
        void loadMoreVersions(page.id).catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, order, index, list.nextCursor, page.id, select]);

  const view = useMemo(
    () => (shown ? buildView(shown.version, shown.previous, highlight && !!shown.previous) : null),
    [shown, highlight],
  );
  const documentKey = shown
    ? documentKeyFor(shown.version, view?.highlighted ? shown.previous : null)
    : "";
  shownKey.current = documentKey;

  const isCurrent = versionId === CURRENT;
  const canRestore = page.canEdit && !page.locked && !isCurrent && !!shown && !failed;
  const restoreHint = !page.canEdit
    ? "You need edit access to restore a version"
    : page.locked
      ? "Unlock this page to restore a version"
      : isCurrent
        ? "This is the version you are looking at on the page"
        : "";
  const noPrevious = !previousId && !awaitingPrevious;
  const aiSummary = useChangeSummary({ pageId: page.id, versionId, previousId, currentAt });

  const afterRestore = useCallback(
    (restored?: VersionDetail) => {
      router.refresh();
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      // The page keeps its own title state, which a refresh only resets when the server value
      // differs from the one it first loaded with.
      if (restored)
        window.dispatchEvent(
          new CustomEvent("easel:page-meta", {
            detail: { id: page.id, title: restored.title, icon: restored.icon ?? null },
          }),
        );
    },
    [page.id, router],
  );

  const undo = useCallback(
    async (id: string) => {
      try {
        await restoreVersionById(page.id, id);
        afterRestore(await loadVersion(page.id, id).catch(() => undefined));
        toast("Restore undone");
      } catch (error) {
        toast(errorText(error, "Could not undo the restore"), { tone: "error" });
      }
    },
    [afterRestore, page.id, toast],
  );

  const restore = async () => {
    if (!shown) return;
    setRestoring(true);
    try {
      const { previousVersionId } = await restoreVersionById(page.id, versionId);
      setConfirming(false);
      close();
      // After the URL change: Next applies a history.replaceState as a restore of the current
      // tree, which would drop a refresh that was still in flight.
      const restored = shown.version;
      setTimeout(() => afterRestore(restored), 0);
      toast(`Restored the version from ${versionPhrase(shown.version.createdAt)}`, {
        tone: "success",
        duration: 8000,
        action: { label: "Undo", onClick: () => void undo(previousVersionId) },
      });
    } catch (error) {
      toast(errorText(error, "Could not restore this version"), { tone: "error" });
    } finally {
      setRestoring(false);
    }
  };

  const toggleHighlight = (next: boolean) => {
    setHighlight(next);
    writeStorage(HIGHLIGHT_KEY, next ? "1" : "0");
  };

  const detail = shown?.version;
  const pending = saved.find((entry) => entry.id === versionId);
  const heading = isCurrent
    ? "Current version"
    : detail && detail.id === versionId
      ? versionHeading(detail.createdAt)
      : pending
        ? versionHeading(pending.createdAt)
        : detail
          ? versionHeading(detail.createdAt)
          : "Version";
  const byline = detail
    ? isCurrent
      ? `Last edited ${versionPhrase(detail.createdAt)}`
      : [detail.author?.name ?? "Unknown", reasonLabel(detail.reason)].filter(Boolean).join(" · ")
    : "";
  const summary = view?.highlighted ? changeSummary(view) : "";

  const listPane = (
    <aside
      className={cn(
        "flex shrink-0 flex-col border-[var(--border)] bg-[var(--bg-primary)]",
        mobile
          ? cn("easel-drawer absolute inset-0 z-20", !listOpen && "hidden")
          : "w-[296px] border-l",
      )}
      aria-label="Versions"
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] pl-4 pr-2">
        <DialogPrimitive.Title className="min-w-0 truncate text-[14px] font-semibold">
          Page history
        </DialogPrimitive.Title>
        <Tooltip
          label={mobile ? "Back to version" : "Close"}
          shortcut={mobile ? undefined : "Escape"}
        >
          <button
            type="button"
            className={cn(iconButtonClass, "easel-tap-target")}
            onClick={mobile ? () => setListOpen(false) : close}
            aria-label={mobile ? "Back to version" : "Close page history"}
          >
            <X size={16} aria-hidden />
          </button>
        </Tooltip>
      </div>
      <div
        data-history-list
        className="easel-scroll easel-touch-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3"
      >
        {list.status === "loading" && !list.versions.length ? (
          <div className="flex flex-col gap-1 pt-2" aria-busy="true">
            <Skeleton className="h-12 w-full" radius={8} />
            <Skeleton className="h-12 w-full" radius={8} />
            <Skeleton className="h-12 w-[80%]" radius={8} />
          </div>
        ) : (
          <VersionList
            variant="modal"
            entries={saved}
            current={{ lastEditedAt: currentAt }}
            selectedId={versionId}
            onSelect={select}
            onPreview={(id) => {
              if (id !== CURRENT) void loadVersion(page.id, id).catch(() => {});
            }}
          />
        )}
        {list.status === "ready" && !saved.length && !list.nextCursor ? (
          <p className="px-2 pt-3 text-[13px] text-[var(--text-tertiary)] [text-wrap:pretty]">
            No earlier versions yet. Easel keeps one at the end of each editing session.
          </p>
        ) : null}
        {list.status === "error" ? (
          <p className="px-2 pt-3 text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Some versions could not be loaded. Close page history and open it again to retry.
          </p>
        ) : null}
        {list.nextCursor ? (
          <Button
            size="sm"
            variant="subtle"
            className="mt-1 w-full"
            loading={list.loadingMore}
            onClick={() =>
              void loadMoreVersions(page.id).catch((error) =>
                toast(errorText(error, "Could not load more versions"), { tone: "error" }),
              )
            }
          >
            Load older versions
          </Button>
        ) : null}
      </div>
    </aside>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        hideClose
        fullScreenOnMobile
        maxWidth={1440}
        aria-describedby={undefined}
        className="flex flex-col md:h-[calc(100dvh-64px)] md:max-h-none"
        onOpenAutoFocus={(event) => {
          const option = document.querySelector<HTMLElement>(
            "[data-history-list] [aria-selected='true']",
          );
          if (!option) return;
          event.preventDefault();
          option.focus({ preventScroll: true });
        }}
      >
        <div className="relative flex min-h-0 flex-1">
          <section className="flex min-w-0 flex-1 flex-col" aria-label="Version preview">
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[var(--border)] px-3 sm:px-4">
              {mobile ? (
                <Button size="sm" variant="subtle" onClick={() => setListOpen(true)}>
                  <List size={14} aria-hidden />
                  Versions
                </Button>
              ) : null}
              <div className="min-w-0 flex-1 truncate text-[14px] leading-5">
                <span className="font-medium text-[var(--text-primary)]">{heading}</span>
                {byline && !mobile ? (
                  <span className="text-[var(--text-secondary)]"> · {byline}</span>
                ) : null}
              </div>
              {loading && shown ? (
                <Loader2
                  size={14}
                  className="easel-spin shrink-0 text-[var(--text-tertiary)]"
                  role="status"
                  aria-label="Loading version"
                />
              ) : null}
              <SummariseChangesButton summary={aiSummary} compact={mobile} />
              <Tooltip label="Nothing earlier to compare with" disabled={!noPrevious} side="bottom">
                <label
                  className={cn(
                    "flex shrink-0 cursor-pointer select-none items-center gap-2 text-[13px] text-[var(--text-secondary)]",
                    noPrevious && "cursor-default opacity-50",
                  )}
                >
                  Highlight changes
                  <Switch
                    checked={highlight && !noPrevious}
                    disabled={noPrevious}
                    onCheckedChange={toggleHighlight}
                  />
                </label>
              </Tooltip>
            </header>
            <div
              ref={scrollRef}
              className="easel-scroll easel-touch-scroll relative min-h-0 flex-1 overflow-y-auto"
            >
              <div
                style={{ minHeight }}
                className={cn(
                  "transition-opacity duration-150",
                  loading && shown ? "opacity-60" : "opacity-100",
                )}
              >
                {failed && !shown ? (
                  <div className="pt-24">
                    <EmptyState
                      icon={<History size={16} aria-hidden />}
                      title="This version is not available"
                      description={failed}
                    />
                  </div>
                ) : view && shown ? (
                  <>
                    <ChangeSummaryCard summary={aiSummary} />
                    <VersionPage
                      view={view}
                      page={page}
                      userId={user.id}
                      documentKey={documentKey}
                      onReady={onDocumentReady}
                    />
                  </>
                ) : (
                  <div className="mx-auto flex max-w-[708px] flex-col gap-3 px-6 pt-24">
                    <Skeleton className="h-10 w-[55%]" />
                    <Skeleton className="mt-4 h-[20px] w-full" />
                    <Skeleton className="h-[20px] w-[90%]" />
                    <Skeleton className="h-[20px] w-[72%]" />
                  </div>
                )}
              </div>
            </div>
          </section>
          {listPane}
        </div>
        <footer className="flex min-h-12 shrink-0 items-center gap-2 border-t border-[var(--border)] px-3 py-2 sm:px-4">
          <div className="mr-auto flex min-w-0 items-center gap-3 text-[13px] text-[var(--text-secondary)]">
            {view?.highlighted ? (
              <>
                <span className="truncate tabular-nums">{summary}</span>
                <span className="hidden shrink-0 items-center gap-2 md:flex" aria-hidden>
                  <ins className="easel-diff-ins px-1">Added</ins>
                  <del className="easel-diff-del px-1">Removed</del>
                </span>
              </>
            ) : (
              <span className="hidden truncate text-[var(--text-tertiary)] md:inline">
                <kbd className="easel-history-kbd">↑</kbd>{" "}
                <kbd className="easel-history-kbd">↓</kbd> to switch versions ·{" "}
                <kbd className="easel-history-kbd">Esc</kbd> to close
              </span>
            )}
          </div>
          <Button variant="outline" size="md" onClick={close}>
            Close
          </Button>
          <Tooltip label={restoreHint} disabled={!restoreHint} side="top">
            <span className="inline-flex">
              <Button
                variant="primary"
                size="md"
                disabled={!canRestore}
                onClick={() => setConfirming(true)}
              >
                Restore version
              </Button>
            </span>
          </Tooltip>
        </footer>

        {confirming ? (
          <div className="easel-overlay absolute inset-0 z-30 bg-[var(--bg-overlay)]" aria-hidden />
        ) : null}
        <Dialog open={confirming} onOpenChange={(open) => !restoring && setConfirming(open)}>
          <DialogContent maxWidth={420} hideClose aria-describedby={undefined}>
            <div className="px-5 pb-2 pt-5">
              <DialogPrimitive.Title className="text-[16px] font-semibold [text-wrap:balance]">
                Restore this version?
              </DialogPrimitive.Title>
              <p className="mt-1.5 text-[14px] leading-5 text-[var(--text-secondary)] [text-wrap:pretty]">
                The page will be replaced with the version from{" "}
                {detail ? versionPhrase(detail.createdAt) : "this point"}. The current page is saved
                to history first, so you can come back to it.
              </p>
            </div>
            <div className="flex justify-end gap-2 px-5 pb-5 pt-3">
              <Button variant="outline" onClick={() => setConfirming(false)} disabled={restoring}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => void restore()} loading={restoring}>
                Restore version
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
