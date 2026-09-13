"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Dialog, DialogContent } from "@/ui/dialog";
import { PageIcon } from "@/ui/page-icon";
import { Skeleton } from "@/ui/skeleton";
import { ChevronDown, ChevronUp, Maximize2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { DatabaseStore } from "../store";
import type { RowDTO } from "../types";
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
  currentUser,
}: {
  store: DatabaseStore;
  pageId: string;
  mode: "side" | "center";
  onClose: () => void;
  currentUser: { id: string; name: string; color: string; avatarUrl: string | null };
}) {
  const router = useRouter();
  const { rows } = store;
  const index = rows.findIndex((r) => r.id === pageId);
  const [document, setDocument] = useState<any[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);

  useEffect(() => {
    setDocument(null);
    apiGet<{ blocks: any[]; canEdit: boolean }>(`/api/pages/${pageId}/document`)
      .then((r) => {
        setDocument(r.blocks);
        setCanEdit(r.canEdit);
      })
      .catch(() => setDocument([]));
  }, [pageId]);

  const row = rows[index];

  const body = (
    <div className="flex h-full flex-col">
      <div className="flex h-[45px] shrink-0 items-center gap-1 border-b border-[var(--border)] px-3">
        <Button size="icon" variant="subtle" onClick={onClose} aria-label="Close">
          <X size={16} />
        </Button>
        <Button
          size="icon"
          variant="subtle"
          disabled={index <= 0}
          onClick={() => rows[index - 1] && store.setViewId === undefined}
          aria-label="Previous row"
        >
          <ChevronUp size={16} />
        </Button>
        <Button
          size="icon"
          variant="subtle"
          disabled={index >= rows.length - 1}
          aria-label="Next row"
        >
          <ChevronDown size={16} />
        </Button>
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          onClick={() => router.push(`/${pageId}`)}
        >
          <Maximize2 size={14} /> Open as full page
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto easel-scroll px-10 py-8">
        <div className="mb-4 flex items-center gap-2">
          <PageIcon icon={row?.icon} size={40} />
          <h1 className="text-[32px] font-bold leading-tight">{row?.title || "Untitled"}</h1>
        </div>
        {row ? <PropertiesStrip store={store} row={row} /> : null}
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

  if (mode === "center")
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent maxWidth={960} className="h-[85vh]" hideClose>
          {body}
        </DialogContent>
      </Dialog>
    );

  return (
    <aside
      className="fixed right-0 top-0 z-40 h-screen w-[min(720px,50vw)] border-l border-[var(--border)] bg-[var(--bg-primary)] easel-slide-in"
      style={{ boxShadow: "var(--shadow-popover)" }}
    >
      {body}
    </aside>
  );
}
