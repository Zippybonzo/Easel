"use client";

import { cn } from "@/lib/cn";
import { type NotionColor, chipVar, notionColors } from "@/lib/colors";
import { X } from "lucide-react";
import type { ReactNode } from "react";

const statusDotVar = (color: string) => {
  const name = notionColors.includes(color as NotionColor) ? color : "default";
  return `var(--color-text-${name === "default" ? "gray" : name})`;
};

export function Chip({
  children,
  color = "default",
  onRemove,
  className,
  size = "md",
  variant = "tag",
}: {
  children: ReactNode;
  color?: string;
  onRemove?: () => void;
  className?: string;
  size?: "sm" | "md";
  variant?: "tag" | "status";
}) {
  const status = variant === "status";
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center font-normal leading-[18px] text-[var(--text-primary)]",
        status ? "rounded-full" : "rounded-[3px]",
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
