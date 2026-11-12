"use client";

import { cn } from "@/lib/cn";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { Plus, Trash2 } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { Tooltip } from "@/ui/tooltip";
import { sortLabel } from "../sorts";
import type { DatabaseStore } from "../store";
import { propertyIcons } from "./layout-meta";

export function SortEditor({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  if (!database || !view) return null;
  const sorts = view.sorts ?? [];

  return (
    <div className="flex flex-col">
      <div className="max-h-[300px] overflow-y-auto easel-scroll p-2">
        {sorts.length ? (
          sorts.map((sort, index) => {
            const property = database.properties.find((p) => p.id === sort.property);
            return (
              <div key={index} className="mb-1 flex items-center gap-1">
                <Select
                  className="w-[150px] shrink-0 overflow-hidden"
                  value={sort.property}
                  onValueChange={(v) =>
                    updateView({
                      sorts: sorts.map((s, i) => (i === index ? { ...s, property: v } : s)),
                    })
                  }
                  options={database.properties.map((p) => ({
                    value: p.id,
                    label: p.name,
                    icon: <Icon name={propertyIcons[p.type] ?? "Square"} size={14} />,
                  }))}
                />
                <Select
                  className="min-w-0 flex-1"
                  value={sort.direction}
                  onValueChange={(v) =>
                    updateView({
                      sorts: sorts.map((s, i) =>
                        i === index ? { ...s, direction: v as "asc" | "desc" } : s,
                      ),
                    })
                  }
                  options={[
                    { value: "asc", label: property ? sortLabel(property, "asc") : "Ascending" },
                    { value: "desc", label: property ? sortLabel(property, "desc") : "Descending" },
                  ]}
                />
                <Tooltip label="Remove sort">
                  <button
                    type="button"
                    className={cn(
                      iconButtonSmClass,
                      "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]",
                    )}
                    onClick={() => updateView({ sorts: sorts.filter((_, i) => i !== index) })}
                    aria-label="Remove sort"
                  >
                    <Trash2 size={14} />
                  </button>
                </Tooltip>
              </div>
            );
          })
        ) : (
          <p className="px-2 py-4 text-center text-[13px] text-[var(--text-secondary)]">
            No sorts yet. Rows keep their manual order.
          </p>
        )}
      </div>
      <div className="flex items-center gap-1 border-t border-[var(--border)] p-2">
        <Button
          size="sm"
          variant="subtle"
          onClick={() => {
            const property =
              database.properties.find((p) => !sorts.some((s) => s.property === p.id)) ??
              database.properties[0];
            if (!property) return;
            updateView({ sorts: [...sorts, { property: property.id, direction: "asc" }] });
          }}
        >
          <Plus size={14} /> Add sort
        </Button>
        {sorts.length ? (
          <Button
            size="sm"
            variant="danger"
            className="ml-auto"
            onClick={() => updateView({ sorts: [] })}
          >
            Delete all
          </Button>
        ) : null}
      </div>
    </div>
  );
}
