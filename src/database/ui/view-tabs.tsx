"use client";

import { cn } from "@/lib/cn";
import { apiDelete } from "@/lib/fetcher";
import { useConfirm } from "@/ui/confirm";
import { Check, ChevronDown } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sourceById, sourceTitle } from "../sources";
import type { DatabaseStore } from "../store";
import type { ViewDTO } from "../types";
import { fitTabs, moveView, orderViews } from "../view-tabs";
import { changeViewSource } from "./source-actions";
import { SourcePicker } from "./source-picker";
import { newViewNote } from "./suggest";
import { ViewIcon } from "./view-icon";
import { ViewMenuContent } from "./view-menu";
import { ViewRenameContent } from "./view-rename";

const GAP = 4;
const ADD_WIDTH = 28;
const COLLAPSE_BELOW = 240;

// The tab row clips its overflow, so the focus ring is drawn inside the tab.
const tabClass = (compact: boolean) =>
  cn(
    "flex shrink-0 select-none items-center whitespace-nowrap font-medium focus-visible:outline-offset-[-2px]",
    compact
      ? "h-7 gap-1.5 rounded-[8px] px-2 text-[14px]"
      : "h-8 gap-1.5 rounded-[8px] px-2.5 text-[14px]",
  );

function TabFace({ view, compact, fresh }: { view: ViewDTO; compact: boolean; fresh?: boolean }) {
  return (
    <>
      {fresh ? (
        <span className="easel-conjure flex shrink-0">
          <ViewIcon view={view} size={16} />
        </span>
      ) : (
        <ViewIcon view={view} size={16} className="shrink-0" />
      )}
      <span className={cn("truncate leading-none", compact ? "max-w-[180px]" : "max-w-[220px]")}>
        {view.name || "Untitled"}
      </span>
    </>
  );
}

