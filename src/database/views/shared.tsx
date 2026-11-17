"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { Chip } from "@/ui/chip";
import { useRef } from "react";
import { QuickAddField, type QuickAddHandle } from "../quick-add/field";
import type { PropertyDTO, RowDTO } from "../types";
import { PropertyCell } from "../ui/cells";
import { useDatabase } from "../ui/context";

/** The quiet “+ New” that ends a list of rows or cards; each layout adds its own height. */
export const newRowClass =
  "easel-hover flex items-center gap-1.5 rounded-[6px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

/** Small text buttons in a layout's own toolbar (timeline, calendar, map, feed). */
export const toolbarButtonClass =
  "easel-hover easel-press flex h-7 min-w-0 items-center gap-1.5 rounded-[6px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-40";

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
        "inline-flex h-5 min-w-0 items-center rounded-[4px] px-1.5 text-[13px] font-medium",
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
    <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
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

/**
 * The values that put a new row in the group with `key`, so “New” under a group adds to that
 * group. Groups that are ranges (dates, numbers, text initials) have no single value to give.
 */
export function groupValues(
  property: PropertyDTO | undefined,
  key: string,
): Record<string, unknown> {
  if (!property) return {};
  switch (property.type) {
    case "select":
    case "status":
      return { [property.id]: key || null };
    case "multi_select":
    case "person":
      return { [property.id]: key ? [key] : [] };
    case "checkbox":
      return { [property.id]: key === "true" };
    default:
      return {};
  }
}

/**
 * A row's title as the view should show it: the server's `title`, or the title cell's value
 * while a rename is still on its way, so a card never flashes “Untitled” after it is named.
 */
export function rowTitle(row: RowDTO, titlePropertyId: string | undefined): string {
  if (row.title) return row.title;
  const pending = titlePropertyId ? row.values[titlePropertyId] : undefined;
  return pending ? inlineToPlain(pending) : "";
}

/** Focuses the card or row for `rowId` once it has re-rendered (cards move when they change). */
export function focusRow(rowId: string) {
  requestAnimationFrame(() => {
    const host = document.querySelector<HTMLElement>(`[data-marquee-id="${CSS.escape(rowId)}"]`);
    const target = host?.matches("[tabindex='0']")
      ? host
      : host?.querySelector<HTMLElement>("[data-row-main]");
    target?.focus({ preventScroll: true });
  });
}

/**
 * The title of a card or row that was just added, typed in place as in Notion. Enter, Escape or
 * leaving the field keeps what was typed (an empty name stays “Untitled”); the keys hand focus
 * back to the card, so the next arrow or Enter carries on from there.
 */
export function NewTitle({
  rowId,
  onDone,
  className,
}: {
  rowId: string;
  onDone: () => void;
  className?: string;
}) {
  const { database, updateValue, writeCells, rowById } = useDatabase();
  const done = useRef(false);
  const quick = useRef<QuickAddHandle>(null);
  const finish = (text: string, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    // "Call supplier fri @ada" names the row and fills its date and person (see quick-add).
    const read = quick.current?.read(text, rowById(rowId)?.values);
    const title = (read?.title ?? text).replace(/\s+/g, " ").trim();
    if (read?.count) {
      const named = title ? { [database.titlePropertyId]: plainToInline(title) } : {};
      void writeCells([{ pageId: rowId, values: { ...named, ...read.values } }]);
    } else if (title) void updateValue(rowId, database.titlePropertyId, plainToInline(title));
    onDone();
    if (refocus) focusRow(rowId);
  };
  return (
    <QuickAddField ref={quick}>
      <input
        autoFocus
        data-bare
        aria-label="Name"
        placeholder="Untitled"
        autoComplete="off"
        className={cn(
          "min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:text-[var(--text-tertiary)] [@media(pointer:coarse)]:text-[16px]",
          className,
        )}
        // The card around it drags, opens and selects; typing here must do none of that.
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            finish(e.currentTarget.value, true);
          }
        }}
        onBlur={(e) => finish(e.currentTarget.value, false)}
      />
    </QuickAddField>
  );
}
