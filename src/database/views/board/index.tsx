"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { fileSrc } from "@/lib/upload";
import { iconButtonSmClass } from "@/ui/button";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { aggregateRows, aggregationShortLabel, formatAggregation } from "../../aggregate";
import type { DatabaseStore } from "../../store";
import type { GroupResult, PropertyDTO, RowDTO } from "../../types";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";

export function BoardView({ store }: { store: DatabaseStore }) {
  const { database, view, groups, rows, updateView, refresh } = store;
  const { readOnly, openRow, updateValue } = useDatabase();
  const [dragging, setDragging] = useState<RowDTO | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const groupProperty = useMemo(
    () => database?.properties.find((p) => p.id === view?.group?.propertyId),
    [database, view?.group?.propertyId],
  );

  const cardProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);

  if (!database || !view) return null;

  if (!groupProperty)
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-center">
        <p className="text-[14px] text-[var(--text-secondary)]">
          Choose a property to group this board by.
        </p>
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              className="rounded-[4px] border border-[var(--border-strong)] px-3 py-1.5 text-[14px] hover:bg-[var(--bg-hover)]"
            >
              Group by…
            </button>
          </MenuTrigger>
          <MenuContent>
            {database.properties
              .filter((p) =>
                ["select", "status", "multi_select", "person", "checkbox"].includes(p.type),
              )
              .map((p) => (
                <MenuItem key={p.id} onSelect={() => updateView({ group: { propertyId: p.id } })}>
                  {p.name}
                </MenuItem>
              ))}
          </MenuContent>
        </Menu>
      </div>
    );

  const columns = groups ?? [];

  const onDragEnd = async (event: DragEndEvent) => {
    setDragging(null);
    const rowId = String(event.active.id);
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId) return;
    const targetKey = overId.startsWith("column:")
      ? overId.slice(7)
      : findColumnOf(columns, overId);
    if (targetKey === null || targetKey === undefined) return;
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    const currentKey = findColumnOf(columns, rowId);
    if (currentKey !== targetKey) {
      const value =
        groupProperty.type === "multi_select"
          ? targetKey
            ? [targetKey]
            : []
          : groupProperty.type === "person"
            ? targetKey
              ? [targetKey]
              : []
            : groupProperty.type === "checkbox"
              ? targetKey === "true"
              : targetKey || null;
      await updateValue(rowId, groupProperty.id, value);
    }
    if (!overId.startsWith("column:")) {
      await apiPost("/api/rows/reorder", {
        databaseId: database.pageId,
        pageId: rowId,
        beforeId: overId,
        groupKey: targetKey,
        viewId: view.id,
      });
      refresh();
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(e: DragStartEvent) =>
        setDragging(rows.find((r) => r.id === String(e.active.id)) ?? null)
      }
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <div className="easel-snap-x easel-touch-scroll flex gap-4 overflow-x-auto easel-scroll pb-4">
        {columns.map((column) => (
          <BoardColumn
            key={column.key}
            column={column}
            store={store}
            groupProperty={groupProperty}
            cardProps={cardProps}
          />
        ))}
        {!readOnly ? (
          <AddGroup
            onAdd={async (name) => {
              await apiPost(`/api/properties/${groupProperty.id}/options`, { name });
              refresh();
            }}
          />
        ) : null}
      </div>
      <DragOverlay>
        {dragging ? <Card row={dragging} store={store} cardProps={cardProps} dragging /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function findColumnOf(columns: GroupResult[], rowId: string): string | null {
  for (const column of columns) if (column.rows?.some((r) => r.id === rowId)) return column.key;
  return null;
}

function BoardColumn({
  column,
  store,
  groupProperty,
  cardProps,
}: {
  column: GroupResult;
  store: DatabaseStore;
  groupProperty: PropertyDTO;
  cardProps: PropertyDTO[];
}) {
  const { view, updateView, createRow } = store;
  const { readOnly } = useDatabase();
  const { setNodeRef, isOver } = useDroppable({ id: `column:${column.key}` });
  const [collapsed, setCollapsed] = useState(false);
  const aggregation = view?.options.aggregation ?? "count_all";

  if (collapsed)
    return (
      <div className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-[8px] bg-[var(--bg-sidebar)] py-2">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand column"
          className={iconButtonSmClass}
        >
          <ChevronRight size={14} />
        </button>
        <span className="text-[13px] font-medium [writing-mode:vertical-rl]">{column.label}</span>
        <span className="text-[12px] text-[var(--text-tertiary)]">{column.count}</span>
      </div>
    );

  return (
    <div className="group/column flex w-[260px] shrink-0 flex-col">
      <div className="sticky top-0 z-10 mb-2 flex items-center gap-1.5 bg-[var(--bg-primary)] px-1 py-1">
        <span
          className="truncate rounded-[3px] px-1.5 py-0.5 text-[13px] font-medium"
          style={{ background: column.color ? `var(--chip-${column.color})` : "var(--bg-hover)" }}
        >
          {column.label}
        </span>
        <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">{column.count}</span>
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              className={cn(iconButtonSmClass, "ml-auto opacity-0 group-hover/column:opacity-100")}
              aria-label="Column options"
            >
              <MoreHorizontal size={14} />
            </button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => setCollapsed(true)}>Collapse</MenuItem>
            <MenuItem
              onSelect={() =>
                updateView({
                  group: {
                    ...(view!.group ?? { propertyId: groupProperty.id }),
                    hidden: [...(view!.group?.hidden ?? []), column.key],
                  },
                })
              }
            >
              Hide group
            </MenuItem>
            <MenuLabel>Calculate</MenuLabel>
            {(["count_all", "count_not_empty", "percent_not_empty"] as const).map((a) => (
              <MenuItem key={a} onSelect={() => updateView({ options: { aggregation: a } })}>
                {aggregationShortLabel[a] ?? a}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
        {!readOnly ? (
          <button
            type="button"
            className={cn(iconButtonSmClass, "opacity-0 group-hover/column:opacity-100")}
            onClick={() =>
              createRow({ [groupProperty.id]: valueForKey(groupProperty, column.key) })
            }
            aria-label="Add a card"
          >
            <Plus size={14} />
          </button>
        ) : null}
      </div>

      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-[80px] flex-col gap-2 rounded-[8px] p-1 transition-colors duration-150",
          isOver ? "bg-[var(--accent-bg)]" : "bg-[var(--bg-sidebar)]",
        )}
      >
        <SortableContext
          items={(column.rows ?? []).map((r) => r.id)}
          strategy={verticalListSortingStrategy}
        >
          {(column.rows ?? []).map((row) => (
            <SortableCard key={row.id} row={row} store={store} cardProps={cardProps} />
          ))}
        </SortableContext>
        {!readOnly ? (
          <button
            type="button"
            className="easel-hover flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            onClick={() =>
              createRow({ [groupProperty.id]: valueForKey(groupProperty, column.key) })
            }
          >
            <Plus size={14} /> New
          </button>
        ) : null}
      </div>
    </div>
  );
}

