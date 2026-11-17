"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiPatch } from "@/lib/fetcher";
import { useConfirm } from "@/ui/confirm";
import { Check, ChevronDown, User, X } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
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
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { preloadLayout } from "../layout-intent";
import { sourceById, sourceTitle } from "../sources";
import type { DatabaseStore } from "../store";
import type { ViewDTO } from "../types";
import { fitTabs, moveView, orderViews } from "../view-tabs";
import { useDatabase } from "./context";
import { type LayoutId, layoutLabels } from "./layout-meta";
import { changeViewSource } from "./source-actions";
import { SourcePicker } from "./source-picker";
import { type ViewSuggestion, autoViewName, newViewNote, suggestNextView } from "./suggest";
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
      ? "h-7 gap-1.5 rounded-full px-2.5 text-[14px]"
      : "h-8 gap-1.5 rounded-full px-3 text-[14px]",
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
  onCreateView,
  onCreated,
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
  /** With these, the strip may offer one view the database is ready for (a ghost tab). */
  onCreateView?: (layout: LayoutId, sourceId: string) => Promise<string | null>;
  onCreated?: (viewId: string) => void;
}) {
  const { container, view: current, updateView, refresh } = store;
  // The tab picked lights at once; the view itself follows as a transition (store.setViewId).
  const [picked, setPicked] = useState<string | null>(null);
  const currentId = current?.id;
  useEffect(() => setPicked(null), [currentId]);
  const setViewId = useCallback(
    (id: string | undefined) => {
      const known = !!id && !!container?.views.some((v) => v.id === id);
      setPicked(known && id !== currentId ? (id ?? null) : null);
      store.setViewId(id);
    },
    [store.setViewId, container?.views, currentId],
  );
  const activeId = picked ?? currentId;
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
  const ghostRef = useRef<HTMLSpanElement | null>(null);
  const [ghostWidth, setGhostWidth] = useState(0);
  const offer = useViewSuggestion(store, !!onCreateView && canEdit && !container?.locked);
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
      setGhostWidth(ghostRef.current?.getBoundingClientRect().width ?? 0);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(outer);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [signature, compact, !!addButton, offer.suggestion?.label]);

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
  // The suggested view only takes room that is free: never pushes a real tab into "more".
  const tabsWidth = widths.reduce((sum, w) => sum + w, 0) + GAP * Math.max(0, widths.length - 1);
  const ghost =
    offer.suggestion && !folded && !hidden.length && widths.length === views.length
      ? tabsWidth + GAP + ghostWidth <= available
        ? offer.suggestion
        : null
      : null;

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

  useAutoViewName(store, !!onCreateView && canEdit && !container?.locked);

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
                active={v.id === activeId}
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
                  if (v.id === activeId) {
                    if (!justClosed) openMenu(v.id);
                  } else setViewId(v.id);
                }}
                onContextMenu={() => openMenu(v.id)}
                onHover={() => {
                  void store.prefetchView(v.id);
                  preloadLayout(v.layout);
                }}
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
      {ghost ? (
        <GhostTab
          suggestion={ghost}
          compact={compact}
          onAccept={async () => {
            const id = await offer.accept(ghost, onCreateView!);
            if (id) onCreated?.(id);
          }}
          onDismiss={() => offer.dismiss(ghost)}
        />
      ) : null}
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
        {offer.suggestion ? (
          <span ref={ghostRef} className="flex w-max items-center gap-1 pl-1">
            <span className={tabClass(compact)}>
              <ViewIcon view={{ layout: offer.suggestion.layout, icon: null }} size={16} />
              {offer.suggestion.label}
            </span>
            <span className="w-5" />
          </span>
        ) : null}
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
            onFocus={onHover}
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

const SUGGESTION_KEY = "easel:view-suggestions";

