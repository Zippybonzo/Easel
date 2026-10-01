"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { fileSrc } from "@/lib/upload";
import { iconButtonSmClass } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Input } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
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
import { memo, useMemo, useState } from "react";
import { aggregationShortLabel, formatAggregation } from "../../aggregate";
import { boardGroupableTypes } from "../../groups";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type { AggregationId, GroupResult, PropertyDTO, RowDTO } from "../../types";
import { PropertyCell, hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";

export function BoardView({ store }: { store: DatabaseStore }) {
  const { database, view, groups, rows, updateView, refresh, hiddenGroups } = store;
  const { readOnly, updateValue } = useDatabase();
  const { toast } = useToast();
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

  const preview = view?.options.cardPreview ?? "none";
  const fitImage = !!view?.options.fitImage;
  const large = view?.options.cardSize === "large";
  const cardLook = useMemo(() => ({ preview, fitImage, large }), [preview, fitImage, large]);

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
              .filter((p) => boardGroupableTypes.includes(p.type))
              .map((p) => (
                <MenuItem key={p.id} onSelect={() => updateView({ group: { propertyId: p.id } })}>
                  {p.name}
                </MenuItem>
              ))}
          </MenuContent>
        </Menu>
      </div>
    );

  const columns = (groups ?? []).filter(
    (g) => !(view.options.hideEmptyGroups || view.group?.hideEmpty) || g.count > 0,
  );
  const droppable = boardGroupableTypes.includes(groupProperty.type);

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
    if (currentKey !== targetKey && droppable) {
      const value = dropValue(groupProperty, row.values[groupProperty.id], currentKey, targetKey);
      await updateValue(rowId, groupProperty.id, value);
    }
    if (!overId.startsWith("column:")) {
      try {
        await apiPost("/api/rows/reorder", {
          databaseId: database.pageId,
          pageId: rowId,
          beforeId: overId,
          groupKey: targetKey,
          viewId: view.id,
        });
        await store.reloadRows();
      } catch (e) {
        toast((e as Error).message || "Couldn't move the card", { tone: "error" });
      }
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
            cardLook={cardLook}
          />
        ))}
        {hiddenGroups.length ? (
          <HiddenGroups
            hidden={hiddenGroups}
            status={groupProperty.type === "status"}
            onShow={(key) =>
              updateView({
                group: {
                  ...(view.group ?? { propertyId: groupProperty.id }),
                  hidden: (view.group?.hidden ?? []).filter((k) => k !== key),
                },
              })
            }
          />
        ) : null}
        {!readOnly ? (
          <AddGroup
            onAdd={async (name) => {
              try {
                await apiPost(`/api/properties/${groupProperty.id}/options`, { name });
                refresh();
              } catch (e) {
                toast((e as Error).message || "Couldn't add the group", { tone: "error" });
              }
            }}
          />
        ) : null}
      </div>
      <DragOverlay>
        {dragging ? <Card row={dragging} cardProps={cardProps} look={cardLook} dragging /> : null}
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
  cardLook,
}: {
  column: GroupResult;
  store: DatabaseStore;
  groupProperty: PropertyDTO;
  cardProps: PropertyDTO[];
  cardLook: CardLook;
}) {
  const { view, updateView, createRow } = store;
  const { readOnly } = useDatabase();
  const { setNodeRef, isOver } = useDroppable({ id: `column:${column.key}` });
  const collapsed = !!view?.group?.collapsed?.includes(column.key);
  const setCollapsed = (next: boolean) => {
    if (!view) return;
    const current = view.group?.collapsed ?? [];
    updateView({
      group: {
        ...(view.group ?? { propertyId: groupProperty.id }),
        collapsed: next
          ? [...new Set([...current, column.key])]
          : current.filter((k) => k !== column.key),
      },
    });
  };
  const calculation = calculationOf(view, store.database?.properties ?? []);
  const calculated = calculation
    ? calculation.property
      ? (column.aggregations?.[calculation.property.id] ?? null)
      : column.count
    : null;

  if (collapsed)
    return (
      <div className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-[10px] bg-[var(--bg-sidebar)] py-2">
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
        {groupProperty.type === "status" ? (
          <Chip color={column.color ?? "default"} variant="status" className="min-w-0">
            {column.label}
          </Chip>
        ) : (
          <span
            className="truncate rounded-[3px] px-1.5 py-0.5 text-[13px] font-medium"
            style={{
              background: column.color ? `var(--chip-${column.color})` : "var(--bg-hover)",
            }}
          >
            {column.label}
          </span>
        )}
        <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">{column.count}</span>
        {calculation && calculation.aggregation !== "count_all" ? (
          <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
            {aggregationShortLabel[calculation.aggregation] ?? calculation.aggregation}{" "}
            <span className="font-medium text-[var(--text-secondary)]">
              {calculation.property
                ? formatAggregation(calculation.aggregation, calculated, calculation.property)
                : String(calculated ?? "")}
            </span>
          </span>
        ) : null}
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
            <MenuSub>
              <MenuSubTrigger>Calculate</MenuSubTrigger>
              <MenuSubContent>
                <MenuItem
                  onSelect={() =>
                    updateView({ options: { aggregation: "none", aggregations: {} } })
                  }
                >
                  None
                </MenuItem>
                <MenuItem
                  onSelect={() =>
                    updateView({ options: { aggregation: "count_all", aggregations: {} } })
                  }
                >
                  Count
                </MenuItem>
                <MenuLabel>Property</MenuLabel>
                {(store.database?.properties ?? [])
                  .filter((p) => p.type !== "title")
                  .map((p) => (
                    <MenuSub key={p.id}>
                      <MenuSubTrigger>{p.name}</MenuSubTrigger>
                      <MenuSubContent>
                        {propertyType(p.type)
                          .aggregations.filter((a) => a !== "none" && a !== "percent_per_group")
                          .map((a) => (
                            <MenuItem
                              key={a}
                              onSelect={() =>
                                updateView({
                                  options: { aggregation: a, aggregations: { [p.id]: a } },
                                })
                              }
                            >
                              {aggregationShortLabel[a] ?? a}
                            </MenuItem>
                          ))}
                      </MenuSubContent>
                    </MenuSub>
                  ))}
              </MenuSubContent>
            </MenuSub>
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
          "flex min-h-[80px] flex-col gap-2 rounded-[10px] p-1 transition-colors duration-150",
          isOver ? "bg-[var(--accent-bg)]" : "bg-[var(--bg-sidebar)]",
        )}
        style={
          view?.options.colorColumns && column.color && !isOver
            ? { background: `color-mix(in srgb, var(--chip-${column.color}) 45%, transparent)` }
            : undefined
        }
      >
        <SortableContext
          items={(column.rows ?? []).map((r) => r.id)}
          strategy={verticalListSortingStrategy}
        >
          {(column.rows ?? []).map((row) => (
            <SortableCard key={row.id} row={row} cardProps={cardProps} look={cardLook} />
          ))}
        </SortableContext>
        {column.nextCursor ? (
          <LoadMore
            onLoad={() => store.loadMoreGroup(column.key)}
            loading={store.loadingMore}
            className="px-1"
          />
        ) : null}
        {!readOnly ? (
          <button
            type="button"
            className="easel-hover flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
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
      className="easel-hover flex h-9 w-[260px] shrink-0 items-center gap-1.5 rounded-[10px] px-2 text-left text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
      onClick={() => setAdding(true)}
    >
      <Plus size={15} /> Add a group
    </button>
  );
}

