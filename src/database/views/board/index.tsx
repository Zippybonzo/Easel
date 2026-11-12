"use client";

import { announceDrag } from "@/collab/peer-drags";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { dragDropAnimation } from "@/lib/motion";
import { fileSrc } from "@/lib/upload";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Dot } from "@/ui/chip";
import { useConfirm } from "@/ui/confirm";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/ui/context-menu";
import { EmptyState } from "@/ui/empty-state";
import { FadeImage } from "@/ui/fade-image";
import { Icon } from "@/ui/icon";
import {
  Calculator,
  ChevronDown,
  ChevronRight,
  Columns3,
  Eye,
  EyeOff,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Trash2,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { ContextMenuEntries, EntriesContextMenu, MenuEntries } from "@/ui/menu-entries";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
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
import { useDndMonitor, useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type MouseEvent, memo, useMemo, useRef, useState } from "react";
import { aggregationShortLabel, formatAggregation } from "../../aggregate";
import { COLUMN_PREFIX, droppedBelow } from "../../board-move";
import { boardGroupableTypes } from "../../groups";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type { AggregationId, GroupResult, PropertyDTO, RowDTO } from "../../types";
import { hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { propertyIcons } from "../../ui/layout-meta";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import type { RowAction } from "../../ui/row-operations";
import { useScrollEdges } from "../../ui/use-scroll-edges";
import { useViewSelection } from "../../ui/use-view-selection";
import { CardProperty, GroupCount, GroupLabel, newRowClass } from "../shared";

type CardSelection = {
  selected: ReadonlySet<string>;
  pick: (e: MouseEvent, id: string) => boolean;
  getSelection: () => string[];
  onRowsChanged: (ids: string[], action: RowAction) => void;
};

// Column controls show on hover, on keyboard focus, while their menu is open and always on touch.
const columnReveal =
  "opacity-0 group-hover/column:opacity-100 group-focus-within/column:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100";

export function BoardView({ store }: { store: DatabaseStore }) {
  const { database, view, groups, rows, updateView, refresh, hiddenGroups } = store;
  const { readOnly } = useDatabase();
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
  const icons = view?.options.pageIcons !== false;
  const cardLook = useMemo(
    () => ({ preview, fitImage, large, icons }),
    [preview, fitImage, large, icons],
  );
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  useScrollEdges(scrollerRef, [!!groupProperty, groups?.length]);
  const order = useMemo(
    () =>
      (groups ?? [])
        .filter((g) => !view?.group?.collapsed?.includes(g.key))
        .flatMap((g) => (g.rows ?? []).map((r) => r.id)),
    [groups, view?.group?.collapsed],
  );
  const selection = useViewSelection({
    store,
    rootRef: scrollerRef,
    order,
    visible: cardProps,
    anchorX: () => scrollerRef.current,
    ready: !!groupProperty,
  });
  const cardSelection = useMemo<CardSelection>(
    () => ({
      selected: selection.selected,
      pick: selection.pick,
      getSelection: selection.getSelection,
      onRowsChanged: selection.onRowsChanged,
    }),
    [selection.selected, selection.pick, selection.getSelection, selection.onRowsChanged],
  );

  if (!database || !view) return null;

  if (!groupProperty) {
    const groupable = database.properties.filter((p) => boardGroupableTypes.includes(p.type));
    return (
      <EmptyState
        compact
        icon={<Columns3 size={16} />}
        title="Choose how to group this board"
        description={
          groupable.length
            ? "Each value of the property you pick becomes a column of cards."
            : "Add a select, status, person or checkbox property to make columns from."
        }
        action={
          groupable.length && !readOnly ? (
            <Menu>
              <MenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="data-[state=open]:bg-[var(--bg-hover)]"
                >
                  Group by
                  <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
                </Button>
              </MenuTrigger>
              <MenuContent>
                {groupable.map((p) => (
                  <MenuItem
                    key={p.id}
                    icon={<Icon name={propertyIcons[p.type] ?? "Square"} size={15} />}
                    onSelect={() => updateView({ group: { propertyId: p.id } })}
                  >
                    {p.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          ) : undefined
        }
      />
    );
  }

  const columns = (groups ?? []).filter(
    (g) => !(view.options.hideEmptyGroups || view.group?.hideEmpty) || g.count > 0,
  );
  const onDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    const { active, over } = event;
    if (!over || readOnly) return;
    const fromKey = active.data.current?.columnKey;
    const toKey = over.data.current?.columnKey;
    if (typeof fromKey !== "string" || typeof toKey !== "string") return;
    const overId = String(over.id);
    void store.moveCard({
      rowId: String(active.id),
      fromKey,
      toKey,
      overId: overId.startsWith(COLUMN_PREFIX) ? null : overId,
      below: droppedBelow(active.rect.current.translated, over.rect),
    });
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(e: DragStartEvent) => {
        const row = rows.find((r) => r.id === String(e.active.id)) ?? null;
        setDragging(row);
        const rect = e.active.rect.current.initial;
        if (row && rect)
          announceDrag(scrollerRef.current, { rowId: row.id, title: row.title, rect });
      }}
      onDragMove={(e) => {
        // Collaborators watch the card travel; the room coalesces these to ten a second.
        const rect = e.active.rect.current.translated;
        const row = rect ? rows.find((r) => r.id === String(e.active.id)) : null;
        if (row && rect)
          announceDrag(scrollerRef.current, { rowId: row.id, title: row.title, rect });
      }}
      onDragEnd={(e) => {
        announceDrag(scrollerRef.current, null);
        onDragEnd(e);
      }}
      onDragCancel={() => {
        announceDrag(scrollerRef.current, null);
        setDragging(null);
      }}
    >
      <div className="relative">
        {selection.bar}
        <div
          ref={scrollerRef}
          data-collab-scroller=""
          className="easel-snap-x easel-touch-scroll easel-edge-fade flex gap-4 overflow-x-auto easel-scroll pb-4 outline-none"
          {...selection.rootProps}
        >
          {columns.map((column) => (
            <BoardColumn
              key={column.key}
              column={column}
              store={store}
              groupProperty={groupProperty}
              cardProps={cardProps}
              cardLook={cardLook}
              selection={cardSelection}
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
      </div>
      <DragOverlay dropAnimation={dragDropAnimation()}>
        {dragging ? <Card row={dragging} cardProps={cardProps} look={cardLook} dragging /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function BoardColumn({
  column,
  store,
  groupProperty,
  cardProps,
  cardLook,
  selection,
}: {
  column: GroupResult;
  store: DatabaseStore;
  groupProperty: PropertyDTO;
  cardProps: PropertyDTO[];
  cardLook: CardLook;
  selection: CardSelection;
}) {
  const { view, updateView, createRow } = store;
  const { readOnly } = useDatabase();
  const { setNodeRef, isOver } = useDroppable({
    id: `${COLUMN_PREFIX}${column.key}`,
    data: { columnKey: column.key },
    disabled: readOnly,
  });
  // The whole column lights up while a card is held over it or over any card in it.
  const [heldOver, setHeldOver] = useState(false);
  useDndMonitor({
    onDragOver: ({ over }) => setHeldOver(over?.data.current?.columnKey === column.key),
    onDragEnd: () => setHeldOver(false),
    onDragCancel: () => setHeldOver(false),
  });
  const targeted = isOver || heldOver;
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
  const [renaming, setRenaming] = useState(false);
  const renameRequested = useRef(false);
  const renameInput = useRef<HTMLInputElement>(null);
  const renameCancelled = useRef(false);
  const { toast } = useToast();
  const confirm = useConfirm();
  const hideGroup = () =>
    updateView({
      group: {
        ...(view!.group ?? { propertyId: groupProperty.id }),
        hidden: [...(view!.group?.hidden ?? []), column.key],
      },
    });

  const option = ["select", "multi_select", "status"].includes(groupProperty.type)
    ? groupProperty.options?.find((o) => o.id === column.key)
    : undefined;
  const optionUrl = option ? `/api/properties/${groupProperty.id}/options/${option.id}` : "";
  const patchOption = async (body: Record<string, unknown>) => {
    try {
      await apiPatch(optionUrl, body);
      store.refresh();
    } catch (e) {
      toast((e as Error).message || "Couldn't update the group", { tone: "error" });
    }
  };
  const deleteGroup = async () => {
    try {
      const usage = await apiGet<{ count: number }>(`${optionUrl}/usage`);
      if (
        usage.count > 0 &&
        !(await confirm({
          title: `Delete “${column.label}”?`,
          description:
            usage.count === 1
              ? "1 card is in this group. The card itself is not deleted."
              : `${usage.count.toLocaleString("en-GB")} cards are in this group. The cards themselves are not deleted.`,
          confirmLabel: "Delete group",
        }))
      )
        return;
      await apiDelete(optionUrl);
      store.refresh();
    } catch (e) {
      toast((e as Error).message || "Couldn't delete the group", { tone: "error" });
    }
  };

  const newCard = () => createRow({ [groupProperty.id]: valueForKey(groupProperty, column.key) });
  const entries: MenuInput[] = [
    !readOnly && { type: "item", label: "New card", icon: <Plus size={15} />, onSelect: newCard },
    !readOnly &&
      option && {
        type: "item",
        label: "Rename",
        icon: <Pencil size={15} />,
        onSelect: () => {
          renameRequested.current = true;
          setRenaming(true);
        },
      },
    !readOnly &&
      option && {
        type: "sub",
        label: "Colour",
        icon: <Palette size={15} />,
        entries: [
          {
            type: "radios",
            value: option.color ?? "default",
            onChange: (color) => void patchOption({ color }),
            options: notionColors.map((color) => ({
              value: color,
              label: color[0]!.toUpperCase() + color.slice(1),
              icon: <Dot color={color} />,
            })),
          },
        ],
      },
    { type: "separator" },
    {
      type: "item",
      label: collapsed ? "Expand group" : "Collapse group",
      icon: <ChevronRight size={15} />,
      onSelect: () => setCollapsed(!collapsed),
    },
    {
      type: "item",
      label: "Hide group",
      icon: <EyeOff size={15} />,
      onSelect: hideGroup,
    },
    {
      type: "sub",
      label: "Calculate",
      icon: <Calculator size={15} />,
      entries: [
        {
          type: "item",
          label: "None",
          onSelect: () => updateView({ options: { aggregation: "none", aggregations: {} } }),
        },
        {
          type: "item",
          label: "Count",
          onSelect: () => updateView({ options: { aggregation: "count_all", aggregations: {} } }),
        },
        { type: "separator" },
        { type: "label", label: "Property" },
        ...(store.database?.properties ?? [])
          .filter((p) => p.type !== "title")
          .map(
            (p): MenuInput => ({
              type: "sub",
              label: p.name,
              icon: <Icon name={propertyIcons[p.type] ?? "Square"} size={15} />,
              entries: propertyType(p.type)
                .aggregations.filter((a) => a !== "none" && a !== "percent_per_group")
                .map(
                  (a): MenuInput => ({
                    type: "item",
                    label: aggregationShortLabel[a] ?? a,
                    onSelect: () =>
                      updateView({ options: { aggregation: a, aggregations: { [p.id]: a } } }),
                  }),
                ),
            }),
          ),
      ],
    },
    !readOnly && option && { type: "separator" },
    !readOnly &&
      option && {
        type: "item",
        label: "Delete group",
        icon: <Trash2 size={15} />,
        danger: true,
        onSelect: () => void deleteGroup(),
      },
  ];

  const focusRename = (event: Event) => {
    if (!renameRequested.current) return;
    renameRequested.current = false;
    event.preventDefault();
    requestAnimationFrame(() => renameInput.current?.focus());
  };

  const commitRename = (value: string) => {
    setRenaming(false);
    const name = value.trim();
    if (renameCancelled.current) {
      renameCancelled.current = false;
      return;
    }
    if (name && name !== column.label) void patchOption({ name });
  };

  if (collapsed)
    return (
      <EntriesContextMenu entries={entries}>
        <div className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-[12px] bg-[var(--bg-sidebar)] py-2">
          <Tooltip label="Expand group" side="right">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label={`Expand ${column.label}`}
              aria-expanded={false}
              className={cn(iconButtonSmClass, "text-[var(--text-tertiary)]")}
            >
              <ChevronRight size={14} />
            </button>
          </Tooltip>
          <span className="max-h-[240px] truncate text-[13px] font-medium [writing-mode:vertical-rl]">
            {column.label}
          </span>
          <GroupCount count={column.count} />
        </div>
      </EntriesContextMenu>
    );

  return (
    <div className="group/column flex w-[260px] shrink-0 flex-col">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="sticky top-0 z-10 mb-2 flex h-8 items-center gap-1.5 bg-[var(--bg-primary)] px-1">
            {renaming ? (
              <Input
                ref={renameInput}
                className="h-7 min-w-0 flex-1"
                defaultValue={column.label}
                aria-label="Group name"
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => commitRename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    renameCancelled.current = true;
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <GroupLabel
                label={column.label}
                color={column.color}
                status={groupProperty.type === "status"}
              />
            )}
            <GroupCount count={column.count} />
            {calculation && calculation.aggregation !== "count_all" ? (
              <span className="min-w-0 truncate text-[12px] text-[var(--text-tertiary)]">
                {aggregationShortLabel[calculation.aggregation] ?? calculation.aggregation}{" "}
                <span className="font-medium tabular-nums text-[var(--text-secondary)]">
                  {calculation.property
                    ? formatAggregation(calculation.aggregation, calculated, calculation.property)
                    : String(calculated ?? "")}
                </span>
              </span>
            ) : null}
            <Menu>
              <Tooltip label="Group options" side="top">
                <MenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(iconButtonSmClass, columnReveal, "ml-auto")}
                    aria-label={`Options for ${column.label}`}
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent onCloseAutoFocus={focusRename}>
                <MenuEntries entries={entries} />
              </MenuContent>
            </Menu>
            {!readOnly ? (
              <Tooltip label="New card" side="top">
                <button
                  type="button"
                  className={cn(iconButtonSmClass, columnReveal)}
                  onClick={newCard}
                  aria-label={`New card in ${column.label}`}
                >
                  <Plus size={14} />
                </button>
              </Tooltip>
            ) : null}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={focusRename}>
          <ContextMenuEntries entries={entries} />
        </ContextMenuContent>
      </ContextMenu>

      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-[40px] flex-col gap-2 rounded-[12px] p-1 transition-colors",
          targeted ? "bg-[var(--accent-bg)]" : "bg-[var(--bg-sidebar)]",
        )}
        style={
          view?.options.colorColumns && column.color && !targeted
            ? { background: `color-mix(in srgb, var(--chip-${column.color}) 45%, transparent)` }
            : undefined
        }
      >
        <SortableContext
          items={(column.rows ?? []).map((r) => r.id)}
          strategy={verticalListSortingStrategy}
        >
          {(column.rows ?? []).map((row) => (
            <SortableCard
              key={row.id}
              row={row}
              columnKey={column.key}
              cardProps={cardProps}
              look={cardLook}
              selected={selection.selected.has(row.id)}
              selection={selection}
            />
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
          <button type="button" className={cn(newRowClass, "h-8")} onClick={newCard}>
            <Plus size={14} aria-hidden /> New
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
          aria-label="Group name"
          placeholder="Group name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            setName("");
            setAdding(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.blur();
          }}
        />
      </form>
    );

  return (
    <button
      type="button"
      className={cn(newRowClass, "h-8 w-[260px] shrink-0 text-left")}
      onClick={() => setAdding(true)}
    >
      <Plus size={14} aria-hidden /> Add a group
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
    <div className="flex w-[220px] shrink-0 flex-col gap-0.5">
      <div className="flex h-8 items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
        Hidden groups
      </div>
      {hidden.map((g) => (
        <EntriesContextMenu
          key={g.key}
          entries={[
            {
              type: "item",
              label: "Show group",
              icon: <Eye size={15} />,
              onSelect: () => onShow(g.key),
            },
          ]}
        >
          <div className="easel-hover flex h-8 items-center gap-1.5 rounded-[8px] pl-2 pr-1 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]">
            <GroupLabel label={g.label} color={g.color} status={status} />
            <GroupCount count={g.count} />
            <Button
              variant="subtle"
              size="xs"
              className="ml-auto shrink-0"
              aria-label={`Show ${g.label}`}
              onClick={() => onShow(g.key)}
            >
              Show
            </Button>
          </div>
        </EntriesContextMenu>
      ))}
    </div>
  );
}

function valueForKey(property: PropertyDTO, key: string): unknown {
  if (property.type === "multi_select" || property.type === "person") return key ? [key] : [];
  if (property.type === "checkbox") return key === "true";
  return key || null;
}

type CardLook = { preview: string; fitImage: boolean; large: boolean; icons: boolean };

function SortableCard({
  row,
  columnKey,
  cardProps,
  look,
  selected,
  selection,
}: {
  row: RowDTO;
  columnKey: string;
  cardProps: PropertyDTO[];
  look: CardLook;
  selected: boolean;
  selection: CardSelection;
}) {
  const { readOnly } = useDatabase();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    data: { columnKey },
    disabled: readOnly,
  });
  return (
    <RowContextMenu
      rowId={row.id}
      getSelection={selection.getSelection}
      onChanged={selection.onRowsChanged}
    >
      <div
        ref={setNodeRef}
        data-marquee-id={row.id}
        data-selected={selected || undefined}
        onClickCapture={(e) => selection.pick(e, row.id)}
        className="easel-row-in rounded-[8px] data-[selected]:ring-2 data-[state=open]:ring-2 data-[selected]:ring-[var(--accent-ring)] data-[state=open]:ring-[var(--accent-ring)]"
        style={{
          transform: CSS.Transform.toString(transform),
          transition,
          opacity: isDragging ? 0.4 : 1,
        }}
        {...attributes}
        {...listeners}
      >
        <Card row={row} cardProps={cardProps} look={look} selected={selected} />
      </div>
    </RowContextMenu>
  );
}

const Card = memo(function Card({
  row,
  cardProps,
  look,
  dragging,
  selected,
}: {
  row: RowDTO;
  cardProps: PropertyDTO[];
  look: CardLook;
  dragging?: boolean;
  selected?: boolean;
}) {
  const { openRow, updateValue } = useDatabase();
  const { preview, fitImage, large, icons } = look;
  const coverFileId =
    preview !== "none" && preview !== "cover"
      ? ((row.values[preview] as string[]) ?? [])[0]
      : row.cover?.fileId;
  const shownProps = cardProps.filter((p) => hasCardValue(p, row.values[p.id]));

  return (
    <div
      data-peer-row={row.id}
      className={cn(
        "cursor-pointer overflow-hidden rounded-[8px] bg-[var(--bg-primary)] transition-shadow",
        // As classes, not an inline style, so the hover shadow can take over.
        dragging
          ? "easel-lift"
          : "shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)]",
      )}
      style={{
        backgroundImage: selected
          ? "linear-gradient(var(--accent-bg), var(--accent-bg))"
          : undefined,
      }}
      onClick={() => openRow(row.id)}
    >
      {coverFileId ? (
        <FadeImage
          src={fileSrc(coverFileId, "medium")}
          alt=""
          className={cn("w-full object-cover", fitImage ? "object-contain" : "")}
          style={{ height: large ? 180 : 120 }}
        />
      ) : null}
      <div className="px-2.5 py-2">
        <div className="flex items-start gap-1.5">
          {icons ? (
            <PageIcon icon={row.icon} size={16} fallback={false} className="mt-0.5" />
          ) : null}
          <span
            className={cn(
              "min-w-0 flex-1 break-words text-[14px] font-medium leading-[20px]",
              !row.title && "text-[var(--text-tertiary)]",
            )}
          >
            {row.title || "Untitled"}
          </span>
        </div>
        {shownProps.length ? (
          <div className="mt-1.5 flex flex-col gap-1">
            {shownProps.map((property) => (
              <CardProperty
                key={property.id}
                property={property}
                row={row}
                onChange={(value) => updateValue(row.id, property.id, value)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
});
