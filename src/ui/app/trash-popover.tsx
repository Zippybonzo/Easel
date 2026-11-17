"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { Trash2 } from "@/ui/icons";
import { useCallback, useState } from "react";
import { PanelError } from "../panel-error";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Skeleton } from "../skeleton";
import { Tooltip } from "../tooltip";
import { TrashList } from "./trash-list";

export function TrashPopover({
  mobile,
  variant = "row",
}: {
  mobile?: boolean;
  variant?: "row" | "icon";
}) {
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setPages(null);
    setFailed(false);
    apiGet<{ pages: any[] }>("/api/trash")
      .then((r) => setPages(r.pages))
      .catch(() => setFailed(true));
  }, []);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) load();
      }}
    >
      {variant === "icon" ? (
        <Tooltip label="Trash" side="top">
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Trash"
              className={cn(
                "easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]",
                open
                  ? "bg-[var(--sidebar-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-secondary)]",
              )}
            >
              <Trash2 size={16} />
            </button>
          </PopoverTrigger>
        </Tooltip>
      ) : (
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "easel-hover flex h-[30px] w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2 text-[14px]",
              open
                ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)] active:bg-[var(--sidebar-active)]",
            )}
          >
            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
              <Trash2 size={16} />
            </span>
            <span className="flex-1 truncate text-left">Trash</span>
          </button>
        </PopoverTrigger>
      )}
      <PopoverContent
        side={mobile || variant === "icon" ? "top" : "right"}
        align="end"
        sideOffset={8}
        className="w-[min(414px,calc(100vw-24px))] p-3"
      >
        <div className="easel-scroll max-h-[min(520px,70vh)] overflow-y-auto">
          {failed ? (
            <PanelError title="Could not load Trash" onRetry={load} />
          ) : pages ? (
            <TrashList pages={pages} autoFocus onOpenPage={() => setOpen(false)} />
          ) : (
            <div className="flex flex-col" aria-hidden>
              <Skeleton className="mb-3 h-8 w-full" radius={6} />
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex h-9 items-center gap-2.5 px-2">
                  <Skeleton className="h-[18px] w-[18px] shrink-0" />
                  <Skeleton className="h-[13px]" style={{ width: `${62 - row * 14}%` }} />
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="mt-2 border-t border-[var(--border)] px-2 pt-2 text-[12px] leading-[16px] text-[var(--text-tertiary)]">
          Pages in Trash for over 30 days are deleted automatically.
        </div>
      </PopoverContent>
    </Popover>
  );
}
