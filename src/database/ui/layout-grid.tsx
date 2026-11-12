"use client";

import { cn } from "@/lib/cn";
import { Icon } from "@/ui/icon";
import { type ReactNode, useRef } from "react";
import { type LayoutId, layoutIcons, layoutLabels, layoutOrder } from "./layout-meta";

export type GridOption<T extends string> = { id: T; label: string; icon: ReactNode };

const viewOptions: GridOption<LayoutId>[] = layoutOrder.map((id) => ({
  id,
  label: layoutLabels[id],
  icon: null,
}));

/** The view layout picker; pass `options` to reuse the same grid for other icon choices. */
export function LayoutGrid<T extends string = LayoutId>({
  value,
  onSelect,
  columns = 4,
  disabled,
  autoFocus,
  options,
  label = "Layouts",
}: {
  value?: T | null;
  onSelect: (layout: T) => void;
  columns?: 3 | 4;
  disabled?: (layout: T) => boolean;
  autoFocus?: boolean;
  options?: GridOption<T>[];
  label?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const items = options ?? (viewOptions as unknown as GridOption<T>[]);

  const move = (from: number, delta: number) => {
    const next = Math.max(0, Math.min(items.length - 1, from + delta));
    refs.current[next]?.focus();
  };

  return (
    <div
      role="listbox"
      aria-label={label}
      className={cn("grid gap-0.5", columns === 4 ? "grid-cols-4" : "grid-cols-3")}
    >
      {items.map(({ id: layout, label: text, icon }, index) => {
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
              "easel-hover flex h-[62px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[8px] px-0.5 text-[13px] outline-none",
              "hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] disabled:pointer-events-none disabled:opacity-40",
              selected
                ? "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1.5px_var(--accent)] hover:bg-[var(--accent-bg)]"
                : "text-[var(--text-primary)]",
            )}
          >
            {options ? (
              <span className={selected ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"}>
                {icon}
              </span>
            ) : (
              <Icon
                name={layoutIcons[layout as LayoutId]}
                size={16}
                className={selected ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"}
              />
            )}
            <span className="max-w-full truncate leading-[16px]">{text}</span>
          </button>
        );
      })}
    </div>
  );
}
