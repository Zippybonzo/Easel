"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ErrorNotice } from "@/ui/error-boundary";
import { GripVertical, List, Plus, Search } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeFilter } from "../../filters";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { DescribeRowsInput } from "../../ui/describe-bar";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import type { RowAction } from "../../ui/row-operations";
import { useViewSelection } from "../../ui/use-view-selection";
import { CardProperty, GroupCount, GroupLabel, NewTitle, newRowClass, rowTitle } from "../shared";

const reorderInstructions =
  "To reorder, press Space or Enter, move with the up and down arrows, then press Space again to drop, or Escape to put it back.";

/** Whether a filter or a search is narrowing the view (local edits win over the saved filter). */
function isFiltered(store: DatabaseStore): boolean {
  return (
    !!activeFilter(store.localState.filter ?? store.view?.filter) ||
    !!(store.localState.search ?? "").trim()
  );
}

export function ListView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, createRow } = store;
  const { openRow, readOnly, updateValue } = useDatabase();
  const { toast } = useToast();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // The row waiting for its name after “New”, typed in place.
  const [naming, setNaming] = useState<string | null>(null);
  const endNaming = useCallback(() => setNaming(null), []);
  // The order a drop shows at once, kept until the server has saved it (or refused it).
  const [pendingOrder, setPendingOrder] = useState<{
    group: string | null;
    ids: string[];
    /** The server has saved the order; it ends once the loaded rows show it. */
    saved?: boolean;
  } | null>(null);
  const shownRows = (list: RowDTO[], group: string | null) => {
    if (!pendingOrder || pendingOrder.group !== group) return list;
    const byId = new Map(list.map((r) => [r.id, r]));
    const placed = new Set(pendingOrder.ids);
    return [
      ...pendingOrder.ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [row] : [];
      }),
      ...list.filter((r) => !placed.has(r.id)),
    ];
  };
  // A saved order ends once the store's rows show it. The store can skip a reload while another
  // move is in flight (it reloads later), so a timeout keeps a missed reload from pinning the order.
  const savedOrder = pendingOrder?.saved ? pendingOrder : null;
  useEffect(() => {
    if (!savedOrder) return;
    const timer = setTimeout(
      () => setPendingOrder((cur) => (cur === savedOrder ? null : cur)),
      3000,
    );
    return () => clearTimeout(timer);
  }, [savedOrder]);
  useEffect(() => {
    if (!savedOrder) return;
    const loaded = (
      groups ? (groups.find((g) => g.key === savedOrder.group)?.rows ?? []) : rows
    ).map((r) => r.id);
    const shown =
      loaded.length === savedOrder.ids.length && loaded.every((id, i) => id === savedOrder.ids[i]);
    if (shown) setPendingOrder((cur) => (cur === savedOrder ? null : cur));
  }, [savedOrder, rows, groups]);
  const titles = useRef(rows);
  titles.current = groups ? groups.flatMap((g) => g.rows ?? []) : rows;
  const announcements = useMemo<Announcements>(() => {
    const titleOf = (id: UniqueIdentifier) =>
      titles.current.find((r) => r.id === String(id))?.title || "Untitled";
    const place = (over: { data: { current?: Record<string, any> } } | null) => {
      const sortable = over?.data.current?.sortable;
      return sortable ? `, ${sortable.index + 1} of ${sortable.items.length}` : "";
    };
    return {
      onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}${place(active)}.`,
      onDragOver: ({ active, over }) => (over ? `${titleOf(active.id)}${place(over)}.` : undefined),
      onDragEnd: ({ active, over }) => `Dropped ${titleOf(active.id)}${place(over)}.`,
      onDragCancel: ({ active }) => `${titleOf(active.id)} was put back.`,
    };
  }, []);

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
  const empty = !rows.length && !groups && !store.loading;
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
    const group = owner?.key ?? null;
    const list = shownRows(groups ? (owner?.rows ?? []) : rows, group);
    const from = list.findIndex((r) => r.id === activeId);
    const to = list.findIndex((r) => r.id === overId);
    if (from < 0 || to < 0) return;

    // Show the new order now; on failure the list goes back to the saved order.
    const next = {
      group,
      ids: arrayMove(
        list.map((r) => r.id),
        from,
        to,
      ),
    };
    setPendingOrder(next);
    try {
      await apiPost("/api/rows/reorder", {
        databaseId: database.pageId,
        pageId: activeId,
        beforeId: from < to ? (list[to + 1]?.id ?? null) : overId,
        afterId: from < to ? overId : (list[to - 1]?.id ?? null),
        groupKey: group,
        viewId: view.id,
      });
      // Keep the new order until the rows reflect it (see the effects above).
      setPendingOrder((cur) => (cur === next ? { ...next, saved: true } : cur));
      await store.reloadRows();
    } catch (e) {
      setPendingOrder((cur) => (cur === next ? null : cur));
      toast((e as Error).message || "Couldn’t move the item", { tone: "error" });
    }
  };

  const newPage = async () => {
    const row = await createRow();
    if (row) setNaming(row.id);
  };

  // Each group sorts on its own, so a row (dragged or carried by the keyboard) stays in its group.
  const renderRows = (base: RowDTO[], group: string | null) => {
    const list = shownRows(base, group);
    return (
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis]}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: reorderInstructions },
        }}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={list.map((r) => r.id)}
          strategy={verticalListSortingStrategy}
          disabled={!sortable}
        >
          {list.map((row) => (
            <ListRow
              key={row.id}
              row={row}
              title={rowTitle(row, database.titlePropertyId)}
              sideProps={sideProps}
              sortable={sortable}
              icons={view?.options.pageIcons !== false}
              selected={selection.selected.has(row.id)}
              naming={naming === row.id}
              endNaming={endNaming}
              onOpen={(e) => {
                if (!selection.pick(e, row.id)) openRow(row.id);
              }}
              getSelection={selection.getSelection}
              onRowsChanged={selection.onRowsChanged}
              onChange={(propertyId, value) => updateValue(row.id, propertyId, value)}
            />
          ))}
        </SortableContext>
      </DndContext>
    );
  };

  if (empty) {
    if (store.queryError)
      return (
        <div className="px-4 py-6">
          <ErrorNotice
            title="This view couldn’t be loaded"
            detail={store.queryError}
            onRetry={() => void store.retry()}
          />
        </div>
      );
    // Filters or a search emptied it: the page-making pitch would be wrong here.
    if (isFiltered(store))
      return (
        <EmptyState
          compact
          icon={<Search size={16} />}
          title="No matches"
          description="No pages match this view’s filters or search."
        />
      );
    return (
      <EmptyState
        compact
        icon={<List size={16} />}
        title="No pages yet"
        description="Pages added to this database show up here, one per line."
        action={
          !readOnly ? (
            <Button variant="outline" size="sm" onClick={() => void newPage()}>
              <Plus size={14} aria-hidden /> New page
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div ref={rootRef} className="relative flex flex-col outline-none" {...selection.rootProps}>
      {selection.bar}
      {groups
        ? groups.map((group) => (
            <div key={group.key} className="mb-4">
              <div className="mb-1 flex h-7 items-center gap-1.5 px-1">
                <GroupLabel label={group.label} color={group.color} status={statusGroups} />
                <GroupCount count={group.count} />
              </div>
              {renderRows(group.rows ?? [], group.key)}
              {group.nextCursor ? (
                <LoadMore
                  onLoad={() => store.loadMoreGroup(group.key)}
                  loading={store.loadingMore}
                />
              ) : null}
            </div>
          ))
        : renderRows(rows, null)}
      {!groups && store.hasMore ? (
        <LoadMore onLoad={store.loadMore} loading={store.loadingMore} />
      ) : null}
      {!readOnly ? (
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            // The plus sits under the page icons of the rows above.
            className={cn(newRowClass, "h-8 shrink-0", sortable ? "pl-[26px]" : "pl-[14px]")}
            onClick={() => void newPage()}
          >
            <Plus size={14} aria-hidden /> New
          </button>
          {/* A grouped list's rows would land outside the group they were described in. */}
          {groups ? null : (
            <DescribeRowsInput store={store} className="h-8 w-[min(380px,calc(100vw-140px))]" />
          )}
        </div>
      ) : null}
    </div>
  );
}

function ListRow({
  row,
  title,
  sideProps,
  sortable,
  icons,
  selected,
  naming,
  endNaming,
  onOpen,
  getSelection,
  onRowsChanged,
  onChange,
}: {
  row: RowDTO;
  title: string;
  sideProps: PropertyDTO[];
  sortable: boolean;
  icons: boolean;
  selected: boolean;
  naming: boolean;
  endNaming: () => void;
  onOpen: (e: MouseEvent) => void;
  getSelection: () => string[];
  onRowsChanged: (ids: string[], action: RowAction) => void;
  onChange: (propertyId: string, value: unknown) => void;
}) {
  const { openRow } = useDatabase();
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
          "easel-hover easel-row-in group flex w-full items-center gap-1 rounded-[6px] pr-2 has-[input:focus]:shadow-[var(--shadow-focus)]",
          selected
            ? "bg-[var(--accent-bg)]"
            : "hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]",
          isDragging && "opacity-40",
        )}
      >
        {sortable ? (
          <button
            type="button"
            className="easel-hover-reveal flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] active:cursor-grabbing"
            aria-label={`Reorder ${title || "Untitled"}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={14} />
          </button>
        ) : (
          <span className="w-1 shrink-0" />
        )}
        {/* A button in all but name: the properties inside it draw their own (inert) buttons. */}
        <div
          role="button"
          tabIndex={0}
          data-row-main=""
          onClick={onOpen}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
            e.preventDefault();
            openRow(row.id);
          }}
          className="easel-list-row-main flex min-h-[34px] min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[6px] px-1 py-1 text-left focus-visible:outline-offset-[-2px]"
        >
          {icons ? <PageIcon icon={row.icon} size={18} /> : null}
          {naming ? (
            <NewTitle rowId={row.id} onDone={endNaming} className="text-[14px]" />
          ) : (
            <span
              className={cn(
                "min-w-[80px] flex-1 truncate text-[14px] font-medium",
                !title && "text-[var(--text-tertiary)]",
              )}
            >
              {title || "Untitled"}
            </span>
          )}
          <span className="flex min-w-0 shrink items-center gap-3 overflow-hidden">
            {sideProps
              .filter((property) => hasCardValue(property, row.values[property.id]))
              .map((property) => (
                <CardProperty
                  key={property.id}
                  property={property}
                  row={row}
                  className="max-w-[200px]"
                  onChange={(value) => onChange(property.id, value)}
                />
              ))}
          </span>
        </div>
      </div>
    </RowContextMenu>
  );
}