function calculationOf(
  view: DatabaseStore["view"],
  properties: PropertyDTO[],
): { aggregation: AggregationId; property: PropertyDTO | null } | null {
  const options = view?.options;
  if (!options) return null;
  const [entry] = Object.entries(options.aggregations ?? {});
  if (entry) {
    const property = properties.find((p) => p.id === entry[0]);
    if (property) return { aggregation: entry[1], property };
  }
  if (options.aggregation && options.aggregation !== "none")
    return { aggregation: options.aggregation, property: null };
  return null;
}

function dropValue(
  property: PropertyDTO,
  current: unknown,
  fromKey: string | null,
  toKey: string,
): unknown {
  if (property.type === "multi_select" || property.type === "person") {
    const kept = ((current as string[]) ?? []).filter((k) => k !== fromKey && k !== toKey);
    return toKey ? [...kept, toKey] : kept;
  }
  if (property.type === "checkbox") return toKey === "true";
  return toKey || null;
}

function HiddenGroups({
  hidden,
  status,
  onShow,
}: {
  hidden: GroupResult[];
  status: boolean;
  onShow: (key: string) => void;
}) {
  return (
    <div className="flex w-[220px] shrink-0 flex-col gap-1">
      <div className="px-1 py-1 text-[12px] font-medium text-[var(--text-tertiary)]">
        Hidden groups
      </div>
      {hidden.map((g) => (
        <div
          key={g.key}
          className="flex h-8 items-center gap-1.5 rounded-[8px] px-2 hover:bg-[var(--bg-hover)]"
        >
          {status ? (
            <Chip color={g.color ?? "default"} variant="status" className="min-w-0">
              {g.label}
            </Chip>
          ) : (
            <span
              className="truncate rounded-[3px] px-1.5 text-[13px]"
              style={{ background: g.color ? `var(--chip-${g.color})` : "var(--bg-hover)" }}
            >
              {g.label}
            </span>
          )}
          <span className="text-[12px] text-[var(--text-tertiary)]">{g.count}</span>
          <button
            type="button"
            className="ml-auto text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            onClick={() => onShow(g.key)}
          >
            Show
          </button>
        </div>
      ))}
    </div>
  );
}

