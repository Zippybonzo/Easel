"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronsRight,
  EyeOff,
  GripVertical,
  Layers,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { offerUndo } from "@/ui/undo";
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { propertyTypeGroups } from "../properties/registry";
import {
  MAX_LAYOUT_SECTIONS,
  type RowLayout,
  type RowLayoutSection,
  type RowLayoutStructure,
  normalizeRowLayout,
  sectionLabel,
  withKnownProperties,
} from "../row-layout";
import type { DatabaseStore } from "../store";
import type { PropertyDTO, RowDTO } from "../types";
import { PropertyCell } from "./cells";
import { DatabaseContext } from "./context";
import { propertyIcons } from "./layout-meta";

// ---------------------------------------------------------------------------------------------
// Layout helpers. A "container" is a property group's id or "panel".

type GroupSection = Extract<RowLayoutSection, { type: "properties" }>;
const PANEL = "panel";

const sid = (id: string) => `s:${id}`;
const pid = (id: string) => `p:${id}`;
const cid = (id: string) => `c:${id}`;
const strip = (id: string | number) => String(id).slice(2);
const kindOf = (id: string | number) => String(id).slice(0, 2);

function listOf(layout: RowLayout, container: string): string[] {
  if (container === PANEL) return layout.panel;
  const group = layout.sections.find((s) => s.id === container);
  return group?.type === "properties" ? group.propertyIds : [];
}

function withList(layout: RowLayout, container: string, list: string[]): RowLayout {
  if (container === PANEL) return { ...layout, panel: list };
  return {
    ...layout,
    sections: layout.sections.map((s) =>
      s.id === container && s.type === "properties" ? { ...s, propertyIds: list } : s,
    ),
  };
}

function containerOf(layout: RowLayout, propertyId: string): string | null {
  if (layout.panel.includes(propertyId)) return PANEL;
  const group = layout.sections.find(
    (s) => s.type === "properties" && s.propertyIds.includes(propertyId),
  );
  return group?.id ?? null;
}

/** Moves a property to `container` (or hides it with `null`), at `index` or the end. */
function placeProperty(
  layout: RowLayout,
  propertyId: string,
  container: string | null,
  index?: number,
): RowLayout {
  const from = containerOf(layout, propertyId);
  let next = layout;
  if (from)
    next = withList(
      next,
      from,
      listOf(next, from).filter((id) => id !== propertyId),
    );
  if (!container) return next;
  const list = [...listOf(next, container)];
  list.splice(index === undefined ? list.length : Math.max(0, index), 0, propertyId);
  return withList(next, container, list);
}

const EMPTY_PREVIEW = "__empty";

const settingsLabelClass = "text-[12px] font-medium text-[var(--text-secondary)]";

/** Moves one id a step within a list, or returns the list as it was at either end. */
function stepIn<T>(list: T[], item: T, step: -1 | 1): T[] {
  const from = list.indexOf(item);
  const to = from + step;
  if (from < 0 || to < 0 || to >= list.length) return list;
  return arrayMove(list, from, to);
}

const newGroupId = () => `group-${Math.random().toString(36).slice(2, 8)}`;

// ---------------------------------------------------------------------------------------------

