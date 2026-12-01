"use client";

import { cn } from "@/lib/cn";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * A long list that only draws what is on screen. Rows have a known height, so there is no
 * measuring and no jump; the focused row is kept in view for the keyboard, and `onNearEnd`
 * asks for the next page a few rows before the bottom.
 */
export function VirtualRows<T extends { key: string }>({
  items,
  size,
  focusKey,
  onNearEnd,
  header,
  minWidth,
  children,
  className,
  footer,
}: {
  items: T[];
  size: (item: T) => number;
  focusKey?: string | null;
  onNearEnd?: () => void;
  /** Sticks to the top of the scroller (the table's column headings). */
  header?: ReactNode;
  minWidth?: number;
  children: (item: T, index: number) => ReactNode;
  className?: string;
  footer?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => size(items[i]!),
    getItemKey: (i) => items[i]!.key,
    overscan: 10,
  });

  useEffect(() => {
    if (!focusKey) return;
    const at = items.findIndex((x) => x.key === focusKey);
    if (at >= 0) virtual.scrollToIndex(at, { align: "auto" });
    // Only when focus moves: new rows arriving must not yank the scroll position.
    // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  }, [focusKey]);

  const rows = virtual.getVirtualItems();
  const last = rows.at(-1)?.index ?? 0;
  useEffect(() => {
    if (onNearEnd && items.length > 0 && last >= items.length - 8) onNearEnd();
  }, [last, items.length, onNearEnd]);

  return (
    <div
      ref={scroller}
      className={cn(
        "easel-scroll easel-touch-scroll relative min-h-0 flex-1 overflow-auto",
        className,
      )}
    >
      <div style={{ minWidth }}>
        {header}
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {rows.map((row) => (
            <div
              key={row.key}
              data-index={row.index}
              className="absolute left-0 top-0 w-full"
              style={{ height: row.size, transform: `translateY(${row.start}px)` }}
            >
              {children(items[row.index]!, row.index)}
            </div>
          ))}
        </div>
        {footer}
      </div>
    </div>
  );
}
