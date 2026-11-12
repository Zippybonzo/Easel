"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Chip } from "@/ui/chip";
import { EmptyState } from "@/ui/empty-state";
import { GripVertical, List, Plus } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type MouseEvent, useMemo, useRef } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell, hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import type { RowAction } from "../../ui/row-operations";
import { useViewSelection } from "../../ui/use-view-selection";

export function ListView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, createRow } = store;
  const { openRow, readOnly, updateValue } = useDatabase();
  const { toast } = useToast();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const sideProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const order = useMemo(
    () => (groups ? groups.flatMap((g) => (g.rows ?? []).map((r) => r.id)) : rows.map((r) => r.id)),
    [rows, groups],
  );
  const empty = !rows.length && !groups && readOnly;
  const selection = useViewSelection({
    store,
    rootRef,
    order,
    visible: sideProps,
    ready: !empty,
  });

  if (!database || !view) return null;

  const sortable = !readOnly && !view.sorts.length;
  const statusGroups =
    database.properties.find((p) => p.id === view.group?.propertyId)?.type === "status";

  const onDragEnd = async (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId || overId === activeId) return;

    const owner = groups?.find((g) => (g.rows ?? []).some((r) => r.id === activeId));
    const list = groups ? (owner?.rows ?? []) : rows;
    const from = list.findIndex((r) => r.id === activeId);
    const to = list.findIndex((r) => r.id === overId);
    if (from < 0 || to < 0) return;

    try {
      await apiPost("/api/rows/reorder", {
        databaseId: database.pageId,
        pageId: activeId,
        beforeId: from < to ? (list[to + 1]?.id ?? null) : overId,
        afterId: from < to ? overId : (list[to - 1]?.id ?? null),
        groupKey: owner?.key ?? null,
        viewId: view.id,
      });
      await store.reloadRows();
    } catch (e) {
      toast((e as Error).message || "Couldn't move the item", { tone: "error" });
    }
  };

  const renderRows = (list: RowDTO[]) => (
    <SortableContext
      items={list.map((r) => r.id)}
      strategy={verticalListSortingStrategy}
      disabled={!sortable}
    >
      {list.map((row) => (
        <ListRow
          key={row.id}
          row={row}
          sideProps={sideProps}
          sortable={sortable}
          icons={view?.options.pageIcons !== false}
          selected={selection.selected.has(row.id)}
          onOpen={(e) => {
            if (!selection.pick(e, row.id)) openRow(row.id);
          }}
          getSelection={selection.getSelection}
          onRowsChanged={selection.onRowsChanged}
          onChange={(propertyId, value) => updateValue(row.id, propertyId, value)}
        />
      ))}
    </SortableContext>
  );

  if (empty) return <EmptyState compact icon={<List size={18} />} title="No items yet" />;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={onDragEnd}
    >
      <div ref={rootRef} className="relative flex flex-col outline-none" {...selection.rootProps}>
        {selection.bar}
        {groups
          ? groups.map((group) => (
              <div key={group.key} className="mb-4">
                <div className="mb-1 flex items-center gap-2">
                  {statusGroups ? (
                    <Chip color={group.color ?? "default"} variant="status">
                      {group.label}
                    </Chip>
                  ) : (
                    <span
                      className="rounded-[3px] px-1.5 py-0.5 text-[13px] font-medium"
                      style={{
                        background: group.color ? `var(--chip-${group.color})` : "var(--bg-hover)",
                      }}
                    >
                      {group.label}
                    </span>
                  )}
                  <span className="text-[12px] text-[var(--text-tertiary)]">{group.count}</span>
                </div>
                {renderRows(group.rows ?? [])}
                {group.nextCursor ? (
                  <LoadMore
                    onLoad={() => store.loadMoreGroup(group.key)}
                    loading={store.loadingMore}
                  />
                ) : null}
              </div>
            ))
          : renderRows(rows)}
        {!groups && store.hasMore ? (
          <LoadMore onLoad={store.loadMore} loading={store.loadingMore} />
        ) : null}
        {!readOnly ? (
          <button
            type="button"
            className="easel-hover flex h-9 items-center gap-1.5 rounded-[4px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            onClick={() => createRow()}
          >
            <Plus size={15} /> New
          </button>
        ) : null}
      </div>
    </DndContext>
  );
}

function ListRow({
  row,
  sideProps,
  sortable,
  icons,
  selected,
  onOpen,
  getSelection,
  onRowsChanged,
  onChange,
}: {
  row: RowDTO;
  sideProps: PropertyDTO[];
  sortable: boolean;
  icons: boolean;
  selected: boolean;
  onOpen: (e: MouseEvent) => void;
  getSelection: () => string[];
  onRowsChanged: (ids: string[], action: RowAction) => void;
  onChange: (propertyId: string, value: unknown) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled: !sortable,
  });

  return (
    <RowContextMenu rowId={row.id} getSelection={getSelection} onChanged={onRowsChanged}>
      <div
        ref={setNodeRef}
        data-marquee-id={row.id}
        style={{ transform: CSS.Transform.toString(transform), transition }}
        className={cn(
          "easel-hover easel-row-in group flex w-full items-center gap-1 rounded-[4px] border-b border-[var(--border)] pr-2",
          selected
            ? "bg-[var(--accent-bg)]"
            : "hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]",
          isDragging && "opacity-40",
        )}
      >
        {sortable ? (
          <button
            type="button"
            className="easel-hover flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-[3px] text-[var(--text-quaternary)] opacity-0 transition-opacity duration-[var(--dur-hover)] hover:text-[var(--text-tertiary)] focus-visible:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
            aria-label={`Reorder ${row.title || "Untitled"}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={14} />
          </button>
        ) : (
          <span className="w-1 shrink-0" />
        )}
        <button
          type="button"
          onClick={onOpen}
          className="easel-list-row-main flex min-w-0 flex-1 items-center gap-2 px-1 py-2 text-left"
        >
          {icons ? <PageIcon icon={row.icon} size={18} /> : null}
          <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
            {row.title || "Untitled"}
          </span>
          <span className="flex shrink-0 items-center gap-3 opacity-80 transition-opacity duration-[var(--dur-hover)] group-hover:opacity-100">
            {sideProps
              .filter((property) => hasCardValue(property, row.values[property.id]))
              .map((property) => (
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
                    onChange={(value) => onChange(property.id, value)}
                  />
                </span>
              ))}
          </span>
        </button>
      </div>
    </RowContextMenu>
  );
}
