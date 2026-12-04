"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import type { MenuInput } from "@/lib/menu-entries";
import {
  type CustomSection,
  MAX_PRESETS,
  SIDEBAR_ITEMS,
  type SidebarBuiltInId,
  type SidebarItemId,
  type SidebarPreset,
  addCustomSection,
  addItem,
  addedTarget,
  isBuiltIn,
  itemKind,
  moveItem,
  removeItem,
} from "@/lib/sidebar-prefs";
import type { SidebarNode, SidebarTeamspace } from "@/server/db/queries/sidebar";
import { EaselAgentFace } from "@/ui/ai/agent-avatar";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Database,
  FileText,
  GripVertical,
  Hash,
  History,
  Home,
  Inbox,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Lock,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  Settings,
  SquarePen,
  Star,
  Trash2,
  Users,
  X,
} from "@/ui/icons";
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon, type PageIconValue } from "../page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Tooltip } from "../tooltip";
import { LayoutIconButton } from "./layout-icon-picker";
import { singularLabel } from "./shortcuts";
import { openNameDialog } from "./sidebar-chat";
import { updateSidebarPrefs } from "./sidebar-prefs";
import { PresetIcon } from "./sidebar-preset-icon";
import { TeamspaceTile } from "./teamspace-tile";

/**
 * Sidebar layouts, the way Notion does them: the tabs along the top are the layouts, each its
 * own list of shortcuts and sections. The tab in use fills in and opens out to its name (when
 * the row has room), with a pill that slides from tab to tab. A layout is edited in place:
 * "Edit layout" turns the list into a sortable one with "Add shortcut" and "Add section", and
 * Done puts it back.
 */

/** Opens a layout for editing in the sidebar (from Settings > Sidebar, say). */
export const EDIT_LAYOUT_EVENT = "easel:edit-sidebar-layout";
export const editLayout = (presetId?: string) =>
  window.dispatchEvent(new CustomEvent(EDIT_LAYOUT_EVENT, { detail: presetId }));

/** Icons for the built-in items, wherever they are listed. */
export const ITEM_ICONS: Record<SidebarBuiltInId, ReactNode> = {
  search: <Search size={15} />,
  home: <Home size={15} />,
  chat: <EaselAgentFace size={16} />,
  calendar: <CalendarDays size={15} />,
  mail: <Mail size={15} />,
  messages: <MessageSquare size={15} />,
  channels: <Hash size={15} />,
  "direct-messages": <MessageSquareText size={15} />,
  inbox: <Inbox size={15} />,
  "new-page": <SquarePen size={15} />,
  "new-chat": <MessageSquarePlus size={15} />,
  "new-database": <Database size={15} />,
  recents: <History size={15} />,
  favorites: <Star size={15} />,
  agents: <EaselAgentFace size={16} />,
  teamspaces: <Users size={15} />,
  shared: <LayoutGrid size={15} />,
  private: <Lock size={15} />,
  updates: <Clock3 size={15} />,
  templates: <LayoutTemplate size={15} />,
  trash: <Trash2 size={15} />,
  settings: <Settings size={15} />,
};

// ---------------------------------------------------------------------------------------------
// Pages added as shortcuts: their titles and icons, from the sidebar tree when it has them and
// otherwise looked up once (batched) and kept for the session.

type PageInfo = { id: string; title: string; icon: PageIconValue; kind?: SidebarNode["kind"] };
const pageInfo = new Map<string, PageInfo>();
const pageWaiters = new Set<() => void>();
let pending: Set<string> | null = null;

function lookUp(ids: string[]) {
  const missing = ids.filter((id) => !pageInfo.has(id));
  if (!missing.length) return;
  if (pending) {
    for (const id of missing) pending.add(id);
    return;
  }
  pending = new Set(missing);
  queueMicrotask(() => {
    const batch = [...(pending ?? [])];
    pending = null;
    apiGet<{ pages: { id: string; title: string; icon: PageIconValue; noAccess?: boolean }[] }>(
      `/api/pages/lookup?ids=${batch.join(",")}`,
    )
      .then((res) => {
        for (const page of res.pages)
          pageInfo.set(page.id, { id: page.id, title: page.title, icon: page.icon });
        for (const notify of pageWaiters) notify();
      })
      .catch(() => {});
  });
}

