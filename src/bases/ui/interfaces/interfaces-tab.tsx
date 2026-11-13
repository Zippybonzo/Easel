"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import {
  ArrowLeftRight,
  ArrowUp,
  ChevronLeft,
  Copy,
  LayoutDashboard,
  Menu as MenuIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Type,
  X,
} from "@/ui/icons";
import { Checkbox, Input, Select, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AutomationDTO } from "../../automations";
import type { BaseCursor, Room } from "../../collab";
import type { FormDTO } from "../../forms";
import {
  type ElementType,
  type FilterState,
  GRID_COLUMNS,
  type InterfaceDTO,
  type InterfaceElement,
  type InterfaceLayout,
  compact,
} from "../../interfaces";
import { operatorKind } from "../../operators";
import { DATE_BUCKETS, type DateBucket } from "../../time-series";
import type { BaseTable } from "../../types";
import { baseDelete, basePatch, basePost } from "../api";
import { useBase } from "../context";
import { ElementView, type PageState } from "./elements";

const ROW = 44;
const GAP = 12;

const ELEMENT_META: Record<ElementType, { label: string; icon: string; w: number; h: number }> = {
  heading: { label: "Heading", icon: "Heading1", w: 12, h: 1 },
  text: { label: "Text", icon: "Type", w: 6, h: 2 },
  divider: { label: "Divider", icon: "Minus", w: 12, h: 1 },
  number: { label: "Number", icon: "Hash", w: 3, h: 3 },
  chart: { label: "Chart", icon: "BarChart3", w: 6, h: 7 },
  list: { label: "Record list", icon: "List", w: 6, h: 8 },
  kanban: { label: "Kanban", icon: "SquareKanban", w: 12, h: 8 },
  detail: { label: "Record detail", icon: "PanelRight", w: 6, h: 8 },
  filter: { label: "Filter control", icon: "Filter", w: 3, h: 2 },
  button: { label: "Button", icon: "MousePointerClick", w: 3, h: 2 },
};

function starter(
  kind: "blank" | "dashboard" | "review" | "list_detail",
  table: BaseTable | undefined,
  fields: ReturnType<ReturnType<typeof useBase>["fieldsOf"]>,
): InterfaceLayout {
  if (kind === "blank" || !table) return { elements: [] };
  const select = fields.find((f) => f.type === "single_select");
  const number = fields.find((f) => ["number", "currency"].includes(f.type));
  const date = fields.find((f) => f.type === "date");
  const el = (
    type: ElementType,
    x: number,
    y: number,
    w: number,
    h: number,
    config: InterfaceElement["config"],
  ): InterfaceElement => ({
    id: newId(),
    type,
    x,
    y,
    w,
    h,
    config: { tableId: table.id, ...config },
  });
  if (kind === "dashboard") {
    const elements: InterfaceElement[] = [
      el("heading", 0, 0, 12, 1, { text: `${table.name} overview` }),
      el("number", 0, 1, 3, 3, { title: "Records", fn: "count" }),
    ];
    if (number)
      elements.push(
        el("number", 3, 1, 3, 3, {
          title: `Total ${number.name}`,
          fn: "sum",
          valueFieldId: number.id,
          format: number.type === "currency" ? "currency" : "plain",
        }),
      );
    if (select) elements.push(el("filter", 6, 1, 3, 2, { filterFieldId: select.id }));
    if (select)
      elements.push(
        el("chart", 0, 4, 6, 7, { chart: "bar", groupFieldId: select.id, fn: "count" }),
      );
    if (date)
      elements.push(
        el("chart", 6, 4, 6, 7, {
          chart: "line",
          groupFieldId: date.id,
          fn: number ? "sum" : "count",
          valueFieldId: number?.id ?? null,
        }),
      );
    else if (select)
      elements.push(
        el("chart", 6, 4, 6, 7, { chart: "donut", groupFieldId: select.id, fn: "count" }),
      );
    elements.push(el("list", 0, 11, 12, 8, {}));
    return { elements };
  }
  const list = el("list", 0, 1, kind === "review" ? 5 : 6, 12, {});
  return {
    elements: [
      el("heading", 0, 0, 12, 1, { text: kind === "review" ? `Review ${table.name}` : table.name }),
      ...(select && kind === "review"
        ? [el("filter", 0, 1, 5, 2, { filterFieldId: select.id })]
        : []),
      { ...list, y: select && kind === "review" ? 3 : 1 },
      el("detail", kind === "review" ? 5 : 6, 1, kind === "review" ? 7 : 6, 14, {
        sourceElementId: list.id,
      }),
    ],
  };
}