export function ViewTabs({
  store,
  compact,
  canEdit,
  ownerPageId,
  addButton,
  freshViewId,
  onFreshHandled,
  onEditView,
  onManageCalendar,
}: {
  store: DatabaseStore;
  compact: boolean;
  canEdit: boolean;
  ownerPageId?: string | null;
  addButton: ReactNode;
  /** A view just created here: its tab conjures in and opens with the name ready to type. */
  freshViewId?: string | null;
  onFreshHandled?: () => void;
  onEditView: (viewId: string, panel?: "layout") => void;
  onManageCalendar: (viewId: string) => void;
}) {
  const { container, view: current, setViewId, updateView, refresh } = store;
  const { toast } = useToast();
  const confirm = useConfirm();
  const views = useMemo(() => orderViews(container?.views ?? []), [container?.views]);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [popover, setPopover] = useState<{
    id: string;
    kind: "rename" | "source";
    fresh?: boolean;
  } | null>(null);
  const [widths, setWidths] = useState<number[]>([]);
  const [moreWidth, setMoreWidth] = useState(0);
  const [available, setAvailable] = useState(Number.POSITIVE_INFINITY);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const handoff = useRef<(() => void) | null>(null);
  const dragged = useRef(false);
  const closed = useRef({ id: "", at: 0 });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const multiSource = (store.sources?.length ?? 0) > 1;
  const signature = views.map((v) => `${v.id}:${v.name}:${v.icon ?? ""}:${v.layout}`).join("|");

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const measure = measureRef.current;
    if (!outer || !measure) return;
    const read = () => {
      const faces = [...measure.children] as HTMLElement[];
      const more = faces.pop();
      setWidths(faces.map((el) => el.getBoundingClientRect().width));
      setMoreWidth(more?.getBoundingClientRect().width ?? 0);
      setAvailable(outer.clientWidth - (addButton ? ADD_WIDTH + GAP : 0));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(outer);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [signature, compact, !!addButton]);

  const activeIndex = views.findIndex((v) => v.id === current?.id);
  const { visible, hidden } = useMemo(
    () =>
      widths.length === views.length
        ? fitTabs(widths, available, { gap: GAP, moreWidth, activeIndex })
        : { visible: views.map((_, i) => i), hidden: [] as number[] },
    [widths, available, moreWidth, activeIndex, views],
  );
  const shown = visible.map((i) => views[i]!);
  const overflow = hidden.map((i) => views[i]!);
  // On a phone-width toolbar the tabs fold into one chip naming the open view, as in Notion.
  const folded = Number.isFinite(available) && available < COLLAPSE_BELOW && views.length > 1;
  const wanted =
    Math.min(COLLAPSE_BELOW, widths.length ? widths.reduce((sum, w) => sum + w + GAP, 0) : 120) +
    (addButton ? ADD_WIDTH + GAP : 0);
  const freshShown = !!freshViewId && !folded && shown.some((v) => v.id === freshViewId);

  // Like a new page's title, a new view opens with its name selected, ready to type over.
  useEffect(() => {
    if (!freshViewId) return;
    if (folded) {
      onFreshHandled?.();
      return;
    }
    if (!freshShown || !canEdit) return;
    const frame = requestAnimationFrame(() => {
      setMenuFor(null);
      setPopover({ id: freshViewId, kind: "rename", fresh: true });
      onFreshHandled?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [freshViewId, freshShown, folded, canEdit, onFreshHandled]);

  if (!container || !current) return null;

  const openMenu = (viewId: string) => {
    setPopover(null);
    setMenuFor(viewId);
  };

  const onDragEnd = (event: DragEndEvent) => {
    dragged.current = true;
    requestAnimationFrame(() => {
      dragged.current = false;
    });
    if (!event.over || event.active.id === event.over.id) return;
    const moved = moveView(views, String(event.active.id), String(event.over.id));
    if (moved) void updateView({ sortIndex: moved.sortIndex }, String(event.active.id));
  };

  const remove = async (target: ViewDTO) => {
    if (
      !(await confirm({
        title: `Delete the view “${target.name || "Untitled"}”?`,
        description: "It is removed for everyone. The pages in the database stay as they are.",
        confirmLabel: "Delete view",
      }))
    )
      return;
    try {
      await apiDelete(`/api/views/${target.id}`);
      if (target.id === current.id) setViewId(views.find((v) => v.id !== target.id)?.id);
      await refresh();
      toast("View deleted");
    } catch (e) {
      toast((e as Error).message || "Could not delete the view", { tone: "error" });
    }
  };

  // The menu's single-pointer (and keyboard) alternative to dragging a tab.
  const step = (target: ViewDTO, by: -1 | 1) => {
    const index = views.findIndex((v) => v.id === target.id);
    const neighbour = views[index + by];
    if (!neighbour) return;
    const moved = moveView(views, target.id, neighbour.id);
    if (moved) void updateView({ sortIndex: moved.sortIndex }, target.id);
  };

  const retarget = async (target: ViewDTO, sourceId: string) => {
    try {
      await changeViewSource(target.id, sourceId);
      await refresh();
    } catch (e) {
      toast((e as Error).message || "Could not change the data source", { tone: "error" });
    }
  };

  const titleOf = (v: ViewDTO) => {
    if (!multiSource) return undefined;
    const src = sourceById(container, v.databaseId);
    return src ? `${v.name} · ${sourceTitle(src)}` : v.name;
  };
  // A name long enough to be cut off in its tab keeps the whole of it in the native tooltip.
  const longName = (v: ViewDTO) => (v.name.length > 24 ? v.name : undefined);

  return (
    <div
      ref={outerRef}
      data-view-tabs=""
      // Asks for the room its tabs need (up to the width where they would fold into one chip).
      // When the row can't give it, the toolbar wraps the tools onto their own line (phones,
      // narrow columns) instead of crushing the tabs under them.
      className="relative flex min-w-0 flex-1 items-center overflow-x-clip"
      style={{ minWidth: `min(100%, ${wanted}px)` }}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToHorizontalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          dragged.current = false;
        }}
      >
        <SortableContext items={shown.map((v) => v.id)} strategy={horizontalListSortingStrategy}>
          <div role="tablist" aria-label="Views" className="flex min-w-0 items-center gap-1">
            {folded ? (
              <ViewSwitcher
                views={views}
                current={current}
                compact={compact}
                onSelect={(id) => setViewId(id)}
              />
            ) : null}
            {(folded ? [] : shown).map((v) => (
              <SortableTab
                key={v.id}
                view={v}
                active={v.id === current.id}
                compact={compact}
                draggable={canEdit && !container.locked}
                title={titleOf(v) ?? longName(v)}
                fresh={freshViewId === v.id || (popover?.id === v.id && popover.fresh === true)}
                menuOpen={menuFor === v.id}
                renaming={popover?.id === v.id}
                tabRef={(node) => {
                  if (node) tabRefs.current.set(v.id, node);
                  else tabRefs.current.delete(v.id);
                }}
                onClick={() => {
                  if (dragged.current) return;
                  const justClosed =
                    closed.current.id === v.id && performance.now() - closed.current.at < 400;
                  if (v.id === current.id) {
                    if (!justClosed) openMenu(v.id);
                  } else setViewId(v.id);
                }}
                onContextMenu={() => openMenu(v.id)}
                onHover={() => void store.prefetchView(v.id)}
                onArrow={(to) => {
                  const index = shown.findIndex((x) => x.id === v.id);
                  const next =
                    to === "first"
                      ? shown[0]
                      : to === "last"
                        ? shown[shown.length - 1]
                        : shown[(index + to + shown.length) % shown.length];
                  if (next) tabRefs.current.get(next.id)?.focus();
                }}
                menu={
                  <Menu
                    modal={false}
                    open={menuFor === v.id}
                    onOpenChange={(open) => {
                      if (!open) closed.current = { id: v.id, at: performance.now() };
                      setMenuFor(open ? v.id : null);
                    }}
                  >
                    <MenuTrigger asChild>
                      <span
                        aria-hidden
                        tabIndex={-1}
                        className="pointer-events-none absolute inset-0"
                      />
                    </MenuTrigger>
                    <ViewMenuContent
                      store={store}
                      view={v}
                      canEdit={canEdit}
                      ownerPageId={ownerPageId}
                      isLast={views.length <= 1}
                      onMove={
                        canEdit && !container.locked && views.length > 1
                          ? (by) => step(v, by)
                          : undefined
                      }
                      position={views.findIndex((x) => x.id === v.id)}
                      count={views.length}
                      onRename={() => {
                        handoff.current = () => setPopover({ id: v.id, kind: "rename" });
                      }}
                      onPickSource={() => {
                        handoff.current = () => setPopover({ id: v.id, kind: "source" });
                      }}
                      onEdit={() => {
                        handoff.current = () => onEditView(v.id);
                      }}
                      onDelete={() => {
                        handoff.current = () => void remove(v);
                      }}
                      onManageCalendar={() => {
                        handoff.current = () => onManageCalendar(v.id);
                      }}
                      onCloseAutoFocus={(e) => {
                        e.preventDefault();
                        const next = handoff.current;
                        handoff.current = null;
                        if (next) requestAnimationFrame(next);
                        else tabRefs.current.get(v.id)?.focus({ preventScroll: true });
                      }}
                    />
                  </Menu>
                }
                rename={
                  popover?.id !== v.id ? null : popover.kind === "rename" ? (
                    <ViewRenameContent
                      view={v}
                      note={
                        popover.fresh && store.database
                          ? newViewNote(v, store.database.properties)
                          : null
                      }
                      onAdjust={() => {
                        setPopover(null);
                        onEditView(v.id, "layout");
                      }}
                      onName={(name) => void updateView({ name }, v.id)}
                      onIcon={(icon) => void updateView({ icon }, v.id)}
                      onDone={() => setPopover(null)}
                      onReturnFocus={() =>
                        tabRefs.current.get(v.id)?.focus({ preventScroll: true })
                      }
                    />
                  ) : (
                    <PopoverContent align="start" sideOffset={6} className="w-[380px] p-0">
                      <SourcePicker
                        title="Show another data source"
                        exclude={[v.databaseId]}
                        onSelect={(db) => {
                          setPopover(null);
                          void retarget(v, db.id);
                        }}
                      />
                    </PopoverContent>
                  )
                }
                onRenameOpenChange={(open) => !open && setPopover(null)}
              />
            ))}
            {overflow.length && !folded ? (
              <MoreViews
                views={overflow}
                compact={compact}
                onSelect={(id) => setViewId(id)}
                onContextMenu={(id) => {
                  setViewId(id);
                  requestAnimationFrame(() => openMenu(id));
                }}
              />
            ) : null}
          </div>
        </SortableContext>
      </DndContext>
      {addButton ? <span className="ml-1 flex shrink-0">{addButton}</span> : null}

      <div
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 h-0 w-0 overflow-hidden"
      >
        <div ref={measureRef} className="flex w-max items-center">
          {views.map((v) => (
            <span key={v.id} className={tabClass(compact)}>
              <TabFace view={v} compact={compact} />
            </span>
          ))}
          <span className={tabClass(compact)}>
            {views.length}
            <span className="max-sm:hidden">more</span>
            <ChevronDown size={14} />
          </span>
        </div>
      </div>
    </div>
  );
}

function SortableTab({
  view,
  active,
  compact,
  draggable,
  title,
  fresh,
  menuOpen,
  renaming,
  tabRef,
  onClick,
  onContextMenu,
  onHover,
  onArrow,
  menu,
  rename,
  onRenameOpenChange,
}: {
  view: ViewDTO;
  active: boolean;
  compact: boolean;
  draggable: boolean;
  title?: string;
  fresh?: boolean;
  menuOpen: boolean;
  renaming: boolean;
  tabRef: (node: HTMLButtonElement | null) => void;
  onClick: () => void;
  onContextMenu: () => void;
  onHover: () => void;
  onArrow: (to: 1 | -1 | "first" | "last") => void;
  menu: ReactNode;
  rename: ReactNode;
  onRenameOpenChange: (open: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: view.id,
    disabled: !draggable,
  });

  return (
    <Popover open={renaming} onOpenChange={onRenameOpenChange}>
      <PopoverAnchor asChild>
        <div
          ref={setNodeRef}
          className={cn(
            "relative flex min-w-0",
            active ? "shrink" : "shrink-0",
            isDragging && "z-10",
          )}
          style={{ transform: CSS.Translate.toString(transform), transition }}
        >
          <button
            ref={tabRef}
            type="button"
            {...attributes}
            {...listeners}
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={title}
            onClick={onClick}
            onPointerEnter={onHover}
            onContextMenu={(e) => {
              e.preventDefault();
              onContextMenu();
            }}
            onKeyDown={(e) => {
              if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                e.preventDefault();
                onContextMenu();
              } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                onArrow(e.key === "ArrowRight" ? 1 : -1);
              } else if (e.key === "Home" || e.key === "End") {
                e.preventDefault();
                onArrow(e.key === "Home" ? "first" : "last");
              }
            }}
            className={cn(
              tabClass(compact),
              active && "min-w-0 max-w-full shrink",
              "transition-[background-color,color,box-shadow]",
              active || menuOpen || renaming
                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
              isDragging && "cursor-grabbing bg-[var(--bg-active)] shadow-[var(--shadow-card)]",
            )}
          >
            <TabFace view={view} compact={compact} fresh={fresh} />
          </button>
          {menu}
        </div>
      </PopoverAnchor>
      {rename}
    </Popover>
  );
}

