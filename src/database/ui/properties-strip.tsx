"use client";

import { cn } from "@/lib/cn";
import { Icon } from "@/ui/icon";
import { ChevronDown, ChevronRight, Plus, WrapText } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import { useState } from "react";
import type { DatabaseStore } from "../store";
import type { RowDTO } from "../types";
import { PropertyCell } from "./cells";
import { useDatabase } from "./context";
import { propertyIcons } from "./layout-meta";
import { NewPropertyMenu } from "./new-property-menu";
import { PropertyMenu } from "./property-menu";
import { useShowInFull } from "./show-in-full";

export function PropertiesStrip({
  store,
  row,
  propertyIds,
  showIcons = true,
  controls = true,
}: {
  store: DatabaseStore;
  row: RowDTO;
  /** Show exactly these properties, in this order (a layout group), instead of the defaults. */
  propertyIds?: string[];
  showIcons?: boolean;
  /** "Add a property" and the hidden-properties toggle. */
  controls?: boolean;
}) {
  const { database } = store;
  const { readOnly, updateValue } = useDatabase();
  const [showHidden, setShowHidden] = useState(false);
  const [inFull, setInFull] = useShowInFull(database?.pageId);
  if (!database) return null;

  const all = database.properties.filter((p) => p.type !== "title");
  const properties = propertyIds
    ? propertyIds.flatMap((id) => all.find((p) => p.id === id) ?? [])
    : all;
  const shown =
    showHidden || propertyIds ? properties : properties.filter((p) => !p.hiddenByDefault);
  const hiddenCount = properties.length - shown.length;

  return (
    <div className="flex flex-col gap-0.5">
      {shown.map((property) => (
        <div key={property.id} className="group flex items-start gap-2">
          <PropertyMenu property={property} store={store} contextMenu>
            <button
              type="button"
              className="easel-hover flex h-7 w-[180px] shrink-0 items-center gap-1.5 rounded-[6px] px-1.5 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] max-sm:w-[132px]"
            >
              {showIcons ? (
                <Icon
                  name={propertyIcons[property.type] ?? "Square"}
                  size={15}
                  className="shrink-0"
                />
              ) : null}
              <span className="truncate">{property.name}</span>
            </button>
          </PropertyMenu>
          {/* 2px above and below a 24px cell: the same 28px as the label beside it. */}
          <div
            className={cn(
              "easel-hover flex min-h-[28px] min-w-0 flex-1 items-center rounded-[6px] px-1.5 py-0.5 text-[14px] hover:bg-[var(--bg-hover)]",
              // Shown in full: text-like values become multi-line fields (`wrapAll`), and names
              // that are cut off elsewhere (people, related pages, files) are written out.
              inFull &&
                "[&_.truncate]:overflow-visible [&_.truncate]:whitespace-normal [&_.truncate]:[overflow-wrap:anywhere]",
            )}
          >
            <PropertyCell
              wrapAll={inFull}
              property={property}
              row={row}
              value={row.values[property.id]}
              readOnly={readOnly}
              variant="field"
              onChange={(value) => updateValue(row.id, property.id, value)}
            />
          </div>
        </div>
      ))}

      {controls ? (
        <div className="mt-1 flex items-center gap-2">
          <NewPropertyMenu store={store}>
            <button
              type="button"
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-1.5 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)]"
            >
              <Plus size={15} className="shrink-0" /> Add a property
            </button>
          </NewPropertyMenu>
          <Tooltip
            label={inFull ? "One line each" : "Show in full"}
            description={
              inFull ? "Each property on one line" : "Every property on as many lines as it needs"
            }
          >
            <button
              type="button"
              aria-pressed={inFull}
              className={cn(
                "easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-1.5 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                inFull && "text-[var(--text-primary)]",
              )}
              onClick={() => setInFull(!inFull)}
            >
              <WrapText size={15} className="shrink-0" />
              {inFull ? "One line each" : "Show in full"}
            </button>
          </Tooltip>
          {hiddenCount > 0 || showHidden ? (
            <button
              type="button"
              aria-expanded={showHidden}
              className="easel-hover flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[14px] tabular-nums text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              onClick={() => setShowHidden((v) => !v)}
            >
              {showHidden ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {showHidden
                ? "Hide properties"
                : `${hiddenCount} more ${hiddenCount === 1 ? "property" : "properties"}`}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
