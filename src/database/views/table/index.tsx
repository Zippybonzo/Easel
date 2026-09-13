"use client";

import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { Checkbox } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, GripVertical, Plus } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { aggregateRows, aggregationShortLabel, formatAggregation } from "../../aggregate";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type { AggregationId, GroupResult, PropertyDTO, RowDTO } from "../../types";
import { BulkActionBar } from "../../ui/bulk-actions";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { propertyIcons } from "../../ui/layout-meta";
import { NewPropertyMenu } from "../../ui/new-property-menu";
import { PropertyMenu } from "../../ui/property-menu";

const ROW_HEIGHTS = { small: 32, medium: 44, large: 60 };

export function TableView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, aggregations, updateView } = store;
  const { readOnly } = useDatabase();
  const parentRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const visibleProps = useMemo(() => {
    if (!database) return [];
    const ids = view?.visibleProperties ?? database.properties.map((p) => p.id);
    const ordered = [...database.properties].sort((a, b) => {
      const ia = ids.indexOf(a.id);
      const ib = ids.indexOf(b.id);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
    return ordered.filter((p) => ids.includes(p.id) || p.type === "title");
  }, [database, view?.visibleProperties]);

  const rowHeight = ROW_HEIGHTS[view?.options.rowHeight ?? "small"];

  if (!database || !view) return null;

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const header = (
    <div
      className="sticky top-0 z-10 flex h-[34px] items-stretch border-b border-[var(--border)] bg-[var(--bg-primary)] text-[14px] text-[var(--text-secondary)]"
      role="row"
    >
      <div className="flex w-8 shrink-0 items-center justify-center">
        <Checkbox
          checked={selected.size > 0 && selected.size === rows.length}
          onCheckedChange={(v) => setSelected(v ? new Set(rows.map((r) => r.id)) : new Set())}
        />
      </div>
      {visibleProps.map((property) => (
        <ColumnHeader key={property.id} property={property} store={store} />
      ))}
      <div className="flex w-10 shrink-0 items-center justify-center">
        <NewPropertyMenu store={store}>
          <button
            type="button"
            className="flex h-6 w-6 items-center justify-center rounded-[4px] hover:bg-[var(--bg-hover)]"
            aria-label="Add a property"
          >
            <Plus size={15} />
          </button>
        </NewPropertyMenu>
      </div>
    </div>
  );

  const renderRows = (list: RowDTO[]) =>
    list.map((row) => (
      <TableRow
        key={row.id}
        row={row}
        properties={visibleProps}
        store={store}
        height={rowHeight}
        selected={selected.has(row.id)}
        onToggleSelect={() => toggleSelected(row.id)}
      />
    ));

  return (
    <div className="relative w-full">
      <div ref={parentRef} className="w-full overflow-x-auto easel-scroll" role="grid">
        <div className="min-w-max">
          {header}
          {groups ? (
            groups.map((group) => (
              <GroupSection
                key={group.key}
                group={group}
                store={store}
                properties={visibleProps}
                collapsed={collapsed.has(group.key)}
                onToggle={() =>
                  setCollapsed((prev) => {
                    const next = new Set(prev);
                    next.has(group.key) ? next.delete(group.key) : next.add(group.key);
                    localStorage.setItem(`easel-collapsed-${view.id}`, JSON.stringify([...next]));
                    return next;
                  })
                }
              >
                {renderRows(group.rows ?? [])}
              </GroupSection>
            ))
          ) : (
            <>
              {renderRows(rows)}
              {!readOnly ? (
                <button
                  type="button"
                  className="flex h-[32px] w-full items-center gap-2 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                  onClick={() => store.createRow()}
                >
                  <Plus size={15} /> New
                </button>
              ) : null}
              <FooterRow
                store={store}
                properties={visibleProps}
                rows={rows}
                aggregations={aggregations}
              />
            </>
          )}
        </div>
      </div>
      {selected.size ? (
        <BulkActionBar
          store={store}
          selected={[...selected]}
          onClear={() => setSelected(new Set())}
        />
      ) : null}
    </div>
  );
}

function ColumnHeader({ property, store }: { property: PropertyDTO; store: DatabaseStore }) {
  const { view, updateView } = store;
  const width = property.width ?? (property.type === "title" ? 280 : 180);
  const resizing = useRef<{ startX: number; startWidth: number } | null>(null);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizing.current = { startX: e.clientX, startWidth: width };
    const move = (ev: MouseEvent) => {
      if (!resizing.current) return;
      const next = Math.max(80, resizing.current.startWidth + ev.clientX - resizing.current.startX);
      const el = document.querySelector<HTMLElement>(`[data-col="${property.id}"]`);
      document.querySelectorAll<HTMLElement>(`[data-col="${property.id}"]`).forEach((n) => {
        n.style.width = `${next}px`;
      });
    };
    const up = async (ev: MouseEvent) => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      if (!resizing.current) return;
      const next = Math.max(80, resizing.current.startWidth + ev.clientX - resizing.current.startX);
      resizing.current = null;
      await apiPatch(`/api/properties/${property.id}`, { width: next });
      store.refresh();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  return (
    <div
      data-col={property.id}
      className="group relative flex shrink-0 items-center gap-1.5 border-r border-[var(--border)] px-2"
      style={{ width }}
      role="columnheader"
    >
      <PropertyMenu property={property} store={store}>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[3px] px-1 py-1 text-left hover:bg-[var(--bg-hover)]"
        >
          <Icon name={propertyIcons[property.type] ?? "Square"} size={14} className="shrink-0" />
          <span className="truncate">{property.name}</span>
        </button>
      </PropertyMenu>
      <div
        onMouseDown={startResize}
        className="absolute right-0 top-0 h-full w-[5px] cursor-col-resize hover:bg-[var(--accent)]"
      />
    </div>
  );
}

function TableRow({
  row,
  properties,
  store,
  height,
  selected,
  onToggleSelect,
}: {
  row: RowDTO;
  properties: PropertyDTO[];
  store: DatabaseStore;
  height: number;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  const { readOnly, updateValue } = useDatabase();
  return (
    <div
      className={cn(
        "group flex items-stretch border-b border-[var(--border)] text-[14px] hover:bg-[var(--bg-hover)]",
        selected && "bg-[var(--accent-bg)]",
      )}
      style={{ minHeight: height }}
      role="row"
    >
      <div className="flex w-8 shrink-0 items-center justify-center">
        <span className="easel-grip opacity-0 transition-opacity group-hover:opacity-100">
          <Checkbox checked={selected} onCheckedChange={onToggleSelect} />
        </span>
      </div>
      {properties.map((property) => (
        <div
          key={property.id}
          data-col={property.id}
          className="flex shrink-0 items-center overflow-hidden border-r border-[var(--border)] px-2 py-[5px]"
          style={{ width: property.width ?? (property.type === "title" ? 280 : 180) }}
          role="gridcell"
        >
          <PropertyCell
            property={property}
            row={row}
            value={row.values[property.id]}
            readOnly={readOnly}
            variant="cell"
            onChange={(value) => updateValue(row.id, property.id, value)}
          />
        </div>
      ))}
      <div className="w-10 shrink-0" />
    </div>
  );
}

function GroupSection({
  group,
  store,
  properties,
  collapsed,
  onToggle,
  children,
}: {
  group: GroupResult;
  store: DatabaseStore;
  properties: PropertyDTO[];
  collapsed: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const { view } = store;
  return (
    <div>
      <div className="sticky left-0 flex h-[36px] items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-primary)] px-2">
        <button
          type="button"
          className="flex h-5 w-5 items-center justify-center rounded-[3px] hover:bg-[var(--bg-hover)]"
          onClick={onToggle}
          aria-label={collapsed ? "Expand group" : "Collapse group"}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span
          className="rounded-[3px] px-1.5 text-[13px] font-medium"
          style={{ background: group.color ? `var(--chip-${group.color})` : "var(--bg-hover)" }}
        >
          {group.label}
        </span>
        <span className="text-[12px] text-[var(--text-tertiary)]">{group.count}</span>
        <button
          type="button"
          className="ml-auto flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
          onClick={() =>
            store.createRow(
              view?.group?.propertyId ? { [view.group.propertyId]: group.key || null } : {},
            )
          }
        >
          <Plus size={13} /> New
        </button>
      </div>
      {!collapsed ? children : null}
    </div>
  );
}

function FooterRow({
  store,
  properties,
  rows,
  aggregations,
}: {
  store: DatabaseStore;
  properties: PropertyDTO[];
  rows: RowDTO[];
  aggregations: Record<string, unknown>;
}) {
  const { view, updateView } = store;
  const configured = view?.options.aggregations ?? {};
  return (
    <div className="flex items-stretch text-[12px] text-[var(--text-tertiary)]">
      <div className="w-8 shrink-0" />
      {properties.map((property) => {
        const agg = (configured[property.id] ?? "none") as AggregationId;
        const core = propertyType(property.type);
        const value = aggregations[property.id] ?? aggregateRows(rows, property, agg);
        return (
          <div
            key={property.id}
            data-col={property.id}
            className="group flex shrink-0 items-center justify-end px-2 py-1"
            style={{ width: property.width ?? (property.type === "title" ? 280 : 180) }}
          >
            <Menu>
              <MenuTrigger asChild>
                <button
                  type="button"
                  className="truncate rounded-[3px] px-1 opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-100 data-[has-value=true]:opacity-100"
                  data-has-value={agg !== "none"}
                >
                  {agg === "none" ? (
                    "Calculate"
                  ) : (
                    <>
                      <span className="mr-1">{aggregationShortLabel[agg] ?? agg}</span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {formatAggregation(agg, value, property)}
                      </span>
                    </>
                  )}
                </button>
              </MenuTrigger>
              <MenuContent align="end">
                <MenuLabel>Calculate</MenuLabel>
                {core.aggregations.map((a) => (
                  <MenuItem
                    key={a}
                    onSelect={() =>
                      updateView({
                        options: { aggregations: { ...configured, [property.id]: a } },
                      })
                    }
                  >
                    {a === "none" ? "None" : (aggregationShortLabel[a] ?? a)}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </div>
        );
      })}
    </div>
  );
}