export function RowLayoutDialog({
  store,
  previewRowId,
  onClose,
}: {
  store: DatabaseStore;
  /** The row (usually a template) to preview; defaults to the database's default template. */
  previewRowId?: string;
  templates?: { id: string; title: string }[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const database = store.database!;
  const properties = useMemo(
    () => database.properties.filter((p) => p.type !== "title"),
    [database.properties],
  );
  const byId = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);
  const [layout, setLayout] = useState<RowLayout>(() =>
    normalizeRowLayout(database.rowLayout, database.properties),
  );
  // What was saved when the editor opened, so closing can tell whether work would be lost.
  const [opened] = useState(() => JSON.stringify(layout));
  const [saving, setSaving] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [templates, setTemplates] = useState<{ id: string; title: string; icon_json?: string }[]>(
    [],
  );
  const [previewId, setPreviewId] = useState<string | null>(
    previewRowId ?? database.defaultTemplateId ?? null,
  );
  const [previewRow, setPreviewRow] = useState<RowDTO | null>(null);

  // Properties created from inside the editor land where they were asked for.
  const seen = useRef(new Set(properties.map((p) => p.id)));
  const pendingTarget = useRef<string | null>(null);
  useEffect(() => {
    const fresh = properties.filter((p) => !seen.current.has(p.id));
    if (!fresh.length) return;
    for (const p of fresh) seen.current.add(p.id);
    setLayout((l) => {
      const target =
        pendingTarget.current &&
        (pendingTarget.current === PANEL || l.sections.some((s) => s.id === pendingTarget.current))
          ? pendingTarget.current
          : (l.sections.find((s) => s.type === "properties")?.id ?? PANEL);
      return fresh.reduce((acc, p) => placeProperty(acc, p.id, target), l);
    });
    pendingTarget.current = null;
  }, [properties]);

  useEffect(() => {
    apiGet<{ templates: { id: string; title: string; icon_json?: string }[] }>(
      `/api/databases/${database.pageId}/templates`,
    )
      .then((r) => {
        setTemplates(r.templates ?? []);
        setPreviewId((current) => current ?? r.templates?.[0]?.id ?? null);
      })
      .catch(() => {});
  }, [database.pageId]);

  useEffect(() => {
    if (!previewId) {
      setPreviewRow(null);
      return;
    }
    let live = true;
    apiGet<{ row: RowDTO | null }>(`/api/rows/${previewId}`)
      .then((r) => live && setPreviewRow(r.row))
      .catch(() => live && setPreviewRow(null));
    return () => {
      live = false;
    };
  }, [previewId]);

  const groups = layout.sections.filter((s): s is GroupSection => s.type === "properties");
  const placed = new Set([...groups.flatMap((g) => g.propertyIds), ...layout.panel]);
  const hasDiscussion = layout.sections.some((s) => s.type === "discussion");

  const containerName = (container: string | null) => {
    if (container === PANEL) return "Side panel";
    if (!container) return "Hidden";
    const index = groups.findIndex((g) => g.id === container);
    const group = groups[index];
    return group ? sectionLabel(group, index) : "Hidden";
  };

  const addSection = (type: "properties" | "discussion", at: number) =>
    setLayout((l) => {
      if (l.sections.length >= MAX_LAYOUT_SECTIONS) return l;
      const section: RowLayoutSection =
        type === "discussion"
          ? { id: "discussion", type: "discussion" }
          : { id: newGroupId(), type: "properties", propertyIds: [] };
      const sections = [...l.sections];
      sections.splice(at, 0, section);
      return { ...l, sections };
    });

  const removeSection = (id: string) =>
    setLayout((l) => ({ ...l, sections: l.sections.filter((s) => s.id !== id) }));

  const renameGroup = (id: string, title: string) =>
    setLayout((l) => ({
      ...l,
      sections: l.sections.map((s) =>
        s.id === id && s.type === "properties" ? { ...s, title: title || undefined } : s,
      ),
    }));

  const toggleDiscussion = (on: boolean) =>
    on
      ? addSection(
          "discussion",
          Math.max(
            0,
            layout.sections.findIndex((s) => s.type === "content"),
          ),
        )
      : removeSection("discussion");

  const createProperty = async (type: string, label: string, target: string) => {
    pendingTarget.current = target;
    try {
      await apiPost(`/api/databases/${database.pageId}/properties`, { name: label, type });
      store.refresh();
    } catch (e) {
      pendingTarget.current = null;
      toast((e as Error).message || "Could not create the property", { tone: "error" });
    }
  };

  // Closing with changes not yet applied asks first: an arrangement can take a while to build.
  const requestClose = async () => {
    if (saving) return;
    if (
      JSON.stringify(layout) !== opened &&
      !(await confirm({
        title: "Discard your layout changes?",
        description: "They haven’t been applied to the pages in this database.",
        confirmLabel: "Discard changes",
      }))
    )
      return;
    onClose();
  };

  // Resetting happens at once: the saved arrangement is kept for Undo.
  const save = async (reset: boolean) => {
    const before = database.rowLayout ?? null;
    setSaving(true);
    try {
      await apiPatch(`/api/databases/${database.pageId}/settings`, {
        rowLayout: reset ? null : withKnownProperties(layout, database.properties),
      });
      store.refresh();
      if (reset && before)
        offerUndo(toast, {
          done: "Layout reset to default",
          undo: () => apiPatch(`/api/databases/${database.pageId}/settings`, { rowLayout: before }),
          undoFailed: "Couldn’t bring the layout back",
          afterUndo: () => store.refresh(),
        });
      else toast(reset ? "Layout reset to default" : "Layout applied to all pages");
      onClose();
    } catch (e) {
      toast((e as Error).message || "Could not save the layout", { tone: "error" });
      setSaving(false);
    }
  };

  // --- Drag and drop ---------------------------------------------------------------------------

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [dragging, setDragging] = useState<string | null>(null);

  // Sections only sort among sections; properties land on properties or on a container.
  const collision: CollisionDetection = (args) => {
    const kind = kindOf(args.active.id);
    const candidates = args.droppableContainers.filter((c) =>
      kind === "s:" ? kindOf(c.id) === "s:" : kindOf(c.id) !== "s:",
    );
    const scoped = { ...args, droppableContainers: candidates };
    const within = pointerWithin(scoped);
    if (within.length) {
      const items = within.filter((c) => kindOf(c.id) === kind);
      return items.length ? items : within;
    }
    return closestCenter(scoped);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || kindOf(active.id) !== "p:") return;
    const propertyId = strip(active.id);
    setLayout((l) => {
      const from = containerOf(l, propertyId);
      const to = kindOf(over.id) === "c:" ? strip(over.id) : containerOf(l, strip(over.id));
      if (!to || from === to) return l;
      const list = listOf(l, to);
      const index = kindOf(over.id) === "p:" ? list.indexOf(strip(over.id)) : list.length;
      return placeProperty(l, propertyId, to, index < 0 ? undefined : index);
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over || active.id === over.id) return;
    if (kindOf(active.id) === "s:") {
      setLayout((l) => {
        const ids = l.sections.map((s) => sid(s.id));
        const from = ids.indexOf(String(active.id));
        const to = ids.indexOf(String(over.id));
        if (from < 0 || to < 0) return l;
        return { ...l, sections: arrayMove(l.sections, from, to) };
      });
      return;
    }
    if (kindOf(over.id) !== "p:") return;
    setLayout((l) => {
      const container = containerOf(l, strip(active.id));
      if (!container || container !== containerOf(l, strip(over.id))) return l;
      const list = listOf(l, container);
      const from = list.indexOf(strip(active.id));
      const to = list.indexOf(strip(over.id));
      return from < 0 || to < 0 ? l : withList(l, container, arrayMove(list, from, to));
    });
  };

  // --- Pieces ----------------------------------------------------------------------------------

  const context = useContext(DatabaseContext);
  const previewValue = (property: PropertyDTO) =>
    previewRow && context ? (
      <PropertyCell
        property={property}
        row={previewRow}
        value={previewRow.values[property.id]}
        readOnly
        variant="field"
        onChange={() => {}}
      />
    ) : (
      <span className="text-[var(--text-quaternary)]">Empty</span>
    );

  const propertyRow = (property: PropertyDTO, container: string) => (
    <SortableProperty key={property.id} id={property.id}>
      {(handle) => (
        <div className="group/prop easel-hover flex min-h-[34px] items-center gap-1 rounded-[8px] pr-1 hover:bg-[var(--bg-hover)]">
          <button
            type="button"
            aria-label={`Drag ${property.name}`}
            className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 focus-visible:opacity-100 active:cursor-grabbing group-hover/prop:opacity-100 group-focus-within/prop:opacity-100 [@media(pointer:coarse)]:opacity-100"
            {...handle}
          >
            <GripVertical size={14} />
          </button>
          <span
            className={cn(
              "flex shrink-0 items-center gap-1.5 text-[14px] text-[var(--text-secondary)]",
              container === PANEL ? "w-[110px]" : "w-[160px]",
            )}
          >
            {layout.options.propertyIcons ? (
              <Icon
                name={propertyIcons[property.type] ?? "Square"}
                size={15}
                className="shrink-0"
              />
            ) : null}
            <span className="truncate">{property.name}</span>
          </span>
          <span className="pointer-events-none min-w-0 flex-1 truncate text-[14px]">
            {previewValue(property)}
          </span>
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`${property.name} options`}
                className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/prop:opacity-100 group-focus-within/prop:opacity-100 data-[state=open]:bg-[var(--bg-active)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              >
                <MoreHorizontal size={14} />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[210px]">
              {listOf(layout, container).length > 1 ? (
                <>
                  <MenuItem
                    icon={<ArrowUp size={15} />}
                    disabled={listOf(layout, container)[0] === property.id}
                    onSelect={() =>
                      setLayout((l) =>
                        withList(l, container, stepIn(listOf(l, container), property.id, -1)),
                      )
                    }
                  >
                    Move up
                  </MenuItem>
                  <MenuItem
                    icon={<ArrowDown size={15} />}
                    disabled={listOf(layout, container).at(-1) === property.id}
                    onSelect={() =>
                      setLayout((l) =>
                        withList(l, container, stepIn(listOf(l, container), property.id, 1)),
                      )
                    }
                  >
                    Move down
                  </MenuItem>
                  <MenuSeparator />
                </>
              ) : null}
              <MenuLabel>Move to</MenuLabel>
              {groups.map((g, i) =>
                g.id === container ? null : (
                  <MenuItem
                    key={g.id}
                    onSelect={() => setLayout((l) => placeProperty(l, property.id, g.id))}
                  >
                    {sectionLabel(g, i)}
                  </MenuItem>
                ),
              )}
              {container !== PANEL ? (
                <MenuItem onSelect={() => setLayout((l) => placeProperty(l, property.id, PANEL))}>
                  Side panel
                </MenuItem>
              ) : null}
              <MenuSeparator />
              <MenuItem
                icon={<EyeOff size={15} />}
                onSelect={() => setLayout((l) => placeProperty(l, property.id, null))}
              >
                Hide on all pages
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      )}
    </SortableProperty>
  );

  const addPropertyPicker = (target: string, trigger: ReactNode) => (
    <AddPropertyPicker
      title={target === PANEL ? "Add to panel" : "Add property"}
      properties={properties.filter((p) => containerOf(layout, p.id) !== target)}
      whereIs={(p) => (placed.has(p.id) ? containerName(containerOf(layout, p.id)) : "Hidden")}
      onPick={(p) => setLayout((l) => placeProperty(l, p.id, target))}
      onCreate={(type, label) => void createProperty(type, label, target)}
    >
      {trigger}
    </AddPropertyPicker>
  );

  const sectionBody = (section: RowLayoutSection) => {
    if (section.type === "content")
      return (
        <p className="text-[14px] text-[var(--text-quaternary)]">
          {previewRow ? "Page content" : "Empty"}
        </p>
      );
    if (section.type === "discussion")
      return (
        <div>
          <p className="mb-2 text-[14px] font-semibold text-[var(--text-secondary)]">Comments</p>
          <div className="flex items-center gap-2 text-[14px] text-[var(--text-quaternary)]">
            <MessageSquare size={16} /> Add a comment…
          </div>
        </div>
      );
    return (
      <PropertyContainer id={section.id} ids={section.propertyIds}>
        {section.propertyIds.length ? (
          section.propertyIds.flatMap((id) => {
            const p = byId.get(id);
            return p ? [propertyRow(p, section.id)] : [];
          })
        ) : (
          <p className="rounded-[8px] border border-dashed border-[var(--border-strong)] px-3 py-3 text-center text-[13px] text-[var(--text-secondary)]">
            Drag properties here, or add one below
          </p>
        )}
        {addPropertyPicker(
          section.id,
          <button
            type="button"
            className="easel-hover mt-1 flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]"
          >
            <Plus size={15} /> Add property
          </button>,
        )}
      </PropertyContainer>
    );
  };

  const groupIndex = (section: RowLayoutSection) => groups.findIndex((g) => g.id === section.id);
  const previewTitle =
    previewRow?.title || templates.find((t) => t.id === previewId)?.title || "Untitled";

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && void requestClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-50 bg-[var(--bg-overlay)]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--bg-secondary)] outline-none sm:inset-3 sm:rounded-[14px] sm:border sm:border-[var(--border)]"
          style={{ boxShadow: "var(--shadow-popover)" }}
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          {/* Top bar */}
          <header className="grid h-16 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:px-3">
            <div className="max-sm:hidden" />
            <div className="flex min-w-0 flex-col items-center max-sm:items-start">
              <DialogPrimitive.Title className="flex max-w-full items-center gap-1.5 text-[14px] font-semibold">
                <PageIcon icon={database.icon} size={16} kind="database" />
                <span className="truncate">{database.title || "Untitled database"}</span>
              </DialogPrimitive.Title>
              <Menu>
                <MenuTrigger asChild>
                  <button
                    type="button"
                    className="easel-hover flex h-6 max-w-full items-center gap-1 rounded-[8px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] max-sm:-ml-1.5"
                  >
                    <span className="shrink-0">Preview:</span>
                    <span className="max-w-[200px] truncate">{previewTitle}</span>
                    <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                  </button>
                </MenuTrigger>
                <MenuContent align="center" className="w-[240px]">
                  <MenuLabel>Preview with</MenuLabel>
                  <MenuRadioGroup
                    value={previewId ?? EMPTY_PREVIEW}
                    onValueChange={(id) => setPreviewId(id === EMPTY_PREVIEW ? null : id)}
                  >
                    {templates.map((t) => (
                      <MenuRadioItem key={t.id} value={t.id}>
                        {t.title || "Untitled template"}
                      </MenuRadioItem>
                    ))}
                    {previewRowId && !templates.some((t) => t.id === previewRowId) ? (
                      <MenuRadioItem value={previewRowId}>This page</MenuRadioItem>
                    ) : null}
                    <MenuRadioItem value={EMPTY_PREVIEW}>Empty page</MenuRadioItem>
                  </MenuRadioGroup>
                </MenuContent>
              </Menu>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="subtle"
                size="sm"
                onClick={() => void requestClose()}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button variant="primary" size="sm" loading={saving} onClick={() => void save(false)}>
                Apply<span className="max-sm:hidden"> to all pages</span>
              </Button>
            </div>
          </header>

          <DndContext
            sensors={sensors}
            collisionDetection={collision}
            onDragStart={({ active }) => setDragging(String(active.id))}
            onDragOver={onDragOver}
            onDragEnd={onDragEnd}
            onDragCancel={() => setDragging(null)}
          >
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3 lg:flex-row lg:overflow-hidden">
              {/* Canvas + panel */}
              {/* Below lg the canvas keeps a usable height; on phones it and the side panel
                  stack and the whole editor scrolls as one, so nothing is squeezed or hidden. */}
              <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-[12px] border-2 border-[var(--accent)] bg-[var(--bg-primary)] max-lg:min-h-[min(72vh,640px)] max-sm:min-h-0 max-sm:flex-none max-sm:flex-col max-sm:overflow-visible">
                <div className="easel-scroll min-w-0 flex-1 overflow-y-auto px-4 py-6 max-sm:overflow-visible sm:px-10">
                  <div className="mx-auto max-w-[760px]">
                    <LayoutCard label="Heading">
                      <p className="mb-1 text-[13px] text-[var(--text-secondary)]">
                        ↙ No backlinks
                      </p>
                      <p className="text-[32px] font-bold leading-tight">
                        {previewRow?.title || (
                          <span className="text-[var(--text-quaternary)]">{previewTitle}</span>
                        )}
                      </p>
                    </LayoutCard>

                    {layout.structure === "tabbed" ? (
                      <div className="mt-3 flex flex-wrap gap-0.5 px-1">
                        {layout.sections.map((s, i) => (
                          <span
                            key={s.id}
                            className={cn(
                              "flex h-7 items-center rounded-[8px] px-2 text-[14px] font-medium",
                              i === 0
                                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)]",
                            )}
                          >
                            {sectionLabel(s, groupIndex(s))}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    <AddBetween
                      canAddDiscussion={!hasDiscussion}
                      full={layout.sections.length >= MAX_LAYOUT_SECTIONS}
                      onAdd={(type) => addSection(type, 0)}
                    />
                    <SortableContext
                      items={layout.sections.map((s) => sid(s.id))}
                      strategy={verticalListSortingStrategy}
                    >
                      {layout.sections.map((section, index) => (
                        <div key={section.id}>
                          <SortableSection id={section.id}>
                            {(handle, isDragging) => (
                              <LayoutCard
                                label={
                                  section.type === "properties"
                                    ? section.title || "Property group"
                                    : section.type === "discussion"
                                      ? "Page discussions"
                                      : "Content"
                                }
                                handle={handle}
                                lifted={isDragging}
                                onRename={
                                  section.type === "properties"
                                    ? (title) => renameGroup(section.id, title)
                                    : undefined
                                }
                                onRemove={
                                  section.type === "content"
                                    ? undefined
                                    : () => removeSection(section.id)
                                }
                                onMove={(step) =>
                                  setLayout((l) => ({
                                    ...l,
                                    sections: stepIn(
                                      l.sections,
                                      l.sections.find((s) => s.id === section.id)!,
                                      step,
                                    ),
                                  }))
                                }
                                canMove={{
                                  up: index > 0,
                                  down: index < layout.sections.length - 1,
                                }}
                              >
                                {sectionBody(section)}
                              </LayoutCard>
                            )}
                          </SortableSection>
                          <AddBetween
                            canAddDiscussion={!hasDiscussion}
                            full={layout.sections.length >= MAX_LAYOUT_SECTIONS}
                            onAdd={(type) => addSection(type, index + 1)}
                          />
                        </div>
                      ))}
                    </SortableContext>
                  </div>
                </div>

                {/* Side panel */}
                <div
                  className={cn(
                    "flex shrink-0 flex-col border-[var(--border)] transition-[width] max-sm:border-t sm:border-l",
                    panelOpen ? "sm:w-[300px]" : "sm:w-11",
                  )}
                >
                  <p className={cn(settingsLabelClass, "px-4 pb-2 pt-4 sm:hidden")}>Side panel</p>
                  <div className="flex h-11 shrink-0 items-center px-2 max-sm:hidden">
                    <Tooltip label={panelOpen ? "Collapse side panel" : "Expand side panel"}>
                      <button
                        type="button"
                        aria-label={panelOpen ? "Collapse side panel" : "Expand side panel"}
                        aria-expanded={panelOpen}
                        onClick={() => setPanelOpen((v) => !v)}
                        className="easel-hover easel-press flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
                      >
                        <ChevronsRight size={16} className={panelOpen ? undefined : "rotate-180"} />
                      </button>
                    </Tooltip>
                  </div>
                  {panelOpen ? (
                    <div className="easel-scroll flex-1 overflow-y-auto px-3 pb-4 max-sm:overflow-visible">
                      <div className="mb-3 flex justify-center">
                        {addPropertyPicker(
                          PANEL,
                          <button
                            type="button"
                            className="easel-hover easel-press flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent-bg)] px-3 text-[14px] font-medium text-[var(--accent-text)] shadow-[inset_0_0_0_1px_var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_18%,transparent)]"
                          >
                            <Plus size={15} /> Add to panel
                          </button>,
                        )}
                      </div>
                      <PropertyContainer id={PANEL} ids={layout.panel}>
                        {layout.panel.length ? (
                          layout.panel.flatMap((id) => {
                            const p = byId.get(id);
                            return p ? [propertyRow(p, PANEL)] : [];
                          })
                        ) : (
                          <div
                            className={cn(
                              "flex h-40 items-center justify-center rounded-[12px] border border-dashed border-[var(--border-strong)] px-4 text-center text-[13px] text-[var(--text-secondary)] [text-wrap:balance]",
                              dragging?.startsWith("p:") &&
                                "border-[var(--accent)] bg-[var(--accent-bg)] text-[var(--accent-text)]",
                            )}
                          >
                            Drag properties here to show them beside every page
                          </div>
                        )}
                      </PropertyContainer>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Page settings */}
              <aside className="easel-scroll shrink-0 overflow-y-auto px-2 lg:w-[300px]">
                <h2 className="mb-4 mt-1 text-[16px] font-semibold">Page settings</h2>
                <p className={cn(settingsLabelClass, "mb-2")}>Structure</p>
                <div className="mb-6 grid grid-cols-2 gap-2">
                  {(["simple", "tabbed"] as RowLayoutStructure[]).map((structure) => (
                    <button
                      key={structure}
                      type="button"
                      aria-pressed={layout.structure === structure}
                      onClick={() => setLayout((l) => ({ ...l, structure }))}
                      className="group/structure flex flex-col items-center gap-1.5"
                    >
                      <StructureThumb
                        structure={structure}
                        selected={layout.structure === structure}
                      />
                      <span
                        className={cn(
                          "text-[13px]",
                          layout.structure === structure
                            ? "font-medium text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)]",
                        )}
                      >
                        {structure === "simple" ? "Simple" : "Tabbed"}
                      </span>
                    </button>
                  ))}
                </div>

                <p className={cn(settingsLabelClass, "mb-1")}>Options</p>
                <OptionRow
                  label="Page discussions"
                  checked={hasDiscussion}
                  onChange={toggleDiscussion}
                />
                <OptionRow
                  label="Property icons"
                  checked={layout.options.propertyIcons}
                  onChange={(v) =>
                    setLayout((l) => ({ ...l, options: { ...l.options, propertyIcons: v } }))
                  }
                />
                <OptionRow
                  label="Full width"
                  hint="Every page in this database uses the full window width"
                  checked={layout.options.fullWidth}
                  onChange={(v) =>
                    setLayout((l) => ({ ...l, options: { ...l.options, fullWidth: v } }))
                  }
                />

                <p className={cn(settingsLabelClass, "mb-1 mt-6")}>Hidden properties</p>
                {properties.some((p) => !placed.has(p.id)) ? (
                  properties
                    .filter((p) => !placed.has(p.id))
                    .map((p) => (
                      <div
                        key={p.id}
                        className="flex min-h-[30px] items-center gap-2 text-[14px] text-[var(--text-secondary)]"
                      >
                        <Icon
                          name={propertyIcons[p.type] ?? "Square"}
                          size={15}
                          className="shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        <button
                          type="button"
                          aria-label={`Show ${p.name}`}
                          className="easel-hover flex h-6 shrink-0 items-center rounded-[8px] px-1.5 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                          onClick={() =>
                            setLayout((l) =>
                              placeProperty(
                                l,
                                p.id,
                                l.sections.find((s) => s.type === "properties")?.id ?? PANEL,
                              ),
                            )
                          }
                        >
                          Show
                        </button>
                      </div>
                    ))
                ) : (
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Every property is on the page.
                  </p>
                )}

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save(true)}
                  className="easel-hover -ml-1.5 mt-6 flex h-7 items-center rounded-[8px] px-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-40"
                >
                  Reset to the default layout
                </button>
              </aside>
            </div>
          </DndContext>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ---------------------------------------------------------------------------------------------

type HandleProps = Record<string, unknown>;

function SortableSection({
  id,
  children,
}: {
  id: string;
  children: (handle: HandleProps, isDragging: boolean) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sid(id),
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("relative", isDragging && "z-10")}
    >
      {children({ ...attributes, ...listeners }, isDragging)}
    </div>
  );
}

function SortableProperty({
  id,
  children,
}: {
  id: string;
  children: (handle: HandleProps) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: pid(id),
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "relative",
        isDragging &&
          "z-10 rounded-[8px] bg-[var(--bg-primary)] opacity-90 shadow-[var(--shadow-popover)]",
      )}
    >
      {children({ ...attributes, ...listeners })}
    </div>
  );
}

