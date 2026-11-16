"use client";

import { cn } from "@/lib/cn";
import { Icon } from "@/ui/icon";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { type CSSProperties, useEffect, useLayoutEffect, useRef } from "react";
import type { PropertyDTO, RowDTO } from "../types";
import { type CellPatch, bulkEditorOf, bulkPatches, commonValue } from "./bulk-values";
import { PropertyCell } from "./cells";
import { propertyIcons } from "./layout-meta";
import { rowCountLabel } from "./row-operations";

export type BulkEditorProps = {
  property: PropertyDTO;
  rows: RowDTO[];
  onApply: (patches: CellPatch[]) => void;
  onClose: () => void;
  /** Positions the invisible anchor the editor opens from. */
  className?: string;
  style?: CSSProperties;
};

/**
 * A property's own editor (status picker, person picker, date picker…) opened
 * for several rows at once. It starts from the value the rows share and writes
 * only what changed to each of them.
 */
export function BulkPropertyEditor(props: BulkEditorProps) {
  const kind = bulkEditorOf(props.property);
  if (!props.rows.length || !kind) return null;
  if (kind === "toggle") return <ToggleAll {...props} />;
  if (kind === "field") return <FieldEditor {...props} />;
  return <PickerEditor {...props} />;
}

const sampleOf = (rows: RowDTO[], property: PropertyDTO, value: unknown): RowDTO => ({
  ...rows[0]!,
  values: { ...rows[0]!.values, [property.id]: value },
});

function PickerEditor({ property, rows, onApply, onClose, className, style }: BulkEditorProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const opened = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const value = commonValue(property, rows);

  // The cell's own trigger sits invisibly over the button that asked for it,
  // so its popover opens in the right place and behaves exactly as in a cell.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const expanded = () => !!node.querySelector("[aria-expanded=true]");
    if (!opened.current) {
      opened.current = true;
      node.querySelector<HTMLElement>("button:not([disabled])")?.click();
    }
    const observer = new MutationObserver(() => {
      if (!expanded()) close.current();
    });
    observer.observe(node, { attributes: true, subtree: true, attributeFilter: ["aria-expanded"] });
    const frame = requestAnimationFrame(() => {
      if (!expanded()) close.current();
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      ref={ref}
      className={cn("pointer-events-none flex items-stretch opacity-0", className)}
      style={style}
    >
      <PropertyCell
        property={property}
        row={sampleOf(rows, property, value)}
        value={value}
        variant="cell"
        onChange={(next) => onApply(bulkPatches(property, rows, value, next))}
      />
    </div>
  );
}

function FieldEditor({ property, rows, onApply, onClose, className, style }: BulkEditorProps) {
  const value = commonValue(property, rows);
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor asChild>
        <div className={cn("pointer-events-none", className)} style={style} />
      </PopoverAnchor>
      <PopoverContent
        className="w-[280px] max-w-[calc(100vw-24px)] p-2"
        onPointerDownOutside={() => {
          const active = document.activeElement;
          if (active instanceof HTMLElement) active.blur();
        }}
      >
        <div className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
          <Icon name={propertyIcons[property.type] ?? "Square"} size={14} className="shrink-0" />
          <span className="min-w-0 truncate">{property.name}</span>
          <span className="ml-auto shrink-0 font-normal tabular-nums text-[var(--text-tertiary)]">
            {rowCountLabel(rows.length)}
          </span>
        </div>
        <div className="flex min-h-[32px] items-center rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)]">
          <PropertyCell
            property={property}
            row={sampleOf(rows, property, value)}
            value={value}
            variant="field"
            onChange={(next) => {
              onApply(bulkPatches(property, rows, value, next));
              onClose();
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ToggleAll({ property, rows, onApply, onClose }: BulkEditorProps) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const value = commonValue(property, rows);
    onApply(bulkPatches(property, rows, value, value !== true));
    onClose();
  }, []);
  return null;
}
