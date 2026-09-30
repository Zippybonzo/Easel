"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPatch } from "@/lib/fetcher";
import { useIsMobile } from "@/lib/use-media-query";
import { Button } from "@/ui/button";
import { Dialog, DialogContent } from "@/ui/dialog";
import { PageIcon } from "@/ui/page-icon";
import { Skeleton } from "@/ui/skeleton";
import { ChevronDown, ChevronUp, Maximize2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { DatabaseStore } from "../store";
import type { RowDTO } from "../types";
import { DatabaseContext, useDatabase } from "./context";
import { PropertiesStrip } from "./properties-strip";

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});
const PageEditor = dynamic(() => import("@/editor/editor").then((m) => m.PageEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});

export function RowPeek({
  store,
  pageId,
  mode,
  onClose,
  onNavigate,
  currentUser,
}: {
  store: DatabaseStore;
  pageId: string;
  mode: "side" | "center";
  onClose: () => void;
  onNavigate: (pageId: string) => void;
  currentUser: { id: string; name: string; color: string; avatarUrl: string | null };
}) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const { rows } = store;
  const databaseContext = useDatabase();
  const asideRef = useRef<HTMLElement | null>(null);
  const index = rows.findIndex((r) => r.id === pageId);
  const [fetched, setFetched] = useState<RowDTO | null>(null);
  const [document, setDocument] = useState<any[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [detached, setDetached] = useState<{ title: string; icon: any } | null>(null);

  useEffect(() => {
    setDocument(null);
    apiGet<{ blocks: any[]; canEdit: boolean }>(`/api/pages/${pageId}/document`)
      .then((r) => {
        setDocument(r.blocks);
        setCanEdit(r.canEdit);
      })
      .catch(() => setDocument([]));
  }, [pageId]);

  useEffect(() => {
    setFetched(null);
    if (index >= 0) return setDetached(null);
    setDetached(null);
    apiGet<{ row: RowDTO | null }>(`/api/rows/${pageId}`)
      .then((r) => {
        if (r.row) setFetched(r.row);
        else setDetached({ title: "Untitled", icon: null });
      })
      .catch(() => setDetached({ title: "Untitled", icon: null }));
  }, [pageId, index >= 0]);

  const loadedRow = rows[index];
  const row = loadedRow ?? fetched ?? undefined;
  const title = row?.title ?? detached?.title ?? "";
  const icon = row?.icon ?? detached?.icon ?? null;
  const isTemplate = !loadedRow && !!fetched?.isTemplate;

  useEffect(() => {
    if (mode !== "side" || isMobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || asideRef.current?.contains(target)) return;
      if (
        target.closest(
          "[data-radix-popper-content-wrapper], [data-radix-portal], [role='dialog'], [role='menu'], [role='listbox'], [data-sonner-toast]",
        )
      )
        return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [mode, isMobile, onClose]);

  const body = (
    <div className="flex h-full flex-col">
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 sm:px-3">
        <Button size="icon" variant="subtle" onClick={onClose} aria-label="Close">
          <X size={16} />
        </Button>
        <Button
          size="icon"
          variant="subtle"
          disabled={index <= 0}
          onClick={() => {
            const previous = rows[index - 1];
            if (previous) onNavigate(previous.id);
          }}
          aria-label="Previous row"
        >
          <ChevronUp size={16} />
        </Button>
        <Button
          size="icon"
          variant="subtle"
          disabled={index < 0 || index >= rows.length - 1}
          onClick={() => {
            const next = rows[index + 1];
            if (next) onNavigate(next.id);
          }}
          aria-label="Next row"
        >
          <ChevronDown size={16} />
        </Button>
        {isTemplate ? (
          <span className="ml-2 rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            Template
          </span>
        ) : null}
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          onClick={() => router.push(`/${pageId}`)}
        >
          <Maximize2 size={14} />
          <span className="hidden sm:inline">Open as full page</span>
          <span className="sr-only sm:hidden">Open as full page</span>
        </Button>
      </div>

      <div className="easel-touch-scroll flex-1 overflow-y-auto easel-scroll px-5 py-6 sm:px-10 sm:py-8">
        <div className="mb-4 flex items-center gap-2">
          <PageIcon icon={icon} size={isMobile ? 32 : 40} />
          <h1 className="text-[24px] font-bold leading-tight sm:text-[32px]">
            {title || (isTemplate ? "Untitled template" : "Untitled")}
          </h1>
        </div>
        {loadedRow ? <PropertiesStrip store={store} row={loadedRow} /> : null}
        {!loadedRow && fetched ? (
          <DatabaseContext.Provider
            value={{
              ...databaseContext,
              updateValue: async (id, propertyId, value) => {
                setFetched((prev) =>
                  prev ? { ...prev, values: { ...prev.values, [propertyId]: value } } : prev,
                );
                await apiPatch(`/api/rows/${id}/values`, { values: { [propertyId]: value } });
              },
            }}
          >
            <PropertiesStrip store={store} row={fetched} />
          </DatabaseContext.Provider>
        ) : null}
        <div className="mt-6 border-t border-[var(--border)] pt-4">
          {document === null ? (
            <Skeleton className="h-32 w-full" />
          ) : canEdit ? (
            <PageEditor pageId={pageId} user={currentUser} initialContent={document} editable />
          ) : (
            <ReadOnlyEditor content={document} />
          )}
        </div>
      </div>
    </div>
  );

  // On a phone there is no room beside the rows, so both peek modes take over
  // the screen. `fullScreenOnMobile` keeps the editor at a usable height.
  if (mode === "center" || isMobile)
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          maxWidth={960}
          className={isMobile ? undefined : "h-[85vh]"}
          fullScreenOnMobile
          hideClose
        >
          {body}
        </DialogContent>
      </Dialog>
    );

  return (
    <aside
      ref={asideRef}
      className="easel-slide-in fixed right-0 top-0 z-40 h-dvh w-[min(720px,50vw)] border-l border-[var(--border)] bg-[var(--bg-primary)]"
      style={{ boxShadow: "var(--shadow-popover)" }}
    >
      {body}
    </aside>
  );
}