export function InterfacesTab({
  selected,
  onSelect,
  room,
}: { selected: string | null; onSelect: (id: string | null) => void; room: Room<BaseCursor> }) {
  const { baseId, canManage, bundle, fieldsOf, dataVersion } = useBase();
  const { toast } = useToast();
  const [pages, setPages] = useState<InterfaceDTO[] | null>(null);
  const [automations, setAutomations] = useState<AutomationDTO[]>([]);
  const [forms, setForms] = useState<FormDTO[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    apiGet<{ interfaces: InterfaceDTO[] }>(`/api/bases/${baseId}/interfaces`)
      .then((r) => setPages(r.interfaces))
      .catch(() => setPages([]));
    apiGet<{ automations: AutomationDTO[] }>(`/api/bases/${baseId}/automations`)
      .then((r) => setAutomations(r.automations))
      .catch(() => {});
    apiGet<{ forms: FormDTO[] }>(`/api/bases/${baseId}/forms`)
      .then((r) => setForms(r.forms))
      .catch(() => {});
  }, [baseId, dataVersion]);
  // Data others change refreshes every element, at most a few times a second.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return room.onData(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setVersion((v) => v + 1);
      }, 500);
    });
  }, [room]);
  const current = pages?.find((p) => p.id === selected) ?? (!selected ? pages?.[0] : undefined);
  const listOnPhone = !selected && !!pages?.length;
  const create = async (kind: "blank" | "dashboard" | "review" | "list_detail") => {
    const table = bundle.tables[0];
    try {
      const res = await basePost<{ interface: InterfaceDTO }>(`/api/bases/${baseId}/interfaces`, {
        name: {
          blank: "Untitled page",
          dashboard: "Dashboard",
          review: "Record review",
          list_detail: "List and detail",
        }[kind],
        layout: starter(kind, table, table ? fieldsOf(table.id) : []),
      });
      setPages((p) => [...(p ?? []), res.interface]);
      onSelect(res.interface.id);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const newMenu = (trigger: React.ReactNode, tooltip?: string) => (
    <Menu modal={false}>
      {tooltip ? (
        <Tooltip label={tooltip}>
          <MenuTrigger asChild>{trigger}</MenuTrigger>
        </Tooltip>
      ) : (
        <MenuTrigger asChild>{trigger}</MenuTrigger>
      )}
      <MenuContent className="w-[260px]">
        <MenuLabel>Start from</MenuLabel>
        <MenuItem
          icon={<LayoutDashboard size={15} />}
          description="Numbers, charts and a list"
          onSelect={() => void create("dashboard")}
        >
          Dashboard
        </MenuItem>
        <MenuItem
          icon={<Icon name="PanelRight" size={15} />}
          description="Filter, pick a record, read it"
          onSelect={() => void create("review")}
        >
          Record review
        </MenuItem>
        <MenuItem
          icon={<Icon name="List" size={15} />}
          description="A list beside the selected record"
          onSelect={() => void create("list_detail")}
        >
          List and detail
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Plus size={15} />} onSelect={() => void create("blank")}>
          Blank page
        </MenuItem>
      </MenuContent>
    </Menu>
  );
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        // On a phone the list and the open item take turns: the list until something is
        // chosen, then the item with a way back.
        className={cn(
          "flex w-full shrink-0 flex-col border-[var(--border)] bg-[var(--bg-sidebar)] md:w-[240px] md:border-r",
          !listOnPhone && "max-md:hidden",
        )}
        aria-label="Interface pages"
      >
        <div className="flex h-11 shrink-0 items-center justify-between pl-4 pr-2">
          <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Pages</span>
          {canManage
            ? newMenu(
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="New page"
                  className="data-[state=open]:bg-[var(--bg-hover)]"
                >
                  <Plus size={14} aria-hidden />
                </Button>,
                "New page",
              )
            : null}
        </div>
        <div className="easel-scroll flex-1 overflow-y-auto px-2">
          {pages === null
            ? [0, 1].map((i) => <Skeleton key={i} className="mb-2 h-[30px] w-full" radius={8} />)
            : pages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelect(p.id)}
                  aria-current={current?.id === p.id ? "page" : undefined}
                  className={cn(
                    "easel-hover flex h-[30px] w-full min-w-0 items-center gap-2 rounded-[8px] px-2 text-left text-[14px]",
                    current?.id === p.id ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <LayoutDashboard
                    size={15}
                    aria-hidden
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                  <span className="min-w-0 truncate">{p.name}</span>
                </button>
              ))}
        </div>
      </nav>
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", listOnPhone && "max-md:hidden")}>
        {selected ? (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="easel-hover flex h-10 w-full shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] md:hidden"
          >
            <ChevronLeft size={16} aria-hidden /> Pages
          </button>
        ) : null}
        {/* The reveal wrapper is a grid whose row grows with its content. Left like that the
            page was as tall as its panels and its own scroller never had anything to scroll;
            the row is pinned to the space available instead. */}
        <RevealOnReady
          ready={pages !== null}
          className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>.easel-reveal-content]:h-full [&>.easel-reveal-content]:min-h-0"
          skeleton={<CanvasSkeleton />}
        >
          {current ? (
            <InterfacePage
              key={current.id}
              page={current}
              automations={automations}
              forms={forms}
              version={version}
              onSaved={(p) => setPages((list) => (list ?? []).map((x) => (x.id === p.id ? p : x)))}
              onDeleted={() => {
                setPages((list) => (list ?? []).filter((x) => x.id !== current.id));
                onSelect(null);
              }}
              onDuplicate={async () => {
                try {
                  const res = await basePost<{ interface: InterfaceDTO }>(
                    `/api/bases/${baseId}/interfaces`,
                    { name: `${current.name} copy`, layout: current.layout },
                  );
                  setPages((list) => [...(list ?? []), res.interface]);
                  onSelect(res.interface.id);
                } catch (e) {
                  toast((e as Error).message, { tone: "error" });
                }
              }}
            />
          ) : pages ? (
            <EmptyState
              icon={<LayoutDashboard size={16} />}
              title={pages.length ? "Choose a page" : "No interface pages yet"}
              description="Pages turn this base’s data into dashboards and review screens: numbers, charts, lists and details, with filters that drive them."
              action={
                canManage && !pages.length
                  ? newMenu(
                      <Button variant="primary" size="sm">
                        <Plus size={14} aria-hidden /> New page
                      </Button>,
                    )
                  : null
              }
            />
          ) : (
            <div className="h-full" />
          )}
        </RevealOnReady>
      </div>
    </div>
  );
}

