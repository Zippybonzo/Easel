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
  type Announcements,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type DragStartEvent,
  type DraggableSyntheticListeners,
  type KeyboardCoordinateGetter,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  closestCorners,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useDndMonitor, useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type MouseEvent, memo, useCallback, useMemo, useRef, useState } from "react";
import { aggregationShortLabel, formatAggregation } from "../../aggregate";
import {
  COLUMN_PREFIX,
  type CardSlot,
  type ColumnCards,
  type SlotStep,
  dropForSlot,
  droppedBelow,
  homeSlot,
  nextSlot,
} from "../../board-move";
import { boardGroupableTypes } from "../../groups";
import { propertyType } from "../../properties/registry";
import type { DatabaseStore } from "../../store";
import type { AggregationId, GroupResult, PropertyDTO, RowDTO } from "../../types";
import { hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { propertyIconOf, propertyIcons } from "../../ui/layout-meta";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import type { RowAction } from "../../ui/row-operations";
import { useScrollEdges } from "../../ui/use-scroll-edges";
import { useViewSelection } from "../../ui/use-view-selection";
import {
  CardProperty,
  GroupCount,
  GroupLabel,
  NewTitle,
  focusRow,
  groupValues,
  newRowClass,
  rowTitle,
} from "../shared";

type CardSelection = {
  selected: ReadonlySet<string>;
  pick: (e: MouseEvent, id: string) => boolean;
  getSelection: () => string[];
  onRowsChanged: (ids: string[], action: RowAction) => void;
};

// Column controls show on hover, on keyboard focus, while their menu is open and always on touch.
const columnReveal =
  "opacity-0 group-hover/column:opacity-100 group-focus-within/column:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100";

/** Where a card being moved to another column will land: in front of or after a card, or at the end. */
type DropSlot = { columnKey: string; overId: string | null; below: boolean };

const KEY_STEPS: Record<string, SlotStep> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};
// Space picks a card up and drops it; Enter is left to open the card, as a click does.
const KEYBOARD_CODES = { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter", "Tab"] };

// The gap opening under a card carried into another column eases in; closing it is instant, so a
// drop (which puts the real card there in the same frame) never jumps.
const GAP_EASE = "transform var(--dur-fade) var(--ease-out)";
const CARD_GAP = 8;

const sameSlot = (a: DropSlot | null, b: DropSlot | null) =>
  a === b ||
  (!!a && !!b && a.columnKey === b.columnKey && a.overId === b.overId && a.below === b.below);

export function BoardView({ store }: { store: DatabaseStore }) {
  const { database, view, groups, rows, updateView, refresh, hiddenGroups } = store;
  const { readOnly } = useDatabase();
  const { toast } = useToast();
  const [dragging, setDragging] = useState<RowDTO | null>(null);
  // The card waiting for its name after “New”, typed in place.
  const [naming, setNaming] = useState<string | null>(null);
  const endNaming = useCallback(() => setNaming(null), []);
  // Where a card carried into another column will land: that column opens a gap of its height.
  const [slot, setSlot] = useState<DropSlot | null>(null);
  const [heldHeight, setHeldHeight] = useState(0);
  const slotRef = useRef<DropSlot | null>(null);
  // The board as the keyboard walks it, and the card it is carrying (if the drag started there).
  const board = useRef<ColumnCards[]>([]);
  const held = useRef<{ rowId: string; fromKey: string; at: CardSlot } | null>(null);
  const keyboard = useMemo(
    () => ({
      keyboardCodes: KEYBOARD_CODES,
      // Arrows step from slot to slot (see `nextSlot`) and the card is drawn over the place it
      // will land, so the column it is over and the gap in its own column follow it exactly.
      coordinateGetter: ((event, { context }) => {
        const step = KEY_STEPS[event.code];
        const hold = held.current;
        if (!step || !hold) return;
        event.preventDefault();
        const next = nextSlot(board.current, hold.rowId, hold.at, step);
        if (!next) return;
        const drop = dropForSlot(board.current, hold.rowId, hold.fromKey, next);
        const target = context.droppableRects.get(
          drop.overId ?? `${COLUMN_PREFIX}${next.columnKey}`,
        );
        const card = context.collisionRect;
        if (!target || !card) return;
        hold.at = next;
        if (!drop.overId) return { x: target.left + 4, y: target.top + 4 };
        // Over the gap the column opens: where the card it goes in front of was, or past the last.
        if (drop.below) return { x: target.left, y: target.top + target.height + CARD_GAP };
        const shift = (target.height - card.height) / 2;
        return { x: target.left, y: target.top + Math.min(0, shift) - 1 };
      }) satisfies KeyboardCoordinateGetter,
    }),
    [],
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, keyboard),
  );
  const lookup = useRef({ rows, groups });
  lookup.current = { rows, groups };
  const announcements = useMemo<Announcements>(() => {
    const titleOf = (id: UniqueIdentifier) =>
      lookup.current.rows.find((r) => r.id === String(id))?.title || "Untitled";
    const labelOf = (key: unknown) =>
      lookup.current.groups?.find((g) => g.key === key)?.label ?? "this group";
    const where = (id: UniqueIdentifier, overKey: unknown) => {
      const hold = held.current;
      if (!hold) return labelOf(overKey);
      const column = board.current.find((c) => c.key === hold.at.columnKey);
      const count = (column?.cards.filter((c) => c !== String(id)).length ?? 0) + 1;
      return `${labelOf(hold.at.columnKey)}, ${hold.at.index + 1} of ${count}`;
    };
    return {
      onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
      onDragOver: ({ active, over }) =>
        over
          ? `${titleOf(active.id)}: ${where(active.id, over.data.current?.columnKey)}.`
          : undefined,
      onDragEnd: ({ active, over }) =>
        over
          ? `Dropped ${titleOf(active.id)} in ${where(active.id, over.data.current?.columnKey)}.`
          : `${titleOf(active.id)} was put back.`,
      onDragCancel: ({ active }) => `${titleOf(active.id)} was put back.`,
    };
  }, []);

  const groupProperty = useMemo(
    () => database?.properties.find((p) => p.id === view?.group?.propertyId),
    [database, view?.group?.propertyId],
  );

  const visibleProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);
  // The column already says what the grouping property is, so the card doesn't repeat it.
  const cardProps = useMemo(
    () => visibleProps.filter((p) => p.id !== view?.group?.propertyId),
    [visibleProps, view?.group?.propertyId],
  );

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
    visible: visibleProps,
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
                    icon={<Icon name={propertyIconOf(p)} size={15} />}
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
  board.current = columns
    .filter((g) => !view.group?.collapsed?.includes(g.key))
    .map((g) => ({ key: g.key, cards: (g.rows ?? []).map((r) => r.id) }));
  const sorted = !!(view.sorts.length || store.localState.sorts?.length);

  const showSlot = (next: DropSlot | null) => {
    if (sameSlot(slotRef.current, next)) return;
    slotRef.current = next;
    setSlot(next);
  };
  const trackSlot = (event: DragMoveEvent) => {
    const { active, over } = event;
    const fromKey = active.data.current?.columnKey;
    let next: DropSlot | null = null;
    const hold = held.current;
    if (hold) {
      const drop = dropForSlot(board.current, hold.rowId, hold.fromKey, hold.at);
      next = { columnKey: drop.toKey, overId: drop.overId, below: drop.below };
    } else if (over && typeof over.data.current?.columnKey === "string") {
      const overId = String(over.id);
      next = {
        columnKey: over.data.current.columnKey,
        overId: overId.startsWith(COLUMN_PREFIX) ? null : overId,
        below: droppedBelow(active.rect.current.translated, over.rect),
      };
    }
    // Its own column opens a gap where it will go; a sorted view decides the place itself.
    showSlot(next && next.columnKey !== fromKey && !sorted ? next : null);
  };
  const endHold = () => {
    held.current = null;
    showSlot(null);
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    const hold = held.current;
    endHold();
    if (hold) {
      if (readOnly) return;
      void store.moveCard(dropForSlot(board.current, hold.rowId, hold.fromKey, hold.at));
      focusRow(hold.rowId);
      return;
    }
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
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: readOnly
            ? "Press Enter to open this card."
            : "Press Enter to open this card. To move it, press Space, then use the up and down arrows to change its place and the left and right arrows to move it to another group. Press Space again to drop it, or Escape to put it back.",
        },
      }}
      onDragStart={(e: DragStartEvent) => {
        const row = rows.find((r) => r.id === String(e.active.id)) ?? null;
        setDragging(row);
        const fromKey = e.active.data.current?.columnKey;
        const at =
          row && e.activatorEvent instanceof KeyboardEvent && typeof fromKey === "string"
            ? homeSlot(board.current, row.id, fromKey)
            : null;
        held.current = row && at ? { rowId: row.id, fromKey: fromKey as string, at } : null;
        const rect = e.active.rect.current.initial;
        // The gap a column opens for it is the card's own height (measured before it lifts).
        const node = scrollerRef.current?.querySelector(
          `[data-marquee-id="${globalThis.CSS.escape(String(e.active.id))}"]`,
        );
        setHeldHeight(node?.getBoundingClientRect().height ?? rect?.height ?? 0);
        if (row && rect)
          announceDrag(scrollerRef.current, { rowId: row.id, title: row.title, rect });
      }}
      onDragMove={(e) => {
        trackSlot(e);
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
        const hold = held.current;
        endHold();
        if (hold) focusRow(hold.rowId);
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
              slot={slot?.columnKey === column.key ? slot : null}
              gapHeight={heldHeight}
              naming={naming}
              onNaming={setNaming}
              endNaming={endNaming}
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
                  toast((e as Error).message || "Couldn’t add the group", { tone: "error" });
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
  slot,
  gapHeight,
  naming,
  onNaming,
  endNaming,
}: {
  column: GroupResult;
  store: DatabaseStore;
  groupProperty: PropertyDTO;
  cardProps: PropertyDTO[];
  cardLook: CardLook;
  selection: CardSelection;
  slot: DropSlot | null;
  gapHeight: number;
  naming: string | null;
  onNaming: (rowId: string) => void;
  endNaming: () => void;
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
  // A card carried in from another column opens a gap where it will land (see `planBoardMove`).
  const cards = column.rows ?? [];
  const gap = slot && gapHeight ? gapHeight + CARD_GAP : 0;
  const landsAt = !slot?.overId
    ? cards.length
    : (() => {
        const at = cards.findIndex((r) => r.id === slot.overId);
        return at < 0 ? cards.length : at + (slot.below ? 1 : 0);
      })();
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
      toast((e as Error).message || "Couldn’t update the group", { tone: "error" });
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
      toast((e as Error).message || "Couldn’t delete the group", { tone: "error" });
    }
  };

  // The new card lands in this group with its name ready to type, as in Notion.
  const newCard = async () => {
    const row = await createRow(groupValues(groupProperty, column.key));
    if (row) onNaming(row.id);
  };
  const entries: MenuInput[] = [
    !readOnly && {
      type: "item",
      label: "New card",
      icon: <Plus size={15} />,
      onSelect: () => void newCard(),
    },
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
              icon: <Icon name={propertyIconOf(p)} size={15} />,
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
        <div className="flex w-10 shrink-0 flex-col items-center gap-2 rounded-[8px] bg-[var(--bg-sidebar)] py-2">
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
                  onClick={() => void newCard()}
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
          "flex min-h-[40px] flex-col gap-2 rounded-[8px] p-1 transition-colors",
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
          {cards.map((row, i) => (
            <SortableCard
              key={row.id}
              row={row}
              columnKey={column.key}
              cardProps={cardProps}
              look={cardLook}
              selected={selection.selected.has(row.id)}
              selection={selection}
              shift={gap && i >= landsAt ? gap : 0}
              naming={naming === row.id}
              endNaming={endNaming}
            />
          ))}
        </SortableContext>
        {/* Room for the cards that slid down to make the gap, so the column grows with them. */}
        {gap ? <div aria-hidden className="shrink-0" style={{ height: gapHeight }} /> : null}
        {column.nextCursor ? (
          <LoadMore
            onLoad={() => store.loadMoreGroup(column.key)}
            loading={store.loadingMore}
            className="px-1"
          />
        ) : null}
        {!readOnly ? (
          <button type="button" className={cn(newRowClass, "h-8")} onClick={() => void newCard()}>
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
  // Skips calculations on deleted properties, so the first live one is still shown.
  for (const [id, aggregation] of Object.entries(options.aggregations ?? {})) {
    const property = properties.find((p) => p.id === id);
    if (property) return { aggregation, property };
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
      <div className="flex h-8 items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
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
          <div className="easel-hover flex h-8 items-center gap-1.5 rounded-[6px] pl-2 pr-1 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]">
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

// The first file of a files property's value, if it holds any.
const firstFile = (value: unknown): string | undefined =>
  Array.isArray(value) ? (value[0] as string | undefined) : undefined;

type CardLook = { preview: string; fitImage: boolean; large: boolean; icons: boolean };

function SortableCard({
  row,
  columnKey,
  cardProps,
  look,
  selected,
  selection,
  shift,
  naming,
  endNaming,
}: {
  row: RowDTO;
  columnKey: string;
  cardProps: PropertyDTO[];
  look: CardLook;
  selected: boolean;
  selection: CardSelection;
  shift: number;
  naming: boolean;
  endNaming: () => void;
}) {
  const { readOnly, openRow } = useDatabase();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    data: { columnKey },
    disabled: readOnly,
  });
  const { onKeyDown: pickUp, ...press } = (listeners ??
    {}) as NonNullable<DraggableSyntheticListeners>;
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
        className="easel-row-in rounded-[var(--radius-md)] data-[selected]:ring-2 data-[state=open]:ring-2 data-[selected]:ring-[var(--accent-ring)] data-[state=open]:ring-[var(--accent-ring)]"
        style={{
          transform: shift ? `translate3d(0, ${shift}px, 0)` : CSS.Transform.toString(transform),
          transition: shift ? GAP_EASE : transition,
          opacity: isDragging ? 0.4 : 1,
        }}
        {...attributes}
        {...press}
        onKeyDown={(e) => {
          pickUp?.(e);
          if (e.defaultPrevented || e.target !== e.currentTarget || isDragging) return;
          // Enter opens the card as a click does; Space picks it up (or opens it when it can't move).
          if (e.key === "Enter" || (readOnly && e.key === " ")) {
            e.preventDefault();
            openRow(row.id);
          }
        }}
      >
        <Card
          row={row}
          cardProps={cardProps}
          look={look}
          selected={selected}
          naming={naming}
          endNaming={endNaming}
        />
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
  naming,
  endNaming,
}: {
  row: RowDTO;
  cardProps: PropertyDTO[];
  look: CardLook;
  dragging?: boolean;
  selected?: boolean;
  naming?: boolean;
  endNaming?: () => void;
}) {
  const { database, openRow, updateValue } = useDatabase();
  const title = rowTitle(row, database.titlePropertyId);
  const { preview, fitImage, large, icons } = look;
  const coverFileId =
    preview !== "none" && preview !== "cover" ? firstFile(row.values[preview]) : row.cover?.fileId;
  const shownProps = cardProps.filter((p) => hasCardValue(p, row.values[p.id]));

  return (
    <div
      data-peer-row={row.id}
      className={cn(
        "cursor-pointer overflow-hidden rounded-[var(--radius-md)] bg-[var(--bg-primary)] transition-shadow has-[input:focus]:shadow-[var(--shadow-focus)]",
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
          loading="lazy"
          decoding="async"
          className={cn("w-full object-cover", fitImage ? "object-contain" : "")}
          style={{ height: large ? 180 : 120 }}
        />
      ) : null}
      <div className="px-2.5 py-2">
        <div className="flex items-start gap-1.5">
          {icons ? (
            <PageIcon icon={row.icon} size={16} fallback={false} className="mt-0.5" />
          ) : null}
          {naming && endNaming ? (
            <NewTitle rowId={row.id} onDone={endNaming} className="text-[14px] leading-[20px]" />
          ) : (
            <span
              className={cn(
                "min-w-0 flex-1 break-words text-[14px] font-medium leading-[20px]",
                !title && "text-[var(--text-tertiary)]",
              )}
            >
              {title || "Untitled"}
            </span>
          )}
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