/** Dismissed suggestions, per person and database, kept in this browser. */
function readDismissed(userId: string, databaseId: string): string[] {
  try {
    const all = JSON.parse(window.localStorage.getItem(`${SUGGESTION_KEY}:${userId}`) ?? "{}");
    const list = all?.[databaseId];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function writeDismissed(userId: string, databaseId: string, kind: string) {
  try {
    const key = `${SUGGESTION_KEY}:${userId}`;
    const all = JSON.parse(window.localStorage.getItem(key) ?? "{}") ?? {};
    all[databaseId] = [...new Set([...(all[databaseId] ?? []), kind])];
    window.localStorage.setItem(key, JSON.stringify(all));
  } catch {}
}

/**
 * The one view this database is ready for (see `suggestNextView`), for people who can add
 * views. A dismissal is remembered for good; after a dismissal or an accepted suggestion,
 * nothing more is offered until the database is opened again, so it never nags.
 */
function useViewSuggestion(store: DatabaseStore, allowed: boolean) {
  const { currentUserId } = useDatabase();
  const databaseId = store.database?.pageId ?? "";
  const [dismissed, setDismissed] = useState<string[] | null>(null);
  const [resting, setResting] = useState(false);
  useEffect(() => {
    setDismissed(currentUserId && databaseId ? readDismissed(currentUserId, databaseId) : null);
  }, [currentUserId, databaseId]);
  const views = store.container?.views;
  const rows = store.rows;
  const groups = store.groups;
  const loaded = !!store.result && store.resultViewId === store.view?.id;
  const suggestion = useMemo(() => {
    if (!allowed || resting || !dismissed || !loaded || !store.database || !views) return null;
    return suggestNextView({
      properties: store.database.properties,
      views,
      rows: groups ? groups.flatMap((g) => g.rows ?? []) : rows,
      meId: currentUserId,
      dismissed,
    });
  }, [allowed, resting, dismissed, loaded, store.database, views, rows, groups, currentUserId]);

  const dismiss = useCallback(
    (s: ViewSuggestion) => {
      setResting(true);
      if (!currentUserId || !databaseId) return;
      writeDismissed(currentUserId, databaseId, s.kind);
      setDismissed((list) => [...(list ?? []), s.kind]);
    },
    [currentUserId, databaseId],
  );

  // Made the way "Add a view" makes it, then given the property the suggestion was about.
  const accept = useCallback(
    async (
      s: ViewSuggestion,
      create: (layout: LayoutId, sourceId: string) => Promise<string | null>,
    ): Promise<string | null> => {
      setResting(true);
      const id = await create(s.layout as LayoutId, databaseId).catch(() => null);
      if (!id) {
        setResting(false);
        return null;
      }
      // Saved straight away rather than through the store's debounced view save: the new view
      // is not in the store's list until it renders again.
      try {
        await apiPatch(`/api/views/${id}`, s.patch);
        await store.refresh();
      } catch {
        // The view exists with the layout's own defaults; that is still a fine view.
      }
      return id;
    },
    [databaseId, store.refresh],
  );

  return { suggestion, dismiss, accept };
}

/** A quiet, dashed tab for the suggested view; × says no to it for good. */
function GhostTab({
  suggestion,
  compact,
  onAccept,
  onDismiss,
}: {
  suggestion: ViewSuggestion;
  compact: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <span className="group/ghost ml-1 flex shrink-0 items-center">
      <Tooltip label={suggestion.description}>
        <button
          type="button"
          data-view-suggestion={suggestion.kind}
          onClick={onAccept}
          className={cn(
            tabClass(compact),
            "easel-hover easel-fade border border-dashed border-[var(--border-strong)] text-[var(--text-tertiary)] hover:border-solid hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
          )}
        >
          {suggestion.kind === "mine" ? (
            <User size={16} className="shrink-0" />
          ) : (
            <ViewIcon
              view={{ layout: suggestion.layout, icon: null }}
              size={16}
              className="shrink-0"
            />
          )}
          <span className="leading-none">{suggestion.label}</span>
        </button>
      </Tooltip>
      <Tooltip label="Don’t suggest this">
        <button
          type="button"
          aria-label={`Don’t suggest a ${suggestion.label} view`}
          onClick={onDismiss}
          className="easel-hover grid size-5 shrink-0 place-items-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover/ghost:opacity-100 [@media(pointer:coarse)]:opacity-100"
        >
          <X size={12} />
        </button>
      </Tooltip>
    </span>
  );
}

/**
 * A database's only view, while it still has its layout's name ("Table") or the name this gave
 * it, is named for what it shows once it is grouped or narrowed: "By Status", "Mine", "Done".
 * A name the person typed is theirs and is never changed; ungrouped again, it goes back.
 */
function useAutoViewName(store: DatabaseStore, allowed: boolean) {
  const { container, view, database, updateView } = store;
  const only = container?.views.length === 1 ? container.views[0] : undefined;
  const target = only && only.id === view?.id && !only.locked ? only : undefined;
  const filterKey = JSON.stringify(target?.filter ?? null);
  useEffect(() => {
    if (!allowed || !target || !database) return;
    const given = (target.options as { autoName?: string | null }).autoName ?? null;
    const plain = layoutLabels[target.layout];
    if (target.name !== plain && target.name !== given) return;
    const wanted = autoViewName(target, database.properties) ?? plain;
    if (wanted === target.name) return;
    void updateView(
      { name: wanted, options: { autoName: wanted === plain ? null : wanted } as never },
      target.id,
    );
  }, [allowed, target?.id, target?.name, target?.group?.propertyId, filterKey, database]);
}