function CanvasSkeleton() {
  return (
    <div className="p-6" aria-hidden>
      <Skeleton className="mb-4 h-7 w-[220px]" />
      <div className="grid grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[120px] w-full" radius={12} />
        ))}
      </div>
      <Skeleton className="mt-3 h-[300px] w-full" radius={12} />
    </div>
  );
}

function InterfacePage({
  page,
  automations,
  forms,
  version,
  onSaved,
  onDeleted,
  onDuplicate,
}: {
  page: InterfaceDTO;
  automations: AutomationDTO[];
  forms: FormDTO[];
  version: number;
  onSaved: (p: InterfaceDTO) => void;
  onDeleted: () => void;
  onDuplicate: () => Promise<void>;
}) {
  const { baseId, canManage, bundle, fieldsOf } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [layout, setLayout] = useState<InterfaceLayout>(page.layout);
  const [name, setName] = useState(page.name);
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(0);
  const [filters, setFilters] = useState<FilterState>({});
  const [selectedRecords, setSelectedRecords] = useState<Record<string, number | null>>({});
  const canvas = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const persist = useCallback(
    (next: InterfaceLayout, nextName = name) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        basePatch<{ interface: InterfaceDTO }>(`/api/bases/${baseId}/interfaces/${page.id}`, {
          name: nextName,
          layout: next,
        })
          .then((r) => onSaved(r.interface))
          .catch((e: Error) => toast(e.message, { tone: "error" }));
      }, 500);
    },
    [baseId, page.id, name, onSaved, toast],
  );
  const update = (next: InterfaceLayout) => {
    setLayout(next);
    persist(next);
  };
  const state: PageState = useMemo(
    () => ({
      filters,
      setFilter: (id, entry) =>
        setFilters((f) => {
          const next = { ...f };
          if (entry) next[id] = entry;
          else delete next[id];
          return next;
        }),
      selected: selectedRecords,
      select: (id, recordId) => setSelectedRecords((s) => ({ ...s, [id]: recordId })),
      automations,
      forms,
      version,
    }),
    [filters, selectedRecords, automations, forms, version],
  );
  const colW = (width - GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
  const height = Math.max(...layout.elements.map((e) => e.y + e.h), 6) * (ROW + GAP) + 80;

  const drag = (e: React.PointerEvent, el: InterfaceElement, mode: "move" | "resize") => {
    // Only the main button drags; a right-click belongs to the panel's context menu.
    if (!editing || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setActive(el.id);
    const sx = e.clientX;
    const sy = e.clientY;
    let next = el;
    const move = (ev: PointerEvent) => {
      const dx = Math.round((ev.clientX - sx) / (colW + GAP));
      const dy = Math.round((ev.clientY - sy) / (ROW + GAP));
      next =
        mode === "move"
          ? {
              ...el,
              x: Math.max(0, Math.min(GRID_COLUMNS - el.w, el.x + dx)),
              y: Math.max(0, el.y + dy),
            }
          : {
              ...el,
              w: Math.max(1, Math.min(GRID_COLUMNS - el.x, el.w + dx)),
              h: Math.max(1, Math.min(40, el.h + dy)),
            };
      setLayout((l) => ({ elements: l.elements.map((x) => (x.id === el.id ? next : x)) }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLayout((l) => {
        // Push anything the moved element now overlaps out of its way, then pack upwards.
        const others = l.elements
          .filter((x) => x.id !== next.id)
          .map((x) =>
            x.x < next.x + next.w &&
            x.x + x.w > next.x &&
            x.y < next.y + next.h &&
            x.y + x.h > next.y
              ? { ...x, y: next.y + next.h }
              : x,
          );
        const packed = { elements: compact([next, ...others]) };
        persist(packed);
        return packed;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const add = (type: ElementType) => {
    const meta = ELEMENT_META[type];
    const y = Math.max(0, ...layout.elements.map((e) => e.y + e.h));
    const el: InterfaceElement = { id: newId(), type, x: 0, y, w: meta.w, h: meta.h, config: {} };
    update({ elements: [...layout.elements, el] });
    setActive(el.id);
  };
  /**
   * A chart already set up as a trend: records per week over the first date in the first
   * table that has one (its created time if it has no date field), ready to switch to
   * months or a running total in the settings.
   */
  const addTimeSeries = () => {
    const meta = ELEMENT_META.chart;
    const y = Math.max(0, ...layout.elements.map((e) => e.y + e.h));
    let tableId: string | null = null;
    let dateId: string | null = null;
    for (const table of bundle.tables) {
      const dates = fieldsOf(table.id).filter((f) => operatorKind(f) === "date");
      const pick = dates.find((f) => f.type === "date") ?? dates[0];
      if (pick) {
        tableId = table.id;
        dateId = pick.id;
        break;
      }
    }
    const el: InterfaceElement = {
      id: newId(),
      type: "chart",
      x: 0,
      y,
      w: Math.max(meta.w, 8),
      h: meta.h,
      config: {
        tableId: tableId ?? bundle.tables[0]?.id ?? null,
        groupFieldId: dateId,
        chart: "line",
        fn: "count",
        bucket: "week",
      },
    };
    update({ elements: [...layout.elements, el] });
    setActive(el.id);
  };
  const activeEl = layout.elements.find((e) => e.id === active) ?? null;

  // The same actions from a panel's hamburger menu and from right-clicking it, in either mode.
  const panelActions = (el: InterfaceElement) => ({
    edit: () => {
      setRenaming(0);
      setEditing(true);
      setActive(el.id);
    },
    rename: () => {
      setEditing(true);
      setActive(el.id);
      setRenaming((n) => n + 1);
    },
    duplicate: () => {
      const copy: InterfaceElement = {
        ...el,
        id: newId(),
        y: el.y + el.h,
        config: JSON.parse(JSON.stringify(el.config)) as InterfaceElement["config"],
      };
      // Everything at or below the copy's slot moves down to make room for it.
      const shifted = layout.elements.map((x) => (x.y >= copy.y ? { ...x, y: x.y + el.h } : x));
      update({ elements: compact([...shifted, copy]) });
      setActive(copy.id);
    },
    fullWidth: () =>
      update({
        elements: compact(
          layout.elements.map((x) => (x.id === el.id ? { ...x, x: 0, w: GRID_COLUMNS } : x)),
        ),
      }),
    toTop: () =>
      update({
        elements: compact([
          { ...el, y: 0 },
          ...layout.elements.filter((x) => x.id !== el.id).map((x) => ({ ...x, y: x.y + el.h })),
        ]),
      }),
    remove: () => {
      update({ elements: compact(layout.elements.filter((x) => x.id !== el.id)) });
      if (active === el.id) setActive(null);
    },
  });

  return (
    <div className="flex h-full min-h-0">
      <div className="easel-scroll min-w-0 flex-1 overflow-y-auto">
        <div className="flex items-center gap-2 px-6 pt-5">
          {editing ? (
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                persist(layout, e.target.value);
              }}
              className="h-9 max-w-[360px] text-[20px] font-semibold"
              aria-label="Page name"
            />
          ) : (
            <h1 className="min-w-0 truncate text-[22px] font-semibold">
              {name || "Untitled page"}
            </h1>
          )}
          {canManage ? (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {editing ? (
                <Menu modal={false}>
                  <MenuTrigger asChild>
                    <Button
                      size="sm"
                      variant="softPrimary"
                      className="data-[state=open]:bg-[rgba(35,131,226,0.18)]"
                    >
                      <Plus size={14} aria-hidden /> Add element
                    </Button>
                  </MenuTrigger>
                  <MenuContent className="w-[220px]">
                    {(Object.keys(ELEMENT_META) as ElementType[]).map((t) => (
                      <MenuItem
                        key={t}
                        icon={<Icon name={ELEMENT_META[t].icon} size={15} />}
                        onSelect={() => add(t)}
                      >
                        {ELEMENT_META[t].label}
                      </MenuItem>
                    ))}
                    <MenuSeparator />
                    <MenuItem icon={<Icon name="LineChart" size={15} />} onSelect={addTimeSeries}>
                      Time series
                    </MenuItem>
                  </MenuContent>
                </Menu>
              ) : null}
              <Button
                size="sm"
                variant={editing ? "primary" : "subtle"}
                onClick={() => {
                  setEditing((e) => !e);
                  setActive(null);
                }}
              >
                {editing ? (
                  "Done"
                ) : (
                  <>
                    <Pencil size={14} aria-hidden /> Edit page
                  </>
                )}
              </Button>
              <Menu modal={false}>
                <Tooltip label="Page options">
                  <MenuTrigger asChild>
                    <Button
                      size="icon"
                      variant="subtle"
                      aria-label="Page options"
                      className="data-[state=open]:bg-[var(--bg-hover)]"
                    >
                      <MoreHorizontal size={16} aria-hidden />
                    </Button>
                  </MenuTrigger>
                </Tooltip>
                <MenuContent align="end">
                  <MenuItem icon={<Copy size={15} />} onSelect={() => void onDuplicate()}>
                    Duplicate page
                  </MenuItem>
                  <MenuItem
                    destructive
                    icon={<Trash2 size={15} />}
                    onSelect={async () => {
                      if (
                        !(await confirm({
                          title: `Delete “${name || "Untitled page"}”?`,
                          description:
                            "Its panels and layout are deleted with it. The data stays in the base.",
                          confirmLabel: "Delete page",
                        }))
                      )
                        return;
                      try {
                        await baseDelete(`/api/bases/${baseId}/interfaces/${page.id}`);
                        onDeleted();
                      } catch (e) {
                        toast((e as Error).message, { tone: "error" });
                      }
                    }}
                  >
                    Delete page
                  </MenuItem>
                </MenuContent>
              </Menu>
            </div>
          ) : null}
        </div>
        <div className="px-6 py-4">
          <div
            ref={canvas}
            className="relative"
            style={{ height }}
            onPointerDown={() => editing && setActive(null)}
          >
            {editing
              ? Array.from({ length: GRID_COLUMNS }).map((_, i) => (
                  <div
                    key={i}
                    className="pointer-events-none absolute top-0 h-full rounded-[8px] bg-[var(--bg-hover)] opacity-40"
                    style={{ left: i * (colW + GAP), width: colW }}
                  />
                ))
              : null}
            {layout.elements.map((el) => {
              const actions = panelActions(el);
              const panel = (
                <div
                  key={el.id}
                  data-interface-panel={el.id}
                  className={cn(
                    "group/panel absolute overflow-hidden rounded-[12px] bg-[var(--bg-primary)] transition-[left,top,width,height] duration-100",
                    !["heading", "divider", "text"].includes(el.type) &&
                      "shadow-[0_0_0_1px_var(--border)]",
                    editing && "cursor-grab shadow-[0_0_0_1px_var(--border-strong)]",
                    editing && active === el.id && "shadow-[0_0_0_2px_var(--accent)]",
                  )}
                  style={{
                    left: el.x * (colW + GAP),
                    top: el.y * (ROW + GAP),
                    width: el.w * colW + (el.w - 1) * GAP,
                    height: el.h * ROW + (el.h - 1) * GAP,
                  }}
                  onPointerDown={(e) => drag(e, el, "move")}
                >
                  <div className={cn("h-full", editing && "pointer-events-none")}>
                    <ElementView el={el} state={state} page={layout.elements} />
                  </div>
                  {editing ? (
                    <div
                      onPointerDown={(e) => drag(e, el, "resize")}
                      className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize"
                      aria-label="Resize"
                    >
                      <div className="absolute bottom-1 right-1 h-2 w-2 border-b-2 border-r-2 border-[var(--text-tertiary)]" />
                    </div>
                  ) : null}
                  {canManage ? (
                    <Menu modal={false}>
                      <Tooltip label="Panel options">
                        <MenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="Panel options"
                            onPointerDown={(e) => e.stopPropagation()}
                            className="easel-hover absolute right-1.5 top-1.5 z-[2] flex h-6 w-6 items-center justify-center rounded-[8px] bg-[var(--bg-primary)] text-[var(--text-tertiary)] opacity-0 shadow-[0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover/panel:opacity-100 group-focus-within/panel:opacity-100 data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
                          >
                            <MenuIcon size={14} aria-hidden />
                          </button>
                        </MenuTrigger>
                      </Tooltip>
                      <MenuContent align="end" className="w-[190px]">
                        <MenuItem icon={<Pencil size={15} />} onSelect={actions.edit}>
                          Edit panel
                        </MenuItem>
                        {TITLED.has(el.type) ? (
                          <MenuItem icon={<Type size={15} />} onSelect={actions.rename}>
                            Rename
                          </MenuItem>
                        ) : null}
                        <MenuItem icon={<Copy size={15} />} onSelect={actions.duplicate}>
                          Duplicate
                        </MenuItem>
                        <MenuItem icon={<ArrowLeftRight size={15} />} onSelect={actions.fullWidth}>
                          Make full width
                        </MenuItem>
                        <MenuItem icon={<ArrowUp size={15} />} onSelect={actions.toTop}>
                          Move to top
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem destructive icon={<Trash2 size={15} />} onSelect={actions.remove}>
                          Delete
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  ) : null}
                </div>
              );
              if (!canManage) return panel;
              return (
                <ContextMenu key={el.id}>
                  <ContextMenuTrigger asChild native={false}>
                    {panel}
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem icon={<Pencil size={15} />} onSelect={actions.edit}>
                      Edit panel
                    </ContextMenuItem>
                    {TITLED.has(el.type) ? (
                      <ContextMenuItem icon={<Type size={15} />} onSelect={actions.rename}>
                        Rename
                      </ContextMenuItem>
                    ) : null}
                    <ContextMenuItem icon={<Copy size={15} />} onSelect={actions.duplicate}>
                      Duplicate
                    </ContextMenuItem>
                    <ContextMenuItem
                      icon={<ArrowLeftRight size={15} />}
                      onSelect={actions.fullWidth}
                    >
                      Make full width
                    </ContextMenuItem>
                    <ContextMenuItem icon={<ArrowUp size={15} />} onSelect={actions.toTop}>
                      Move to top
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      destructive
                      icon={<Trash2 size={15} />}
                      onSelect={actions.remove}
                    >
                      Delete
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
            {!layout.elements.length ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <EmptyState
                  compact
                  icon={<LayoutDashboard size={16} />}
                  title="This page is empty"
                  description={
                    canManage
                      ? editing
                        ? "Use “Add element” to place numbers, charts, lists and more."
                        : "Edit the page to add numbers, charts, lists and more."
                      : undefined
                  }
                  action={
                    canManage && !editing ? (
                      <Button size="sm" variant="softPrimary" onClick={() => setEditing(true)}>
                        <Pencil size={14} aria-hidden /> Edit page
                      </Button>
                    ) : null
                  }
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {editing && activeEl ? (
        <ElementSettings
          focusTitle={renaming}
          el={activeEl}
          page={layout.elements}
          automations={automations}
          forms={forms}
          onChange={(next) =>
            update({ elements: layout.elements.map((x) => (x.id === next.id ? next : x)) })
          }
          onRemove={() => {
            update({ elements: compact(layout.elements.filter((x) => x.id !== activeEl.id)) });
            setActive(null);
          }}
          onClose={() => setActive(null)}
        />
      ) : null}
    </div>
  );
}

/** Panels that carry a title of their own (headings and text are their own title). */
const TITLED = new Set<ElementType>(["number", "chart", "list", "kanban", "detail", "filter"]);

function ElementSettings({
  el,
  page,
  automations,
  forms,
  onChange,
  onRemove,
  onClose,
  focusTitle,
}: {
  el: InterfaceElement;
  page: InterfaceElement[];
  automations: AutomationDTO[];
  forms: FormDTO[];
  onChange: (e: InterfaceElement) => void;
  onRemove: () => void;
  onClose: () => void;
  /** Bumped each time "Rename" is chosen; 0 means the title box should not grab focus. */
  focusTitle: number;
}) {
  const { bundle, fieldsOf, viewsOf } = useBase();
  const titleRef = useRef<HTMLInputElement>(null);
  // "Rename" puts the caret in the title box with its text selected. The menu that asked for
  // it hands focus back to its button as it closes, so this waits for that to finish.
  useEffect(() => {
    if (!focusTitle) return;
    const timer = setTimeout(() => {
      titleRef.current?.focus();
      titleRef.current?.select();
    }, 120);
    return () => clearTimeout(timer);
  }, [focusTitle, el.id]);
  const c = el.config;
  const set = (patch: Partial<InterfaceElement["config"]>) =>
    onChange({ ...el, config: { ...c, ...patch } });
  const fields = c.tableId ? fieldsOf(c.tableId) : [];
  const box = "h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]";
  const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
  const needsTable = ["number", "chart", "list", "kanban", "filter"].includes(el.type);
  const groupField = fields.find((f) => f.id === c.groupFieldId);
  const groupIsDate = !!groupField && operatorKind(groupField) === "date";
  return (
    <aside className="easel-peek easel-scroll flex w-[300px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] p-4">
      <div className="flex items-center">
        <span className="text-[14px] font-medium">{ELEMENT_META[el.type].label}</span>
        <Tooltip label="Close settings">
          <Button
            size="iconSm"
            variant="subtle"
            className="ml-auto"
            aria-label="Close settings"
            onClick={onClose}
          >
            <X size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
      {TITLED.has(el.type) ? (
        <label>
          <span className={label}>Title</span>
          <Input
            ref={titleRef}
            value={c.title ?? ""}
            placeholder="Automatic"
            onChange={(e) => set({ title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </label>
      ) : null}
      {el.type === "heading" || el.type === "text" ? (
        <label>
          <span className={label}>Text</span>
          {el.type === "text" ? (
            <Textarea
              rows={5}
              value={c.text ?? ""}
              onChange={(e) => set({ text: e.target.value })}
            />
          ) : (
            <Input value={c.text ?? ""} onChange={(e) => set({ text: e.target.value })} />
          )}
        </label>
      ) : null}
      {needsTable ? (
        <>
          <label>
            <span className={label}>Table</span>
            <Select
              value={c.tableId ?? ""}
              placeholder="Pick a table"
              onValueChange={(v) =>
                set({
                  tableId: v,
                  viewId: null,
                  groupFieldId: null,
                  valueFieldId: null,
                  stackFieldId: null,
                  filterFieldId: null,
                  fieldIds: [],
                })
              }
              options={bundle.tables.map((t) => ({ value: t.id, label: t.name }))}
              className={box}
            />
          </label>
          {c.tableId && el.type !== "filter" ? (
            <label>
              <span className={label}>Records from view</span>
              <Select
                value={c.viewId ?? "all"}
                onValueChange={(v) => set({ viewId: v === "all" ? null : v })}
                options={[
                  { value: "all", label: "All records" },
                  ...viewsOf(c.tableId).map((v) => ({ value: v.id, label: v.name })),
                ]}
                className={box}
              />
            </label>
          ) : null}
        </>
      ) : null}
      {(el.type === "number" || el.type === "chart") && c.tableId ? (
        <>
          <label>
            <span className={label}>Measure</span>
            <Select
              value={c.fn ?? "count"}
              onValueChange={(v) => set({ fn: v as never })}
              options={[
                { value: "count", label: "Count of records" },
                { value: "sum", label: "Sum" },
                { value: "avg", label: "Average" },
                { value: "min", label: "Minimum" },
                { value: "max", label: "Maximum" },
              ]}
              className={box}
            />
          </label>
          {c.fn && c.fn !== "count" ? (
            <label>
              <span className={label}>Of field</span>
              <Select
                value={c.valueFieldId ?? ""}
                placeholder="Pick a number field"
                onValueChange={(v) => set({ valueFieldId: v })}
                options={fields
                  .filter((f) =>
                    [
                      "number",
                      "currency",
                      "percent",
                      "rating",
                      "count",
                      "rollup",
                      "autonumber",
                    ].includes(f.type),
                  )
                  .map((f) => ({ value: f.id, label: f.name }))}
                className={box}
              />
            </label>
          ) : null}
        </>
      ) : null}
      {el.type === "number" ? (
        <label>
          <span className={label}>Show as</span>
          <Select
            value={c.format ?? "plain"}
            onValueChange={(v) => set({ format: v as never })}
            options={[
              { value: "plain", label: "Number" },
              { value: "currency", label: "Currency" },
              { value: "percent", label: "Percent" },
            ]}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "chart" && c.tableId ? (
        <>
          <label>
            <span className={label}>Group by</span>
            <Select
              value={c.groupFieldId ?? ""}
              placeholder="Pick a field"
              onValueChange={(v) => {
                const picked = fields.find((f) => f.id === v);
                // A date reads best as a trend: by month, as a line, unless already chosen.
                const dated = !!picked && operatorKind(picked) === "date";
                set({
                  groupFieldId: v,
                  bucket: dated ? (c.bucket ?? "month") : null,
                  cumulative: dated ? c.cumulative : false,
                  chart: dated && (!c.chart || c.chart === "bar") && !c.bucket ? "line" : c.chart,
                });
              }}
              options={fields
                .filter((f) => !["button", "long_text", "attachment"].includes(f.type))
                .map((f) => ({ value: f.id, label: f.name }))}
              className={box}
            />
          </label>
          {groupIsDate ? (
            <>
              <label>
                <span className={label}>One point per</span>
                <Select
                  value={c.bucket ?? "date"}
                  onValueChange={(v) =>
                    set({
                      bucket: v === "date" ? null : (v as DateBucket),
                      cumulative: v === "date" ? false : c.cumulative,
                    })
                  }
                  options={[
                    { value: "date", label: "Each date" },
                    ...DATE_BUCKETS.map((b) => ({ value: b.value, label: b.label })),
                  ]}
                  className={box}
                />
              </label>
              {c.bucket && (!c.fn || c.fn === "count" || c.fn === "sum") ? (
                <label className="flex items-center gap-2 text-[13px]">
                  <Checkbox
                    checked={!!c.cumulative}
                    onCheckedChange={(v) => set({ cumulative: !!v })}
                  />
                  Cumulative (running total over time)
                </label>
              ) : null}
            </>
          ) : null}
          <label>
            <span className={label}>Chart</span>
            <Select
              value={c.chart ?? "bar"}
              onValueChange={(v) => set({ chart: v as never })}
              options={[
                { value: "bar", label: "Bar" },
                { value: "line", label: "Line" },
                { value: "area", label: "Area" },
                { value: "pie", label: "Pie" },
                { value: "donut", label: "Donut" },
              ]}
              className={box}
            />
          </label>
        </>
      ) : null}
      {(el.type === "list" || el.type === "detail") && (c.tableId || el.type === "detail") ? (
        <div>
          <span className={label}>Fields shown</span>
          <div className="flex flex-wrap gap-1">
            {(el.type === "detail"
              ? fieldsOf(page.find((p) => p.id === c.sourceElementId)?.config.tableId ?? "")
              : fields
            ).map((f) => {
              const on = c.fieldIds?.includes(f.id);
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={!!on}
                  onClick={() =>
                    set({
                      fieldIds: on
                        ? c.fieldIds!.filter((x) => x !== f.id)
                        : [...(c.fieldIds ?? []), f.id],
                    })
                  }
                  className={cn(
                    "easel-hover block h-5 max-w-full truncate rounded-[4px] px-2 text-[12px] leading-5",
                    on
                      ? "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)]"
                      : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]",
                  )}
                >
                  {f.name}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
            None picked shows a sensible default.
          </p>
        </div>
      ) : null}
      {el.type === "kanban" && c.tableId ? (
        <label>
          <span className={label}>Stack by</span>
          <Select
            value={c.stackFieldId ?? ""}
            placeholder="Pick a single select"
            onValueChange={(v) => set({ stackFieldId: v })}
            options={fields
              .filter((f) => f.type === "single_select")
              .map((f) => ({ value: f.id, label: f.name }))}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "detail" ? (
        <label>
          <span className={label}>Show the record selected in</span>
          <Select
            value={c.sourceElementId ?? ""}
            placeholder="Pick a list or kanban"
            onValueChange={(v) => set({ sourceElementId: v, fieldIds: [] })}
            options={page
              .filter((p) => p.type === "list" || p.type === "kanban")
              .map((p) => ({
                value: p.id,
                label:
                  p.config.title ||
                  `${ELEMENT_META[p.type].label} · ${bundle.tables.find((t) => t.id === p.config.tableId)?.name ?? ""}`,
              }))}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "filter" && c.tableId ? (
        <label>
          <span className={label}>Filter by</span>
          <Select
            value={c.filterFieldId ?? ""}
            placeholder="Pick a field"
            onValueChange={(v) => set({ filterFieldId: v })}
            options={fields
              .filter((f) =>
                [
                  "text",
                  "long_text",
                  "email",
                  "url",
                  "phone",
                  "single_select",
                  "multi_select",
                  "checkbox",
                  "date",
                  "number",
                  "currency",
                ].includes(f.type),
              )
              .map((f) => ({ value: f.id, label: f.name }))}
            className={box}
          />
          <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
            Applies to every element on this page that shows the same table.
          </span>
        </label>
      ) : null}
      {el.type === "button" ? (
        <>
          <label>
            <span className={label}>When pressed</span>
            <Select
              value={c.action ?? "automation"}
              onValueChange={(v) => set({ action: v as never })}
              options={[
                { value: "automation", label: "Run an automation" },
                { value: "form", label: "Open a form" },
              ]}
              className={box}
            />
          </label>
          {c.action === "form" ? (
            <Select
              value={c.formId ?? ""}
              placeholder="Pick a form"
              onValueChange={(v) => set({ formId: v })}
              options={forms.map((f) => ({ value: f.id, label: f.name }))}
              className={box}
            />
          ) : (
            <>
              <Select
                value={c.automationId ?? ""}
                placeholder="Pick an automation"
                onValueChange={(v) => set({ automationId: v })}
                options={automations
                  .filter((a) => a.trigger.type === "schedule" || a.trigger.type === "webhook")
                  .map((a) => ({ value: a.id, label: a.name }))}
                className={box}
              />
              <p className="text-[12px] text-[var(--text-tertiary)]">
                Scheduled and webhook automations can be run from a button.
              </p>
            </>
          )}
          <label>
            <span className={label}>Label</span>
            <Input
              value={c.label ?? ""}
              placeholder="Automatic"
              onChange={(e) => set({ label: e.target.value })}
            />
          </label>
          <div>
            <span className={label}>Colour</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Button colour">
              {notionColors
                .filter((x) => x !== "default")
                .map((col) => (
                  <button
                    key={col}
                    type="button"
                    aria-label={col[0]!.toUpperCase() + col.slice(1)}
                    aria-pressed={(c.color ?? "blue") === col}
                    onClick={() => set({ color: col })}
                    className={cn(
                      "easel-hover h-5 w-5 rounded-full hover:opacity-85",
                      (c.color ?? "blue") === col &&
                        "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[color:var(--bg-primary)]",
                    )}
                    style={{ background: `var(--color-text-${col})` }}
                  />
                ))}
            </div>
          </div>
        </>
      ) : null}
      <Button variant="danger" size="sm" className="mt-auto self-start" onClick={onRemove}>
        <Trash2 size={14} aria-hidden /> Remove element
      </Button>
    </aside>
  );
}
