"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function Chip({
  children,
  color = "default",
  onRemove,
  className,
  size = "md",
}: {
  children: ReactNode;
  color?: string;
  onRemove?: () => void;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-[3px] font-normal leading-[18px] text-[var(--text-primary)]",
        size === "sm" ? "h-[16px] px-1.5 text-[11px]" : "h-[20px] px-1.5 text-[12px]",
        className,
      )}
      style={{ background: chipVar(color) }}
    >
      <span className="truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label="Remove"
          className="shrink-0 opacity-50 transition-opacity hover:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X size={11} />
        </button>
      ) : null}
    </span>
  );
}

export function Dot({ color }: { color: string }) {
  return (
    <span
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ background: chipVar(color) }}
    />
  );
}