/** What the sidebar knows about some pages, filled in from a lookup for those it doesn't. */
export function usePageInfo(ids: string[], known: (id: string) => SidebarNode | null) {
  const [, bump] = useState(0);
  const key = ids.join(",");
  useEffect(() => {
    const notify = () => bump((n) => n + 1);
    pageWaiters.add(notify);
    lookUp(ids.filter((id) => !known(id)));
    return () => {
      pageWaiters.delete(notify);
    };
  }, [key]);
  return (id: string): PageInfo | null => {
    const node = known(id);
    if (node) return { id, title: node.title, icon: node.icon as PageIconValue, kind: node.kind };
    return pageInfo.get(id) ?? null;
  };
}

/** A label and icon for any item a layout can hold. */
export function useItemMeta(
  ids: SidebarItemId[],
  teamspaces: SidebarTeamspace[],
  known: (id: string) => SidebarNode | null,
  customSections: CustomSection[] = [],
) {
  const pageIds = ids
    .filter((id) => id.startsWith("page:") || id.startsWith("row:"))
    .map((id) => addedTarget(id)!);
  const page = usePageInfo(pageIds, known);
  return (id: SidebarItemId): { label: string; icon: ReactNode } => {
    if (isBuiltIn(id)) return { label: SIDEBAR_ITEMS[id].label, icon: ITEM_ICONS[id] };
    const target = addedTarget(id)!;
    if (id.startsWith("section:"))
      return {
        label: customSections.find((s) => s.id === target)?.name ?? "Section",
        icon: <Layers size={15} />,
      };
    if (id.startsWith("teamspace:")) {
      const ts = teamspaces.find((t) => t.id === target);
      return {
        label: ts?.name ?? "A teamspace you left",
        icon: ts ? (
          <TeamspaceTile name={ts.name} icon={ts.icon} color={ts.color} size={16} />
        ) : (
          <Users size={15} />
        ),
      };
    }
    const info = page(target);
    if (id.startsWith("row:"))
      return {
        label: info ? `New ${singularLabel(info.title || "page")}` : "New row",
        icon: <Plus size={15} />,
      };
    return {
      label: info?.title || "Untitled",
      icon: <PageIcon icon={info?.icon ?? null} size={15} kind={info?.kind} />,
    };
  };
}

// ---------------------------------------------------------------------------------------------
// The tabs along the top.

/** Room kept between the last tab and the + button when a name opens out. */
const TAB_AIR = 6;

