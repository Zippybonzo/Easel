"use client";

import { Button } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { ChevronDown, ChevronRight, Plus } from "@/ui/icons";
import { useState } from "react";
import type { DatabaseStore } from "../store";
import type { RowDTO } from "../types";
import { PropertyCell } from "./cells";
import { useDatabase } from "./context";
import { propertyIcons } from "./layout-meta";
import { NewPropertyMenu } from "./new-property-menu";
import { PropertyMenu } from "./property-menu";

export function PropertiesStrip({ store, row }: { store: DatabaseStore; row: RowDTO }) {
  const { database } = store;
  const { readOnly, updateValue } = useDatabase();
  const [showHidden, setShowHidden] = useState(false);
  if (!database) return null;

  const properties = database.properties.filter((p) => p.type !== "title");
  const shown = showHidden ? properties : properties.filter((p) => !p.hiddenByDefault);
  const hiddenCount = properties.length - shown.length;

  return (
    <div className="flex flex-col gap-0.5">
      {shown.map((property) => (
        <div key={property.id} className="group flex items-start gap-2">
          <PropertyMenu property={property} store={store} contextMenu>
            <button
              type="button"
              className="flex h-7 w-[180px] shrink-0 items-center gap-1.5 rounded-[4px] px-1.5 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Icon name={propertyIcons[property.type] ?? "Square"} size={15} />
              <span className="truncate">{property.name}</span>
            </button>
          </PropertyMenu>
          <div className="min-h-[28px] min-w-0 flex-1 rounded-[4px] px-1.5 py-1 hover:bg-[var(--bg-hover)]">
            <PropertyCell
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

      <div className="mt-1 flex items-center gap-2">
        <NewPropertyMenu store={store}>
          <button
            type="button"
            className="flex h-7 items-center gap-1.5 rounded-[4px] px-1.5 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus size={15} /> Add a property
          </button>
        </NewPropertyMenu>
        {hiddenCount > 0 || showHidden ? (
          <button
            type="button"
            className="flex h-7 items-center gap-1 rounded-[4px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
            onClick={() => setShowHidden((v) => !v)}
          >
            {showHidden ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {showHidden
              ? "Hide"
              : `${hiddenCount} more ${hiddenCount === 1 ? "property" : "properties"}`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
