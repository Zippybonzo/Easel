"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { Chip } from "@/ui/chip";
import type { PropertyDTO, RowDTO } from "../types";
import { PropertyCell } from "../ui/cells";

/** The quiet “+ New” that ends a list of rows or cards; each layout adds its own height. */
export const newRowClass =
  "easel-hover flex items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]";

/** Small text buttons in a layout's own toolbar (timeline, calendar, map, feed). */
export const toolbarButtonClass =
  "easel-hover easel-press flex h-7 min-w-0 items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-40";

/** The name of a group, drawn the same way above a board column, a table section or a list. */
export function GroupLabel({
  label,
  color,
  status,
  className,
}: {
  label: string;
  color?: string | null;
  status?: boolean;
  className?: string;
}) {
  if (status)
    return (
      <Chip color={color ?? "default"} variant="status" className={cn("min-w-0", className)}>
        {label}
      </Chip>
    );
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-0 items-center rounded-[3px] px-1.5 text-[13px] font-medium",
        className,
      )}
      style={{ background: color ? chipVar(color) : "var(--bg-hover)" }}
    >
      <span className="truncate">{label}</span>
    </span>
  );
}

export function GroupCount({ count, suffix = "" }: { count: number; suffix?: string }) {
  return (
    <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
      {count.toLocaleString("en-GB")}
      {suffix}
    </span>
  );
}

/**
 * One property on a card or list row. Cells size themselves for a table (14px, 24px tall), so
 * this pulls them down to the 12px secondary line a card wants, and names a checkbox, which
 * otherwise says nothing about what it ticks.
 */
export function CardProperty({
  property,
  row,
  onChange,
  className,
}: {
  property: PropertyDTO;
  row: RowDTO;
  onChange: (value: unknown) => void;
  className?: string;
}) {
  const checkbox = property.type === "checkbox";
  return (
    <span
      title={property.name}
      className={cn(
        "min-w-0 text-[12px] leading-[18px] text-[var(--text-secondary)] [&>*]:min-h-[20px]! [&>*]:text-[12px]!",
        checkbox ? "flex items-center gap-1.5 [&>*:first-child]:w-auto!" : "block",
        className,
      )}
    >
      <PropertyCell
        property={property}
        row={row}
        value={row.values[property.id]}
        readOnly
        variant="card"
        onChange={onChange}
      />
      {checkbox ? <span className="truncate">{property.name}</span> : null}
    </span>
  );
}
