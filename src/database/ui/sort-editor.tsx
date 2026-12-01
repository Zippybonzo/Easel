"use client";

import { cn } from "@/lib/cn";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { Plus, Trash2 } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { sortLabel } from "../sorts";
import type { DatabaseStore } from "../store";
import { propertyIconOf, propertyIcons } from "./layout-meta";
import { suggestSort } from "./suggest";

export function SortEditor({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  const { toast } = useToast();
  if (!database || !view) return null;
  const sorts = view.sorts ?? [];

  return (
    <div className="flex flex-col">
      <div className="max-h-[300px] overflow-y-auto overscroll-contain easel-scroll p-2">
        {sorts.length ? (
          sorts.map((sort, index) => {
            const property = database.properties.find((p) => p.id === sort.property);
            return (
              <div key={index} className="mb-1 flex items-center gap-1">
                <label className="flex w-[150px] min-w-0 shrink-0">
                  <span className="sr-only">Sort by</span>
                  <Select
                    className="w-full overflow-hidden"
                    value={sort.property}
                    onValueChange={(v) =>
                      updateView({
                        sorts: sorts.map((s, i) => (i === index ? { ...s, property: v } : s)),
                      })
                    }
                    options={database.properties.map((p) => ({
                      value: p.id,
                      label: p.name,
                      icon: <Icon name={propertyIconOf(p)} size={14} />,
                    }))}
                  />
                </label>
                <label className="flex min-w-0 flex-1">
                  <span className="sr-only">Order</span>
                  <Select
                    className="w-full"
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
                      {
                        value: "desc",
                        label: property ? sortLabel(property, "desc") : "Descending",
                      },
                    ]}
                  />
                </label>
                <Tooltip label="Remove sort">
                  <button
                    type="button"
                    className={cn(
                      iconButtonSmClass,
                      "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]",
                    )}
                    onClick={() => updateView({ sorts: sorts.filter((_, i) => i !== index) })}
                    aria-label={property ? `Remove sort by ${property.name}` : "Remove sort"}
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
          // Starts on the likeliest sort (soonest date, priority, newest first) rather than the
          // first column, so it is usually right without opening the menus.
          onClick={() => {
            const next =
              suggestSort(database.properties, sorts) ??
              (database.properties[0]
                ? { property: database.properties[0].id, direction: "asc" as const }
                : null);
            if (next) updateView({ sorts: [...sorts, next] });
          }}
        >
          <Plus size={14} /> Add sort
        </Button>
        {sorts.length ? (
          <Button
            size="sm"
            variant="danger"
            className="ml-auto"
            onClick={() => {
              const before = sorts;
              updateView({ sorts: [] });
              toast("Sorts deleted", {
                action: {
                  label: "Undo",
                  onClick: () => void updateView({ sorts: before }, view.id),
                },
              });
            }}
          >
            Delete all
          </Button>
        ) : null}
      </div>
    </div>
  );
}
