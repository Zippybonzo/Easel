"use client";

import { cn } from "@/lib/cn";
import { Icon } from "@/ui/icon";
import { useRef } from "react";
import { type LayoutId, layoutIcons, layoutLabels, layoutOrder } from "./layout-meta";

export function LayoutGrid({
  value,
  onSelect,
  columns = 4,
  disabled,
  autoFocus,
}: {
  value?: LayoutId | null;
  onSelect: (layout: LayoutId) => void;
  columns?: 3 | 4;
  disabled?: (layout: LayoutId) => boolean;
  autoFocus?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (from: number, delta: number) => {
    const next = Math.max(0, Math.min(layoutOrder.length - 1, from + delta));
    refs.current[next]?.focus();
  };

  return (
    <div
      role="listbox"
      aria-label="Layouts"
      className={cn("grid gap-0.5", columns === 4 ? "grid-cols-4" : "grid-cols-3")}
    >
      {layoutOrder.map((layout, index) => {
        const selected = value === layout;
        const off = disabled?.(layout) ?? false;
        return (
          <button
            key={layout}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="option"
            aria-selected={selected}
            disabled={off}
            autoFocus={autoFocus && (value ? selected : index === 0)}
            data-layout={layout}
            onClick={() => onSelect(layout)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") move(index, 1);
              else if (e.key === "ArrowLeft") move(index, -1);
              else if (e.key === "ArrowDown") move(index, columns);
              else if (e.key === "ArrowUp") move(index, -columns);
              else return;
              e.preventDefault();
            }}
            className={cn(
              "easel-hover flex h-[62px] min-w-0 flex-col items-center justify-center gap-[5px] rounded-[10px] px-0.5 text-[13px] outline-none",
              "hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] disabled:pointer-events-none disabled:opacity-40",
              selected
                ? "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1.5px_var(--accent)] hover:bg-[var(--accent-bg)]"
                : "text-[var(--text-primary)]",
            )}
          >
            <Icon
              name={layoutIcons[layout]}
              size={20}
              className={selected ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"}
            />
            <span className="max-w-full truncate leading-[16px]">{layoutLabels[layout]}</span>
          </button>
        );
      })}
    </div>
  );
}
