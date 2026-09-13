"use client";

import { PageIcon } from "@/ui/page-icon";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import type { DatabaseStore } from "../../store";
import type { RowDTO } from "../../types";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";

export function ListView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, createRow } = store;
  const { openRow, readOnly, updateValue } = useDatabase();

  const sideProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);

  if (!database || !view) return null;

  const renderRows = (list: RowDTO[]) =>
    list.map((row) => (
      <button
        type="button"
        key={row.id}
        onClick={() => openRow(row.id)}
        className="group flex w-full items-center gap-2 border-b border-[var(--border)] px-1 py-2 text-left hover:bg-[var(--bg-hover)]"
      >
        <PageIcon icon={row.icon} size={18} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
          {row.title || "Untitled"}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          {sideProps.map((property) => (
            <span
              key={property.id}
              className="max-w-[200px] text-[13px] text-[var(--text-secondary)]"
            >
              <PropertyCell
                property={property}
                row={row}
                value={row.values[property.id]}
                readOnly
                variant="card"
                onChange={(value) => updateValue(row.id, property.id, value)}
              />
            </span>
          ))}
        </span>
      </button>
    ));

  return (
    <div className="flex flex-col">
      {groups
        ? groups.map((group) => (
            <div key={group.key} className="mb-4">
              <div className="mb-1 flex items-center gap-2">
                <span
                  className="rounded-[3px] px-1.5 text-[13px] font-medium"
                  style={{
                    background: group.color ? `var(--chip-${group.color})` : "var(--bg-hover)",
                  }}
                >
                  {group.label}
                </span>
                <span className="text-[12px] text-[var(--text-tertiary)]">{group.count}</span>
              </div>
              {renderRows(group.rows ?? [])}
            </div>
          ))
        : renderRows(rows)}
      {!readOnly ? (
        <button
          type="button"
          className="flex h-9 items-center gap-1.5 px-1 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
          onClick={() => createRow()}
        >
          <Plus size={15} /> New
        </button>
      ) : null}
    </div>
  );
}