function AddGroup({ onAdd }: { onAdd: (name: string) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  if (adding)
    return (
      <form
        className="w-[260px] shrink-0"
        onSubmit={async (e) => {
          e.preventDefault();
          const value = name.trim();
          setName("");
          setAdding(false);
          if (value) await onAdd(value);
        }}
      >
        <Input
          autoFocus
          placeholder="Group name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            setName("");
            setAdding(false);
          }}
        />
      </form>
    );

  return (
    <button
      type="button"
      className="easel-hover flex h-9 w-[260px] shrink-0 items-center gap-1.5 rounded-[8px] px-2 text-left text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
      onClick={() => setAdding(true)}
    >
      <Plus size={15} /> Add a group
    </button>
  );
}

function valueForKey(property: PropertyDTO, key: string): unknown {
  if (property.type === "multi_select" || property.type === "person") return key ? [key] : [];
  if (property.type === "checkbox") return key === "true";
  return key || null;
}

function SortableCard({
  row,
  store,
  cardProps,
}: {
  row: RowDTO;
  store: DatabaseStore;
  cardProps: PropertyDTO[];
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
  });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
      {...attributes}
      {...listeners}
    >
      <Card row={row} store={store} cardProps={cardProps} />
    </div>
  );
}

function Card({
  row,
  store,
  cardProps,
  dragging,
}: {
  row: RowDTO;
  store: DatabaseStore;
  cardProps: PropertyDTO[];
  dragging?: boolean;
}) {
  const { openRow, updateValue, readOnly } = useDatabase();
  const { view } = store;
  const preview = view?.options.cardPreview ?? "none";
  const coverFileId =
    preview !== "none" && preview !== "cover"
      ? ((row.values[preview] as string[]) ?? [])[0]
      : row.cover?.fileId;

  return (
    <div
      className={cn(
        "cursor-pointer overflow-hidden rounded-[6px] bg-[var(--bg-primary)] transition-shadow duration-150",
        dragging
          ? "rotate-2 shadow-[var(--shadow-popover)]"
          : "hover:shadow-[var(--shadow-card-hover)]",
      )}
      style={{ boxShadow: dragging ? undefined : "var(--shadow-card)" }}
      onClick={() => openRow(row.id)}
    >
      {coverFileId ? (
        <img
          src={fileSrc(coverFileId, "medium")}
          alt=""
          className={cn("w-full object-cover", view?.options.fitImage ? "object-contain" : "")}
          style={{ height: view?.options.cardSize === "large" ? 180 : 120 }}
        />
      ) : null}
      <div className="p-2.5">
        <div className="flex items-start gap-1.5">
          <PageIcon icon={row.icon} size={16} fallback={false} />
          <span className="min-w-0 flex-1 break-words text-[14px] font-medium">
            {row.title || "Untitled"}
          </span>
        </div>
        {cardProps.length ? (
          <div className="mt-1.5 flex flex-col gap-1">
            {cardProps.map((property) => (
              <div key={property.id} className="text-[12px] text-[var(--text-secondary)]">
                <PropertyCell
                  property={property}
                  row={row}
                  value={row.values[property.id]}
                  readOnly
                  variant="card"
                  onChange={(value) => updateValue(row.id, property.id, value)}
                />
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