function valueForKey(property: PropertyDTO, key: string): unknown {
  if (property.type === "multi_select" || property.type === "person") return key ? [key] : [];
  if (property.type === "checkbox") return key === "true";
  return key || null;
}

type CardLook = { preview: string; fitImage: boolean; large: boolean };

function SortableCard({
  row,
  cardProps,
  look,
}: {
  row: RowDTO;
  cardProps: PropertyDTO[];
  look: CardLook;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
  });
  return (
    <RowContextMenu rowId={row.id}>
      <div
        ref={setNodeRef}
        className="rounded-[8px] data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent-ring)]"
        style={{
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.4 : 1,
        }}
        {...attributes}
        {...listeners}
      >
        <Card row={row} cardProps={cardProps} look={look} />
      </div>
    </RowContextMenu>
  );
}

const Card = memo(function Card({
  row,
  cardProps,
  look,
  dragging,
}: {
  row: RowDTO;
  cardProps: PropertyDTO[];
  look: CardLook;
  dragging?: boolean;
}) {
  const { openRow, updateValue } = useDatabase();
  const { preview, fitImage, large } = look;
  const coverFileId =
    preview !== "none" && preview !== "cover"
      ? ((row.values[preview] as string[]) ?? [])[0]
      : row.cover?.fileId;
  const shownProps = cardProps.filter((p) => hasCardValue(p, row.values[p.id]));

  return (
    <div
      className={cn(
        "cursor-pointer overflow-hidden rounded-[8px] bg-[var(--bg-primary)] transition-shadow duration-150",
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
          className={cn("w-full object-cover", fitImage ? "object-contain" : "")}
          style={{ height: large ? 180 : 120 }}
        />
      ) : null}
      <div className="p-2.5">
        <div className="flex items-start gap-1.5">
          <PageIcon icon={row.icon} size={16} fallback={false} />
          <span className="min-w-0 flex-1 break-words text-[14px] font-medium">
            {row.title || "Untitled"}
          </span>
        </div>
        {shownProps.length ? (
          <div className="mt-1.5 flex flex-col gap-1">
            {shownProps.map((property) => (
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
});