function ViewSwitcher({
  views,
  current,
  compact,
  onSelect,
}: {
  views: ViewDTO[];
  current: ViewDTO;
  compact: boolean;
  onSelect: (viewId: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          role="tab"
          aria-selected
          aria-label={`View: ${current.name || "Untitled"}`}
          className={cn(
            tabClass(compact),
            "easel-hover min-w-0 shrink bg-[var(--bg-hover)] text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-active)]",
          )}
        >
          <ViewIcon view={current} size={16} className="shrink-0" />
          <span className="min-w-0 truncate leading-none">{current.name || "Untitled"}</span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" sideOffset={6} className="w-[240px]">
        {views.map((v) => (
          <MenuItem
            key={v.id}
            icon={<ViewIcon view={v} size={15} />}
            onSelect={() => onSelect(v.id)}
            aria-current={v.id === current.id ? "true" : undefined}
          >
            <span className="flex items-center justify-between gap-3">
              <span className="truncate">{v.name || "Untitled"}</span>
              {v.id === current.id ? (
                <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
              ) : null}
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function MoreViews({
  views,
  compact,
  onSelect,
  onContextMenu,
}: {
  views: ViewDTO[];
  compact: boolean;
  onSelect: (viewId: string) => void;
  onContextMenu: (viewId: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`${views.length} more views`}
          className={cn(
            tabClass(compact),
            "easel-hover text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]",
          )}
        >
          {views.length}
          <span className="max-sm:hidden">more</span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" sideOffset={6} className="w-[240px]">
        {views.map((v) => (
          <MenuItem
            key={v.id}
            icon={<ViewIcon view={v} size={15} />}
            onSelect={() => onSelect(v.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              onContextMenu(v.id);
            }}
          >
            {v.name || "Untitled"}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
