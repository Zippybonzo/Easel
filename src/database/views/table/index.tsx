"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { Checkbox } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, GripVertical, Maximize2, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { aggregateRows, aggregationShortLabel, formatAggregation } from "../../aggregate";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type { AggregationId, GroupResult, PropertyDTO, RowDTO } from "../../types";
import { BulkActionBar } from "../../ui/bulk-actions";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { propertyIcons } from "../../ui/layout-meta";
import { LoadMore } from "../../ui/load-more";
import { NewPropertyMenu } from "../../ui/new-property-menu";
import { PropertyMenu } from "../../ui/property-menu";

const ROW_HEIGHTS = { small: 32, medium: 44, large: 60 };

export function TableView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, aggregations, updateView } = store;
  const { readOnly } = useDatabase();
  const parentRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsedLocal, setCollapsedLocal] = useState<Set<string> | null>(null);
  const collapsed = useMemo(
    () => collapsedLocal ?? new Set(view?.group?.collapsed ?? []),
    [collapsedLocal, view?.group?.collapsed],
  );
  const [dragging, setDragging] = useState<RowDTO | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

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

  const sortable = !readOnly && !(view?.sorts.length ?? 0);

  const onDragEnd = async (event: DragEndEvent) => {
    setDragging(null);
    if (!database || !view) return;
    const activeId = String(event.active.id);
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId || overId === activeId) return;

    const list = groups
      ? (groups.find((g) => (g.rows ?? []).some((r) => r.id === activeId))?.rows ?? [])
      : rows;
    const from = list.findIndex((r) => r.id === activeId);
    const to = list.findIndex((r) => r.id === overId);
    if (from < 0 || to < 0) return;

    const groupKey = groups
      ? (groups.find((g) => (g.rows ?? []).some((r) => r.id === activeId))?.key ?? null)
      : null;

    await apiPost("/api/rows/reorder", {
      databaseId: database.pageId,
      pageId: activeId,
      beforeId: from < to ? (list[to + 1]?.id ?? null) : overId,
      afterId: from < to ? overId : (list[to - 1]?.id ?? null),
      groupKey,
      viewId: view.id,
    });
    await store.reloadRows();
  };

  if (!database || !view) return null;

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const header = (
    <div
      className="sticky top-0 z-20 flex h-[34px] items-stretch border-b border-[var(--border)] bg-[var(--bg-primary)] text-[14px] text-[var(--text-secondary)]"
      role="row"
    >
      <div className="flex w-[72px] shrink-0 items-center justify-end pr-1.5">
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

  const renderRows = (list: RowDTO[], groupValues?: Record<string, unknown>) => (
    <SortableContext
      items={list.map((r) => r.id)}
      strategy={verticalListSortingStrategy}
      disabled={!sortable}
    >
      {list.map((row, i) => (
        <TableRow
          key={row.id}
          row={row}
          properties={visibleProps}
          store={store}
          height={rowHeight}
          selected={selected.has(row.id)}
          onToggleSelect={() => toggleSelected(row.id)}
          sortable={sortable}
          onAddBelow={
            readOnly
              ? undefined
              : () => {
                  if (groupValues) return void store.createRow(groupValues);
                  const at = rows.findIndex((r) => r.id === row.id);
                  void store.createRow({}, at < 0 ? i + 1 : at + 1);
                }
          }
        />
      ))}
    </SortableContext>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragStart={(e: DragStartEvent) =>
        setDragging(rows.find((r) => r.id === String(e.active.id)) ?? null)
      }
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
    >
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
                  onToggle={() => {
                    const next = new Set(collapsed);
                    next.has(group.key) ? next.delete(group.key) : next.add(group.key);
                    setCollapsedLocal(next);
                    if (!readOnly && view.group)
                      updateView({ group: { ...view.group, collapsed: [...next] } });
                  }}
                >
                  {renderRows(
                    group.rows ?? [],
                    view.group?.propertyId ? { [view.group.propertyId]: group.key || null } : {},
                  )}
                  {group.nextCursor ? (
                    <LoadMore
                      onLoad={() => store.loadMoreGroup(group.key)}
                      loading={store.loadingMore}
                      className="sticky left-0 border-b border-[var(--border)] px-1"
                    />
                  ) : null}
                </GroupSection>
              ))
            ) : (
              <>
                {renderRows(rows)}
                {store.hasMore ? (
                  <LoadMore
                    onLoad={store.loadMore}
                    loading={store.loadingMore}
                    className="sticky left-0 border-b border-[var(--border)] px-1"
                  />
                ) : null}
                {!readOnly ? (
                  <button
                    type="button"
                    className="easel-hover sticky left-0 flex h-[32px] w-full items-center gap-2 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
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
      <DragOverlay>
        {dragging ? (
          <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-primary)] px-2 py-1 text-[14px] shadow-[var(--shadow-popover)]">
            <GripVertical size={14} className="text-[var(--text-tertiary)]" />
            <span className="truncate">{dragging.title || "Untitled"}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

const columnWidth = (property: PropertyDTO, store: DatabaseStore): number =>
  store.view?.options.columnWidths?.[property.id] ??
  property.width ??
  (property.type === "title" ? 280 : 180);

function ColumnHeader({ property, store }: { property: PropertyDTO; store: DatabaseStore }) {
  const width = columnWidth(property, store);
  const [resizing, setResizing] = useState(false);
  const isTitle = property.type === "title";

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    let next = width;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const apply = (value: number) => {
      next = Math.max(80, value);
      for (const node of document.querySelectorAll<HTMLElement>(`[data-col="${property.id}"]`))
        node.style.width = `${next}px`;
    };

    const move = (ev: PointerEvent) => apply(width + ev.clientX - startX);
    const up = async () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizing(false);
      store.updateView({
        options: {
          columnWidths: { ...(store.view?.options.columnWidths ?? {}), [property.id]: next },
        },
      });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  return (
    <div
      data-col={property.id}
      className={cn(
        "group relative flex shrink-0 items-center gap-1.5 border-r border-[var(--border)] px-2",
        isTitle && "sticky left-0 z-10 bg-[var(--bg-primary)]",
      )}
      style={{ width }}
      role="columnheader"
    >
      <PropertyMenu property={property} store={store}>
        <button
          type="button"
          className="easel-hover flex min-w-0 flex-1 items-center gap-1.5 rounded-[3px] px-1 py-1 text-left hover:bg-[var(--bg-hover)]"
        >
          <Icon name={propertyIcons[property.type] ?? "Square"} size={14} className="shrink-0" />
          <span className="truncate">{property.name}</span>
        </button>
      </PropertyMenu>
      <div
        onPointerDown={startResize}
        className="absolute -right-1 top-0 z-20 h-full w-2 cursor-col-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${property.name}`}
      >
        <span
          className={cn(
            "absolute inset-y-0 left-1 w-0.5 bg-[var(--accent)] transition-opacity duration-150",
            resizing ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
        />
      </div>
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
  sortable,
  onAddBelow,
}: {
  row: RowDTO;
  properties: PropertyDTO[];
  store: DatabaseStore;
  height: number;
  selected: boolean;
  onToggleSelect: () => void;
  sortable: boolean;
  onAddBelow?: () => void;
}) {
  const { readOnly, updateValue, openRow } = useDatabase();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled: !sortable,
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "group flex items-stretch border-b border-[var(--border)] text-[14px]",
        selected ? "bg-[var(--accent-bg)]" : "hover:bg-[var(--bg-hover)]",
        isDragging && "opacity-40",
      )}
      style={{
        minHeight: height,
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      role="row"
    >
      <div className="flex w-[72px] shrink-0 items-center justify-end gap-0.5 pr-1.5">
        {onAddBelow ? (
          <button
            type="button"
            className="easel-hover flex h-5 w-5 items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 transition-opacity duration-100 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100"
            aria-label="Add a row below"
            onClick={onAddBelow}
          >
            <Plus size={15} />
          </button>
        ) : null}
        {sortable ? (
          <button
            type="button"
            className={cn(
              "easel-hover flex h-5 w-5 cursor-grab items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 transition-opacity duration-100 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover:opacity-100 active:cursor-grabbing",
              isDragging && "opacity-100",
            )}
            aria-label={`Reorder ${row.title || "Untitled"}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={14} />
          </button>
        ) : null}
        <span
          className={cn(
            "flex h-5 w-5 items-center justify-center transition-opacity duration-100 group-hover:opacity-100",
            selected ? "opacity-100" : "opacity-0",
          )}
        >
          <Checkbox checked={selected} onCheckedChange={onToggleSelect} />
        </span>
      </div>
      {properties.map((property) => {
        const isTitle = property.type === "title";
        return (
          <div
            key={property.id}
            data-col={property.id}
            className={cn(
              "relative flex shrink-0 items-center overflow-hidden border-r border-[var(--border)] px-2 py-[5px]",
              isTitle &&
                "sticky left-0 z-[5] bg-[var(--bg-primary)] group-hover:bg-[var(--bg-sidebar)]",
              isTitle && selected && "bg-[var(--accent-bg)] group-hover:bg-[var(--accent-bg)]",
            )}
            style={{ width: columnWidth(property, store) }}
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
            {isTitle ? (
              <button
                type="button"
                onClick={() => openRow(row.id)}
                className="easel-hover pointer-events-none absolute inset-y-0 right-1.5 my-auto flex h-[22px] items-center gap-1 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-primary)] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] opacity-0 transition-opacity duration-100 group-hover:pointer-events-auto group-hover:opacity-100 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Maximize2 size={11} /> Open
              </button>
            ) : null}
          </div>
        );
      })}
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
      <div className="w-[72px] shrink-0" />
      {properties.map((property) => {
        const agg = (configured[property.id] ?? "none") as AggregationId;
        const core = propertyType(property.type);
        const value = aggregations[property.id] ?? aggregateRows(rows, property, agg);
        return (
          <div
            key={property.id}
            data-col={property.id}
            className="group flex shrink-0 items-center justify-end px-2 py-1"
            style={{ width: columnWidth(property, store) }}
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
