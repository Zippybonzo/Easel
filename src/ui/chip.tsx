"use client";

import { cn } from "@/lib/cn";
import { type NotionColor, chipVar, notionColors } from "@/lib/colors";
import { X } from "@/ui/icons";
import type { ReactNode } from "react";

const statusDotVar = (color: string) => {
  const name = notionColors.includes(color as NotionColor) ? color : "default";
  return `var(--color-text-${name === "default" ? "gray" : name})`;
};

export function Chip({
  children,
  color = "default",
  onRemove,
  removeLabel,
  className,
  size = "md",
  variant = "tag",
}: {
  children: ReactNode;
  color?: string;
  onRemove?: () => void;
  /** Names the remove button; defaults to "Remove <text>" when the chip's content is text. */
  removeLabel?: string;
  className?: string;
  size?: "sm" | "md";
  variant?: "tag" | "status";
}) {
  const status = variant === "status";
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center font-normal leading-[18px] text-[var(--text-primary)]",
        status ? "rounded-full" : "rounded-[4px]",
        size === "sm"
          ? "h-[16px] gap-1 px-1.5 text-[11px]"
          : status
            ? "h-[20px] gap-1.5 px-2 text-[13px]"
            : "h-[20px] gap-1 px-1.5 text-[12px]",
        className,
      )}
      style={{ background: chipVar(color) }}
    >
      {status ? (
        <span
          aria-hidden
          className={cn("shrink-0 rounded-full", size === "sm" ? "h-1.5 w-1.5" : "h-2 w-2")}
          style={{ background: statusDotVar(color) }}
        />
      ) : null}
      <span className="truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={
            removeLabel ?? (typeof children === "string" ? `Remove ${children}` : "Remove")
          }
          className="easel-tap-target -mr-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X size={14} />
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