export function LayoutTabs({
  presets,
  activeId,
  onSelect,
  onNew,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  presets: SidebarPreset[];
  activeId: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onEdit: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const navRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const [room, setRoom] = useState(true);
  const [moving, setMoving] = useState(false);
  const selected = Math.max(
    0,
    presets.findIndex((p) => p.id === activeId),
  );
  const canAdd = presets.length < MAX_PRESETS;

  // Whether the tab in use can show its name, and where the pill goes. Both come from the
  // row's final shape (one tab open, the rest icons), not from mid-animation widths, so the
  // pill and the opening tab move together.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let live = true;
    const measure = () => {
      if (!live || !nav.clientWidth) return;
      const style = getComputedStyle(nav);
      const gap = Number.parseFloat(style.columnGap) || 0;
      const padLeft = Number.parseFloat(style.paddingLeft) || 0;
      const inner = nav.clientWidth - padLeft - (Number.parseFloat(style.paddingRight) || 0);
      const fixed = [...nav.querySelectorAll<HTMLElement>("[data-tab-fixed]")];
      const used =
        fixed.reduce((sum, el) => sum + el.offsetWidth, 0) +
        gap * Math.max(0, fixed.length - 1) +
        TAB_AIR;
      const tabs = [...nav.querySelectorAll<HTMLElement>("[data-layout-tab]")];
      const cell = tabs[0]?.querySelector<HTMLElement>("[data-tab-fixed]")?.offsetWidth ?? 28;
      const text = tabs[selected]?.querySelector<HTMLElement>(".easel-sidebar-tab-text");
      const fits = !!text && inner - used >= text.offsetWidth;
      setRoom(fits);
      const pill = pillRef.current;
      if (pill && tabs[selected]) {
        const x = padLeft + selected * (cell + gap);
        const width = cell + (fits && text ? text.offsetWidth : 0);
        pill.style.transform = `translateX(${x}px)`;
        pill.style.width = `${width}px`;
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [selected, presets.length, presets.map((p) => p.name).join("\u0000")]);

  // The pill appears in place on first paint and only slides after that.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMoving(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div
      ref={navRef}
      role="tablist"
      aria-label="Sidebar layouts"
      className="easel-sidebar-tabs"
      data-moving={moving || undefined}
    >
      <span ref={pillRef} className="easel-sidebar-tabs-pill" aria-hidden />
      {presets.map((preset, index) => {
        const active = index === selected;
        const entries: MenuInput[] = [
          {
            type: "item",
            label: "Edit layout",
            icon: <Pencil size={15} />,
            onSelect: () => onEdit(preset.id),
          },
          canAdd && {
            type: "item",
            label: "Duplicate",
            icon: <Copy size={15} />,
            onSelect: () => onDuplicate(preset.id),
          },
          index > 0 && {
            type: "item",
            label: "Delete layout",
            icon: <Trash2 size={15} />,
            danger: true,
            onSelect: () => onDelete(preset.id),
          },
        ];
        return (
          <EntriesContextMenu key={preset.id} entries={entries}>
            <span className="contents">
              <Tooltip label={preset.name}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={preset.name}
                  data-layout-tab
                  data-selected={active || undefined}
                  data-open={(active && room) || undefined}
                  onClick={() => onSelect(preset.id)}
                  onDoubleClick={() => onEdit(preset.id)}
                  className="easel-sidebar-tab easel-press"
                >
                  <span className="easel-sidebar-tab-icon" data-tab-fixed>
                    <PresetIcon icon={preset.icon} name={preset.name} size={15} />
                  </span>
                  <span className="easel-sidebar-tab-label" aria-hidden>
                    <span className="easel-sidebar-tab-text">{preset.name}</span>
                  </span>
                </button>
              </Tooltip>
            </span>
          </EntriesContextMenu>
        );
      })}
      <span className="flex-1" />
      {canAdd ? (
        <Tooltip label="New layout">
          <button
            type="button"
            aria-label="New layout"
            onClick={onNew}
            data-tab-fixed
            className="easel-sidebar-tab easel-press"
          >
            <span className="easel-sidebar-tab-icon">
              <Plus size={15} />
            </span>
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Editing a layout in place.

const patchPreset = (presetId: string, patch: (preset: SidebarPreset) => Partial<SidebarPreset>) =>
  updateSidebarPrefs((prev) => ({
    presets: prev.presets.map((p) => (p.id === presetId ? { ...p, ...patch(p) } : p)),
  }));

export const addToLayout = (presetId: string, id: SidebarItemId) =>
  patchPreset(presetId, (p) => ({ items: addItem(p.items, id) }));

export const removeFromLayout = (presetId: string, id: SidebarItemId) =>
  patchPreset(presetId, (p) => ({ items: removeItem(p.items, id) }));

export function LayoutEditor({
  preset,
  teamspaces,
  customSections,
  known,
  available,
}: {
  preset: SidebarPreset;
  teamspaces: SidebarTeamspace[];
  /** The person's own sections, which any layout can show. */
  customSections: CustomSection[];
  known: (id: string) => SidebarNode | null;
  /** Built-ins that make sense for this person (Chat and Agents only when AI is on, …). */
  available: (id: SidebarBuiltInId) => boolean;
}) {
  const [name, setName] = useState(preset.name);
  useEffect(() => setName(preset.name), [preset.id]);
  const shown = preset.items.filter(
    (item) => item.visible && (!isBuiltIn(item.id) || available(item.id)),
  );
  const meta = useItemMeta(
    shown.map((item) => item.id),
    teamspaces,
    known,
    customSections,
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    patchPreset(preset.id, (p) => ({
      items: moveItem(p.items, active.id as SidebarItemId, over.id as SidebarItemId),
    }));
  };
  const commitName = () => {
    const next = name.trim();
    if (next && next !== preset.name) patchPreset(preset.id, () => ({ name: next }));
    else setName(preset.name);
  };

  return (
    <div className="easel-sidebar-editor flex flex-col gap-2 pb-2">
      <div className="flex items-center gap-1.5 px-1 pt-0.5">
        <LayoutIconButton
          icon={preset.icon}
          name={preset.name}
          onChange={(icon) => patchPreset(preset.id, () => ({ icon }))}
        />
        <input
          value={name}
          maxLength={40}
          aria-label="Layout name"
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="h-8 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] font-medium text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:shadow-[var(--shadow-focus)]"
        />
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={shown.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="flex flex-col gap-px" aria-label={`Items in ${preset.name}`}>
            {shown.map((item) => {
              const { label, icon } = meta(item.id);
              return (
                <EditorRow
                  key={item.id}
                  id={item.id}
                  label={label}
                  icon={icon}
                  section={itemKind(item.id) === "section"}
                  onRemove={() => removeFromLayout(preset.id, item.id)}
                />
              );
            })}
          </ul>
        </SortableContext>
      </DndContext>
      {shown.length ? null : (
        <p className="px-2 text-[13px] leading-5 text-[var(--text-tertiary)]">
          This layout is empty. Add the shortcuts and sections you want in it.
        </p>
      )}

      <div className="flex flex-col gap-px border-t border-[var(--border)] pt-2">
        <AddMenu
          kind="shortcut"
          preset={preset}
          teamspaces={teamspaces}
          customSections={customSections}
          available={available}
        />
        <AddMenu
          kind="section"
          preset={preset}
          teamspaces={teamspaces}
          customSections={customSections}
          available={available}
        />
      </div>
    </div>
  );
}

function EditorRow({
  id,
  label,
  icon,
  section,
  onRemove,
}: {
  id: SidebarItemId;
  label: string;
  icon: ReactNode;
  section: boolean;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-dragging={isDragging || undefined}
      className="easel-sbs-item group relative flex h-[30px] items-center gap-1.5 rounded-[6px] pr-0.5 hover:bg-[var(--sidebar-hover)]"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Move ${label}`}
        className="flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-[var(--text-quaternary)] outline-none group-hover:text-[var(--text-tertiary)] focus-visible:shadow-[var(--shadow-focus)] active:cursor-grabbing"
      >
        <GripVertical size={14} />
      </button>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--sidebar-text)]">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-[var(--sidebar-text)]">
        {label}
        {section ? (
          <span className="ml-1.5 text-[12px] text-[var(--text-tertiary)]">Section</span>
        ) : null}
      </span>
      <Tooltip label="Remove from layout">
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
          className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        >
          <X size={14} />
        </button>
      </Tooltip>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// "Add shortcut" and "Add section".

type Choice = {
  key: string;
  label: string;
  icon: ReactNode;
  /** Adds the item; or, for "Page" and "Teamspace", opens their list. */
  pick: () => void;
  more?: boolean;
};

type Hit = { id: string; title: string; icon: PageIconValue; kind: SidebarNode["kind"] };

function AddMenu({
  kind,
  preset,
  teamspaces,
  customSections,
  available,
}: {
  kind: "shortcut" | "section";
  preset: SidebarPreset;
  teamspaces: SidebarTeamspace[];
  customSections: CustomSection[];
  available: (id: SidebarBuiltInId) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [drill, setDrill] = useState<"page" | "row" | "teamspace" | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const shown = new Set(preset.items.filter((i) => i.visible).map((i) => i.id));
  const add = (id: SidebarItemId) => {
    addToLayout(preset.id, id);
    setOpen(false);
  };
  const builtIn = (id: SidebarBuiltInId): Choice | null =>
    available(id) && !shown.has(id)
      ? { key: id, label: SIDEBAR_ITEMS[id].label, icon: ITEM_ICONS[id], pick: () => add(id) }
      : null;
  const reset = () => {
    setQ("");
    setDrill(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const groups: { title: string; choices: (Choice | null)[] }[] =
    kind === "shortcut"
      ? [
          {
            title: "Create",
            choices: [
              builtIn("new-page"),
              builtIn("new-chat"),
              builtIn("new-database"),
              {
                key: "row",
                label: "New row in a database",
                icon: <Plus size={15} />,
                more: true,
                pick: () => {
                  setDrill("row");
                  setQ("");
                  requestAnimationFrame(() => inputRef.current?.focus());
                },
              },
            ],
          },
          {
            title: "Go to",
            choices: [
              {
                key: "page",
                label: "Page",
                icon: <FileText size={15} />,
                more: true,
                pick: () => {
                  setDrill("page");
                  setQ("");
                  requestAnimationFrame(() => inputRef.current?.focus());
                },
              },
              builtIn("home"),
              builtIn("chat"),
              builtIn("inbox"),
              builtIn("calendar"),
              builtIn("mail"),
              builtIn("updates"),
              builtIn("templates"),
              builtIn("trash"),
              builtIn("settings"),
            ],
          },
        ]
      : [
          {
            title: "Pages",
            choices: [
              builtIn("favorites"),
              builtIn("recents"),
              builtIn("private"),
              builtIn("shared"),
              builtIn("teamspaces"),
              teamspaces.some((ts) => !shown.has(`teamspace:${ts.id}`))
                ? {
                    key: "teamspace",
                    label: "Teamspace",
                    icon: <Users size={15} />,
                    more: true,
                    pick: () => {
                      setDrill("teamspace");
                      setQ("");
                      requestAnimationFrame(() => inputRef.current?.focus());
                    },
                  }
                : null,
            ],
          },
          { title: "Chats", choices: [builtIn("agents")] },
          {
            title: "Your sections",
            choices: [
              ...customSections
                .filter((cs) => !shown.has(`section:${cs.id}`))
                .map(
                  (cs): Choice => ({
                    key: `section:${cs.id}`,
                    label: cs.name,
                    icon: <Layers size={15} />,
                    pick: () => add(`section:${cs.id}`),
                  }),
                ),
              {
                key: "new-section",
                label: "New section…",
                icon: <Plus size={15} />,
                pick: () => {
                  setOpen(false);
                  openNameDialog({
                    title: "New section",
                    label: "Name",
                    description:
                      "A section of your own, for conversations and page shortcuts. Only you see it.",
                    submit: "Create section",
                    onSubmit: (name) =>
                      updateSidebarPrefs((prev) =>
                        addCustomSection(prev, newId(), name, preset.id),
                      ),
                  });
                },
              },
            ],
          },
        ];

  const query = q.trim().toLowerCase();
  const visibleGroups = groups
    .map((g) => ({
      ...g,
      choices: g.choices.filter(
        (c): c is Choice => !!c && (!query || c.label.toLowerCase().includes(query)),
      ),
    }))
    .filter((g) => g.choices.length);

  const hits = usePageSearch((drill === "page" || drill === "row") && open, q, drill === "row");
  const teamspaceChoices = teamspaces.filter(
    (ts) => !shown.has(`teamspace:${ts.id}`) && (!query || ts.name.toLowerCase().includes(query)),
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) reset();
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="easel-hover flex h-[30px] items-center gap-1.5 rounded-[6px] px-1 text-left text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-secondary)] data-[state=open]:bg-[var(--sidebar-hover)]"
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <Plus size={15} />
          </span>
          {kind === "shortcut" ? "Add shortcut" : "Add section"}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        className="w-[280px] p-1.5"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {drill ? (
          <button
            type="button"
            onClick={() => {
              setDrill(null);
              setQ("");
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            className="easel-hover mb-1 flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <ChevronLeft size={14} />
            {drill === "page" ? "Pages" : drill === "row" ? "Databases" : "Teamspaces"}
          </button>
        ) : null}
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={
            drill === "page"
              ? "Find a page…"
              : drill === "row"
                ? "Find a database…"
                : drill === "teamspace"
                  ? "Find a teamspace…"
                  : kind === "shortcut"
                    ? "Search shortcuts…"
                    : "Search sections…"
          }
          aria-label={kind === "shortcut" ? "Search shortcuts" : "Search sections"}
          className="mb-1 h-8 w-full rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]"
        />
        {drill === "page" || drill === "row" ? (
          hits === null ? (
            <p className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">Searching…</p>
          ) : hits.length ? (
            hits.map((hit) => (
              <ChoiceRow
                key={hit.id}
                label={hit.title || "Untitled"}
                icon={
                  drill === "row" ? (
                    <Plus size={15} />
                  ) : (
                    <PageIcon icon={hit.icon} size={15} kind={hit.kind} />
                  )
                }
                hint={drill === "row" ? `New ${singularLabel(hit.title || "page")}` : undefined}
                onPick={() => {
                  pageInfo.set(hit.id, hit);
                  add(drill === "row" ? `row:${hit.id}` : `page:${hit.id}`);
                }}
              />
            ))
          ) : (
            <p className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">
              {drill === "row" ? "No databases found" : "No pages found"}
            </p>
          )
        ) : drill === "teamspace" ? (
          teamspaceChoices.length ? (
            teamspaceChoices.map((ts) => (
              <ChoiceRow
                key={ts.id}
                label={ts.name}
                icon={<TeamspaceTile name={ts.name} icon={ts.icon} color={ts.color} size={16} />}
                onPick={() => add(`teamspace:${ts.id}`)}
              />
            ))
          ) : (
            <p className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">
              No teamspaces to add
            </p>
          )
        ) : visibleGroups.length ? (
          visibleGroups.map((group) => (
            <div key={group.title} className="[&+&]:mt-1.5">
              <div className="px-2 pb-0.5 pt-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                {group.title}
              </div>
              {group.choices.map((choice) => (
                <ChoiceRow
                  key={choice.key}
                  label={choice.label}
                  icon={choice.icon}
                  more={choice.more}
                  onPick={choice.pick}
                />
              ))}
            </div>
          ))
        ) : (
          <p className="px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]">
            {query ? `Nothing matches “${q.trim()}”` : "Everything here is already in this layout"}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ChoiceRow({
  label,
  icon,
  more,
  hint,
  onPick,
}: {
  label: string;
  icon: ReactNode;
  more?: boolean;
  /** What picking it adds, when the label alone (a database's name) does not say. */
  hint?: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="easel-hover flex h-[30px] w-full min-w-0 items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:outline-none"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)]">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? (
        <span className="max-w-[45%] shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
          {hint}
        </span>
      ) : null}
      {more ? <ChevronRight size={14} className="shrink-0 text-[var(--text-tertiary)]" /> : null}
    </button>
  );
}

/** Pages by title for "Add shortcut → Page": recently edited ones until something is typed. */
function usePageSearch(active: boolean, q: string, databasesOnly = false): Hit[] | null {
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setHits(null);
    const timer = setTimeout(
      () => {
        apiGet<{
          hits: { pageId: string; title: string; icon: PageIconValue; kind: Hit["kind"] }[];
        }>(
          `/api/search?q=${encodeURIComponent(q)}&types=${databasesOnly ? "database" : "page,database"}&titleOnly=1&limit=8${q ? "" : "&sort=edited"}`,
        )
          .then((res) => {
            if (live)
              setHits(
                res.hits.map((h) => ({ id: h.pageId, title: h.title, icon: h.icon, kind: h.kind })),
              );
          })
          .catch(() => {
            if (live) setHits([]);
          });
      },
      q ? 180 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [active, q, databasesOnly]);
  return hits;
}

/** Shared by the sidebar: the built-ins worth offering, for whoever is signed in. */
export function useAvailable(opts: {
  canChat: boolean;
  aiHub: boolean;
  guest: boolean;
  /** Easel Chat's rooms: members only, while the workspace has chat on. */
  rooms: boolean;
}) {
  return useMemo(
    () =>
      (id: SidebarBuiltInId): boolean => {
        if (id === "chat" || id === "new-chat") return opts.canChat;
        if (id === "agents") return opts.aiHub && !opts.guest;
        if (id === "messages" || id === "channels" || id === "direct-messages") return opts.rooms;
        if (id === "templates" || id === "teamspaces" || id === "new-database") return !opts.guest;
        return true;
      },
    [opts.canChat, opts.aiHub, opts.guest, opts.rooms],
  );
}
