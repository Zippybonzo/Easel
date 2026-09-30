"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Skeleton } from "../skeleton";
import { TrashList } from "./trash-list";

export function TrashPopover({ mobile }: { mobile?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<any[] | null>(null);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setPages(null);
          apiGet<{ pages: any[] }>("/api/trash")
            .then((r) => setPages(r.pages))
            .catch(() => setPages([]));
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "easel-hover flex h-[30px] w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 text-[14px]",
            open
              ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]",
          )}
        >
          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
            <Trash2 size={16} />
          </span>
          <span className="flex-1 truncate text-left">Trash</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={mobile ? "top" : "right"}
        align="end"
        sideOffset={8}
        className="w-[min(414px,calc(100vw-24px))] p-3"
      >
        <div className="easel-scroll max-h-[min(520px,70vh)] overflow-y-auto">
          {pages ? (
            <TrashList pages={pages} />
          ) : (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          )}
        </div>
        <div className="mt-2 border-t border-[var(--border)] pt-2 text-[12px] text-[var(--text-tertiary)]">
          Pages in Trash for over 30 days will be automatically deleted.
        </div>
      </PopoverContent>
    </Popover>
  );
}