function PropertyContainer({
  id,
  ids,
  children,
}: {
  id: string;
  ids: string[];
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: cid(id) });
  return (
    <SortableContext items={ids.map(pid)} strategy={verticalListSortingStrategy}>
      <div
        ref={setNodeRef}
        className={cn("rounded-[8px] transition-colors", isOver && "bg-[var(--accent-bg)]")}
      >
        {children}
      </div>
    </SortableContext>
  );
}

function LayoutCard({
  label,
  handle,
  lifted,
  onRename,
  onRemove,
  onMove,
  canMove,
  children,
}: {
  label: string;
  handle?: HandleProps;
  lifted?: boolean;
  onRename?: (title: string) => void;
  onRemove?: () => void;
  /** The menu alternative to dragging the section. */
  onMove?: (step: -1 | 1) => void;
  canMove?: { up: boolean; down: boolean };
  children: ReactNode;
}) {
  const [renaming, setRenaming] = useState(false);
  return (
    <section
      className={cn(
        "group/card overflow-hidden rounded-[12px] border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--bg-primary)] transition-shadow",
        lifted && "shadow-[var(--shadow-popover)]",
      )}
    >
      <div className="flex h-10 items-center gap-1.5 bg-[var(--accent-bg)] px-2 text-[14px] font-medium text-[var(--accent-text)]">
        {handle ? (
          <button
            type="button"
            aria-label={`Drag ${label}`}
            className="easel-hover flex h-7 w-5 shrink-0 cursor-grab items-center justify-center rounded-[4px] hover:bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] active:cursor-grabbing"
            {...handle}
          >
            <GripVertical size={14} />
          </button>
        ) : (
          <span className="w-1" />
        )}
        {renaming && onRename ? (
          <input
            autoFocus
            defaultValue={label === "Property group" ? "" : label}
            placeholder="Property group"
            maxLength={80}
            aria-label="Group name"
            data-bare
            className="h-7 min-w-0 flex-1 rounded-[8px] bg-[var(--bg-primary)] px-1.5 text-[14px] font-normal text-[var(--text-primary)] outline-none ring-1 ring-[var(--accent)]"
            onBlur={(e) => {
              onRename(e.target.value.trim());
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        ) : onRename ? (
          <button
            type="button"
            title="Rename"
            className="min-w-0 flex-1 truncate text-left"
            onClick={() => setRenaming(true)}
          >
            {label}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate">{label}</span>
        )}
        {onRename || onRemove || onMove ? (
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`${label} options`}
                className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] opacity-0 hover:bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] focus-visible:opacity-100 group-hover/card:opacity-100 group-focus-within/card:opacity-100 data-[state=open]:bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              >
                <MoreHorizontal size={16} />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[200px]">
              {onRename ? (
                <MenuItem icon={<Pencil size={15} />} onSelect={() => setRenaming(true)}>
                  Rename
                </MenuItem>
              ) : null}
              {onMove ? (
                <>
                  <MenuItem
                    icon={<ArrowUp size={15} />}
                    disabled={!canMove?.up}
                    onSelect={() => onMove(-1)}
                  >
                    Move up
                  </MenuItem>
                  <MenuItem
                    icon={<ArrowDown size={15} />}
                    disabled={!canMove?.down}
                    onSelect={() => onMove(1)}
                  >
                    Move down
                  </MenuItem>
                </>
              ) : null}
              {onRemove ? <MenuSeparator /> : null}
              {onRemove ? (
                <MenuItem icon={<Trash2 size={15} />} destructive onSelect={onRemove}>
                  Remove from layout
                </MenuItem>
              ) : null}
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

function AddBetween({
  canAddDiscussion,
  full,
  onAdd,
}: {
  canAddDiscussion: boolean;
  full: boolean;
  onAdd: (type: "properties" | "discussion") => void;
}) {
  if (full) return <div className="h-4" />;
  return (
    <div className="group/add flex h-10 items-center justify-center">
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="Add a section here"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent)] opacity-0 shadow-[inset_0_0_0_1px_var(--accent)] transition-opacity focus-visible:opacity-100 group-hover/add:opacity-100 group-focus-within/add:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
          >
            <Plus size={16} />
          </button>
        </MenuTrigger>
        <MenuContent align="center" className="w-[220px]">
          <MenuItem icon={<Layers size={15} />} onSelect={() => onAdd("properties")}>
            Property group
          </MenuItem>
          {canAddDiscussion ? (
            <MenuItem icon={<MessageSquare size={15} />} onSelect={() => onAdd("discussion")}>
              Page discussions
            </MenuItem>
          ) : null}
        </MenuContent>
      </Menu>
    </div>
  );
}

function AddPropertyPicker({
  title,
  properties,
  whereIs,
  onPick,
  onCreate,
  children,
}: {
  title: string;
  properties: PropertyDTO[];
  whereIs: (p: PropertyDTO) => string;
  onPick: (p: PropertyDTO) => void;
  onCreate: (type: string, label: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const existing = properties.filter((p) => !q || p.name.toLowerCase().includes(q));
  const types = [...propertyTypeGroups.basic, ...propertyTypeGroups.advanced].filter(
    (t) => t.id !== "title" && (!q || t.label.toLowerCase().includes(q)),
  );
  const pick = (run: () => void) => {
    run();
    setOpen(false);
    setQuery("");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-0">
        <div className="p-2">
          <p className="mb-1.5 px-1 pt-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
            {title}
          </p>
          <label className="flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
            <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              autoFocus
              data-bare
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const first = existing[0];
                const type = types[0];
                if (first) pick(() => onPick(first));
                else if (type) pick(() => onCreate(type.id, type.label));
              }}
              aria-label="Search properties"
              placeholder="Search or create a property…"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </label>
        </div>
        <div className="easel-scroll max-h-[360px] overflow-y-auto px-1 pb-1">
          {existing.length ? (
            <>
              <p className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                Use an existing property
              </p>
              {existing.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => pick(() => onPick(p))}
                  className="easel-hover flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
                    <Icon name={propertyIcons[p.type] ?? "Square"} size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] leading-[20px]">{p.name}</span>
                    <span className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                      {whereIs(p)}
                    </span>
                  </span>
                </button>
              ))}
            </>
          ) : null}
          {types.length ? (
            <>
              <p className="mt-1 flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                Create a new property
              </p>
              {types.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => pick(() => onCreate(t.id, t.label))}
                  className="easel-hover flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1 text-left hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
                    <Icon name={propertyIcons[t.id] ?? "Square"} size={16} />
                  </span>
                  <span className="text-[14px]">{t.label}</span>
                </button>
              ))}
            </>
          ) : null}
          {!existing.length && !types.length ? (
            <p className="px-2 py-2 text-[13px] text-[var(--text-secondary)]">
              No properties match “{query.trim()}”.
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function StructureThumb({
  structure,
  selected,
}: {
  structure: RowLayoutStructure;
  selected: boolean;
}) {
  return (
    <span
      className={cn(
        "flex h-[92px] w-full flex-col gap-1.5 rounded-[12px] border-2 bg-[var(--bg-primary)] p-3 transition-colors",
        selected
          ? "border-[var(--accent)]"
          : "border-[var(--border)] group-hover/structure:border-[var(--border-strong)]",
      )}
    >
      <span className="h-1.5 w-1/2 rounded-full bg-[var(--text-quaternary)]" />
      {structure === "tabbed" ? (
        <span className="flex gap-1">
          <span className="h-1.5 w-1/4 rounded-full bg-[var(--text-tertiary)]" />
          <span className="h-1.5 w-1/4 rounded-full bg-[var(--text-quaternary)]" />
          <span className="h-1.5 w-1/5 rounded-full bg-[var(--text-quaternary)]" />
        </span>
      ) : null}
      <span className="flex-1 rounded-[4px] bg-[var(--bg-hover)]" />
    </span>
  );
}

function OptionRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center gap-3 py-1 text-[14px]">
      <span className="min-w-0 flex-1">
        {label}
        {hint ? (
          <span className="block text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {hint}
          </span>
        ) : null}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}
