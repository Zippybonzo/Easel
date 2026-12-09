"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiPost } from "@/lib/fetcher";
import { useConfirm } from "@/ui/confirm";
import { IconPicker } from "@/ui/emoji-picker";
import { Icon } from "@/ui/icon";
import {
  ArrowDownUp,
  ArrowUpRight,
  CalendarPlus,
  Check,
  Copy,
  CopyPlus,
  Database,
  Eye,
  EyeOff,
  Filter,
  GripVertical,
  Layers,
  Link2,
  ListTree,
  Loader2,
  Lock,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Workflow,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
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
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { boardGroupableTypes, groupableTypes } from "../groups";
import { sourceTitle } from "../sources";
import type { DatabaseStore } from "../store";
import type { DataSourceDTO, PropertyDTO, ViewDTO, ViewOptions } from "../types";
import {
  MAX_WIDGETS,
  compactDashboard,
  dashboardOf,
  trustDashboard,
  widgetCount,
} from "../views/dashboard/config";
import { LinkSource, NewSource } from "./add-view";
import { ColorRulePanel, ColorRulesPanel } from "./color-rules-panel";
import { useDatabase } from "./context";
import { openDataOps } from "./data-ops/api";
import { LayoutGrid } from "./layout-grid";
import { layoutIcons, layoutLabels, propertyIconOf, propertyIcons } from "./layout-meta";
import {
  ChoiceRow,
  Divider,
  PanelHeader,
  SectionLabel,
  SettingRow,
  ToggleRow,
  rowClass,
} from "./settings-rows";
import { changeViewSource, removeDataSource, renameDataSource } from "./source-actions";
import { SubItemsAdvancedPanel, SubItemsPanel } from "./sub-items-panel";
import { ViewIcon, viewIconString, viewIconValue } from "./view-icon";
import { viewUrl } from "./view-menu";

export type SettingsPanel = Panel;

type Panel =
  | "main"
  | "layout"
  | "properties"
  | "group"
  | "subGroup"
  | "colors"
  | "color-rule"
  | "sub-items"
  | "sub-items-advanced"
  | "sources"
  | "new-source"
  | "link-source";

const GROUPABLE_LAYOUTS = new Set(["table", "board", "list", "gallery"]);
const NO_PROPERTIES = new Set(["chart", "form", "dashboard"]);
const NO_ROW_QUERY = new Set(["form", "dashboard"]);
const LOAD_LIMITS = [10, 25, 50, 100, 10000];

const openAsChoices: { value: "side" | "center" | "full"; label: string }[] = [
  { value: "side", label: "Side peek" },
  { value: "center", label: "Center peek" },
  { value: "full", label: "Full page" },
];

const sizeChoices: { value: "small" | "medium" | "large"; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

export function ViewSettingsButton({
  store,
  className,
  inline,
  linked,
  onOpenFilter,
  onOpenSort,
  onSubscribe,
  open: controlledOpen,
  startPanel,
  onOpenChange,
}: {
  store: DatabaseStore;
  className: string;
  inline?: boolean;
  linked?: boolean;
  onOpenFilter: () => void;
  onOpenSort: () => void;
  onSubscribe: () => void;
  open?: boolean;
  /** The panel to open on, for a caller that knows what the person wants to change. */
  startPanel?: Panel;
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const [panel, setPanel] = useState<Panel>("main");
  const [ruleId, setRuleId] = useState<string | null>(null);
  const handoff = useRef<(() => void) | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lastPanel = useRef<Panel>("main");

  useEffect(() => {
    if (open && startPanel) setPanel(startPanel);
  }, [open, startPanel]);

  // The row that opened a panel goes away with it, so focus would fall to the page. Put it on
  // the new panel's first control instead (its Back button), and back on that row on return.
  useEffect(() => {
    const from = lastPanel.current;
    lastPanel.current = panel;
    if (!open || from === panel) return;
    const frame = requestAnimationFrame(() => {
      const root = contentRef.current;
      if (!root) return;
      const active = document.activeElement;
      if (active && active !== root && root.contains(active)) return;
      const target =
        (panel === "main" ? root.querySelector<HTMLElement>(`[data-panel="${from}"]`) : null) ??
        root.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled])");
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [panel, open]);

  const close = () => {
    setOpen(false);
    setPanel("main");
  };
  const handOver = (next: () => void) => {
    handoff.current = next;
    close();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setPanel("main");
      }}
    >
      <Tooltip label="View settings" disabled={open}>
        <PopoverTrigger asChild>
          <button type="button" className={className} aria-label="View settings">
            <SlidersHorizontal size={16} />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        className={cn(
          "overscroll-contain p-1",
          // A rule edits its conditions in place, which need room for the value.
          panel === "color-rule" ? "w-[420px]" : "w-[316px]",
        )}
        // Focus the panel itself rather than the name field, so nothing gets typed into the
        // name by accident and Tab goes straight to the first control.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => {
          const next = handoff.current;
          if (!next) return;
          handoff.current = null;
          e.preventDefault();
          requestAnimationFrame(next);
        }}
      >
        <div ref={contentRef} tabIndex={-1} className="outline-none">
          {panel === "main" ? (
            <MainPanel
              store={store}
              linked={linked}
              onPanel={setPanel}
              onClose={close}
              onOpenFilter={() => handOver(onOpenFilter)}
              onOpenSort={() => handOver(onOpenSort)}
              onSubscribe={() => handOver(onSubscribe)}
            />
          ) : panel === "layout" ? (
            <LayoutPanel
              store={store}
              inline={inline}
              onBack={() => setPanel("main")}
              onClose={close}
            />
          ) : panel === "properties" ? (
            <PropertiesPanel store={store} onBack={() => setPanel("main")} onClose={close} />
          ) : panel === "group" || panel === "subGroup" ? (
            <GroupPanel
              store={store}
              field={panel}
              onBack={() => setPanel("main")}
              onClose={close}
            />
          ) : panel === "colors" ? (
            <ColorRulesPanel
              store={store}
              onBack={() => setPanel("main")}
              onClose={close}
              onOpenRule={(id) => {
                setRuleId(id);
                setPanel("color-rule");
              }}
            />
          ) : panel === "color-rule" && ruleId ? (
            <ColorRulePanel
              store={store}
              ruleId={ruleId}
              onBack={() => setPanel("colors")}
              onClose={close}
            />
          ) : panel === "sub-items" ? (
            <SubItemsPanel
              store={store}
              onBack={() => setPanel("main")}
              onClose={close}
              onAdvanced={() => setPanel("sub-items-advanced")}
            />
          ) : panel === "sub-items-advanced" ? (
            <SubItemsAdvancedPanel
              store={store}
              onBack={() => setPanel("sub-items")}
              onClose={close}
            />
          ) : panel === "sources" ? (
            <SourcesPanel
              store={store}
              linked={linked}
              onBack={() => setPanel("main")}
              onClose={close}
              onPanel={setPanel}
            />
          ) : panel === "new-source" ? (
            <NewSource
              store={store}
              onBack={() => setPanel("sources")}
              onDone={(viewId) => {
                close();
                store.setViewId(viewId);
              }}
            />
          ) : (
            <LinkSource
              store={store}
              onBack={() => setPanel("sources")}
              onDone={(viewId) => {
                close();
                store.setViewId(viewId);
              }}
            />
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Counts conditions on properties that still exist, the ones the filter editor shows. */
function countFilters(filter: any, live: ReadonlySet<string>): number {
  if (!filter?.conditions) return 0;
  return filter.conditions.reduce(
    (n: number, c: any) =>
      n + ("conditions" in c ? countFilters(c, live) : live.has(c.property) ? 1 : 0),
    0,
  );
}

function MainPanel({
  store,
  linked,
  onPanel,
  onClose,
  onOpenFilter,
  onOpenSort,
  onSubscribe,
}: {
  store: DatabaseStore;
  linked?: boolean;
  onPanel: (panel: Panel) => void;
  onClose: () => void;
  onOpenFilter: () => void;
  onOpenSort: () => void;
  onSubscribe: () => void;
}) {
  const { database, container, view, updateView, setViewId, refresh, source, sources } = store;
  const { readOnly, ownerPageId } = useDatabase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(view?.name ?? "");
  if (!database || !container || !view) return null;

  const visible = view.visibleProperties ?? database.properties.map((p) => p.id);
  const shownCount = database.properties.filter(
    (p) => visible.includes(p.id) || p.type === "title",
  ).length;
  const filterCount = countFilters(
    view.filter,
    new Set(database.properties.map((p) => p.id)),
  );
  const groupName = (field: "group" | "subGroup") => {
    const id = view[field]?.propertyId;
    return id ? (database.properties.find((p) => p.id === id)?.name ?? "None") : "None";
  };
  const ownViews = container.views.length;
  const commitName = () => {
    const next = name.trim();
    if (next && next !== view.name) updateView({ name: next });
    else setName(view.name);
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1.5 px-1.5 pb-1 pt-1.5">
        <Popover modal={false}>
          <PopoverTrigger asChild disabled={readOnly}>
            <button
              type="button"
              aria-label="Change view icon"
              className="easel-hover flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] disabled:pointer-events-none"
            >
              <ViewIcon view={view} size={16} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto p-0">
            <IconPicker
              value={viewIconValue(view.icon)}
              allowedTabs={["Icons", "Emoji"]}
              onChange={(icon) => updateView({ icon: viewIconString(icon) })}
              onRemove={view.icon ? () => updateView({ icon: null }) : undefined}
            />
          </PopoverContent>
        </Popover>
        <Input
          aria-label="View name"
          placeholder="View name"
          value={name}
          disabled={readOnly}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          className="h-[30px]"
        />
      </div>
      <SettingRow
        icon={<Icon name={layoutIcons[view.layout]} size={15} />}
        label="Layout"
        value={layoutLabels[view.layout]}
        panel="layout"
        onClick={() => onPanel("layout")}
      />
      {NO_PROPERTIES.has(view.layout) ? null : (
        <SettingRow
          icon={<Settings2 size={15} />}
          label="Property visibility"
          value={`${shownCount} shown`}
          panel="properties"
          onClick={() => onPanel("properties")}
        />
      )}
      {NO_ROW_QUERY.has(view.layout) ? null : (
        <>
          <SettingRow
            icon={<Filter size={15} />}
            label="Filter"
            value={
              filterCount ? `${filterCount} ${filterCount === 1 ? "filter" : "filters"}` : "None"
            }
            onClick={onOpenFilter}
          />
          <SettingRow
            icon={<ArrowDownUp size={15} />}
            label="Sort"
            value={
              view.sorts.length
                ? `${view.sorts.length} ${view.sorts.length === 1 ? "sort" : "sorts"}`
                : "None"
            }
            onClick={onOpenSort}
          />
        </>
      )}
      {GROUPABLE_LAYOUTS.has(view.layout) ? (
        <SettingRow
          icon={<Layers size={15} />}
          label="Group"
          value={groupName("group")}
          panel="group"
          onClick={() => onPanel("group")}
        />
      ) : null}
      {view.layout === "board" || view.layout === "table" ? (
        <SettingRow
          icon={<Layers size={15} />}
          label="Sub-group"
          value={groupName("subGroup")}
          panel="subGroup"
          onClick={() => onPanel("subGroup")}
        />
      ) : null}
      {view.layout === "table" ? (
        <SettingRow
          icon={<ListTree size={15} />}
          label="Sub-items"
          value={view.options.subItems ? "On" : "Off"}
          panel="sub-items"
          onClick={() => onPanel("sub-items")}
        />
      ) : null}
      {view.layout === "table" ? (
        <SettingRow
          icon={<Palette size={15} />}
          label="Conditional color"
          value={view.options.colorRules?.length ? `${view.options.colorRules.length}` : "None"}
          panel="colors"
          onClick={() => onPanel("colors")}
        />
      ) : null}
      <Divider />
      {(!linked || sources.length > 1) && view.layout !== "dashboard" ? (
        <SettingRow
          icon={<Database size={15} />}
          label="Data source"
          value={source ? sourceTitle(source) : container.title}
          panel="sources"
          onClick={() => onPanel("sources")}
        />
      ) : null}
      {readOnly && !view.locked ? null : (
        <ToggleRow
          icon={<Lock size={15} />}
          label="Lock view"
          checked={view.locked}
          disabled={!!store.container?.locked}
          onChange={(v) => updateView({ locked: v })}
        />
      )}
      <SettingRow
        icon={<Link2 size={15} />}
        label="Copy link to view"
        chevron={false}
        onClick={() => {
          navigator.clipboard.writeText(viewUrl(view, container.pageId, ownerPageId)).then(
            () => toast("Link to view copied"),
            () => toast("Could not copy the link", { tone: "error" }),
          );
          onClose();
        }}
      />
      {view.layout === "calendar" ? (
        <SettingRow
          icon={<CalendarPlus size={15} />}
          label="Subscribe in a calendar app"
          chevron={false}
          onClick={onSubscribe}
        />
      ) : null}
      {readOnly || NO_ROW_QUERY.has(view.layout) ? null : (
        <SettingRow
          icon={<Workflow size={15} />}
          label="Data operations"
          chevron={false}
          onClick={() => {
            onClose();
            setTimeout(() => openDataOps({ databaseId: database.pageId }));
          }}
        />
      )}
      {readOnly ? null : (
        <>
          <Divider />
          <SettingRow
            icon={<Copy size={15} />}
            label="Duplicate view"
            chevron={false}
            onClick={async () => {
              onClose();
              try {
                const res = await apiPost<{ view: ViewDTO }>(`/api/views/${view.id}/duplicate`);
                await refresh();
                setViewId(res.view.id);
              } catch (e) {
                toast((e as Error).message || "Could not duplicate the view", { tone: "error" });
              }
            }}
          />
          <SettingRow
            icon={<Trash2 size={15} />}
            label="Delete view"
            chevron={false}
            destructive
            disabled={ownViews <= 1}
            onClick={async () => {
              onClose();
              if (
                !(await confirm({
                  title: `Delete the view “${view.name || "Untitled"}”?`,
                  description:
                    "It is removed for everyone. The pages in the database stay as they are.",
                  confirmLabel: "Delete view",
                }))
              )
                return;
              try {
                await apiDelete(`/api/views/${view.id}`);
                setViewId(undefined);
                await refresh();
              } catch (e) {
                toast((e as Error).message || "Could not delete the view", { tone: "error" });
              }
            }}
          />
        </>
      )}
    </div>
  );
}

function LayoutPanel({
  store,
  inline,
  onBack,
  onClose,
}: {
  store: DatabaseStore;
  inline?: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const { view, updateView } = store;
  const { readOnly } = useDatabase();
  if (!view) return null;
  return (
    <div className="flex flex-col">
      <PanelHeader title="Layout" onBack={onBack} onClose={onClose} />
      <div className="px-0.5 pb-1">
        <LayoutGrid
          value={view.layout}
          disabled={() => readOnly}
          onSelect={(layout) => layout !== view.layout && updateView({ layout })}
        />
      </div>
      <Divider />
      <LayoutOptions store={store} view={view} inline={inline} />
    </div>
  );
}

function LayoutOptions({
  store,
  view,
  inline,
}: {
  store: DatabaseStore;
  view: ViewDTO;
  inline?: boolean;
}) {
  const { database, updateView } = store;
  const { readOnly } = useDatabase();
  const confirm = useConfirm();
  if (!database) return null;
  const options = view.options;
  const set = (patch: ViewOptions) => updateView({ options: patch });
  const props = database.properties;
  const dateTypes =
    view.layout === "calendar" ? ["date", "created_time", "last_edited_time"] : ["date"];
  const dateChoices = props
    .filter((p) => dateTypes.includes(p.type))
    .map((p) => ({
      value: p.id,
      label: p.name,
      icon: <Icon name={propertyIconOf(p)} size={14} />,
    }));
  const previewChoices = [
    { value: "none", label: "None" },
    { value: "cover", label: "Page cover" },
    ...props.filter((p) => p.type === "files").map((p) => ({ value: p.id, label: p.name })),
  ];
  const rows: ReactNode[] = [];
  const title = inline ? (
    <ToggleRow
      key="title"
      label="Show database title"
      checked={options.showTitle !== false}
      disabled={readOnly}
      onChange={(v) => set({ showTitle: v })}
    />
  ) : null;
  const pageIcons = (
    <ToggleRow
      key="icons"
      label="Show page icon"
      checked={options.pageIcons !== false}
      disabled={readOnly}
      onChange={(v) => set({ pageIcons: v })}
    />
  );
  const openAs = (
    <ChoiceRow
      key="open"
      label="Open pages in"
      value={options.openAs ?? "side"}
      options={openAsChoices}
      disabled={readOnly}
      onChange={(v) => set({ openAs: v })}
    />
  );
  const loadLimit = (
    <ChoiceRow
      key="limit"
      label="Load limit"
      value={String(options.loadLimit ?? 50)}
      options={LOAD_LIMITS.map((n) => ({
        value: String(n),
        label: n >= 10000 ? "All" : `${n} pages`,
      }))}
      disabled={readOnly}
      onChange={(v) => set({ loadLimit: Number(v) })}
    />
  );
  const card = [
    <ChoiceRow
      key="preview"
      label="Card preview"
      value={options.cardPreview ?? (view.layout === "gallery" ? "cover" : "none")}
      options={previewChoices}
      disabled={readOnly}
      onChange={(v) => set({ cardPreview: v })}
    />,
    <ChoiceRow
      key="size"
      label="Card size"
      value={options.cardSize ?? "medium"}
      options={sizeChoices}
      disabled={readOnly}
      onChange={(v) => set({ cardSize: v })}
    />,
    <ToggleRow
      key="fit"
      label="Fit image"
      checked={!!options.fitImage}
      disabled={readOnly}
      onChange={(v) => set({ fitImage: v })}
    />,
  ];

  switch (view.layout) {
    case "table":
      rows.push(
        title,
        <ToggleRow
          key="lines"
          label="Show vertical lines"
          checked={options.showVerticalLines !== false}
          disabled={readOnly}
          onChange={(v) => set({ showVerticalLines: v })}
        />,
        pageIcons,
        <ToggleRow
          key="wrap"
          label="Wrap all content"
          checked={!!options.wrap}
          disabled={readOnly}
          onChange={(v) => set({ wrap: v, wrapColumns: {} } as ViewOptions)}
        />,
        openAs,
        loadLimit,
      );
      break;
    case "board": {
      const groupChoices = props
        .filter((p) => boardGroupableTypes.includes(p.type))
        .map((p) => ({
          value: p.id,
          label: p.name,
          icon: <Icon name={propertyIconOf(p)} size={14} />,
        }));
      rows.push(
        title,
        <ChoiceRow
          key="group"
          label="Group by"
          value={view.group?.propertyId}
          options={groupChoices}
          disabled={readOnly}
          onChange={(id) => updateView({ group: { propertyId: id } })}
        />,
        ...card,
        <ToggleRow
          key="color"
          label="Color columns"
          checked={!!options.colorColumns}
          disabled={readOnly}
          onChange={(v) => set({ colorColumns: v })}
        />,
        <ToggleRow
          key="empty"
          label="Hide empty groups"
          checked={!!options.hideEmptyGroups}
          disabled={readOnly}
          onChange={(v) => set({ hideEmptyGroups: v })}
        />,
        pageIcons,
        openAs,
        loadLimit,
      );
      break;
    }
    case "gallery":
      rows.push(title, ...card, pageIcons, openAs, loadLimit);
      break;
    case "list":
      rows.push(title, pageIcons, openAs, loadLimit);
      break;
    case "calendar":
      rows.push(
        title,
        <ChoiceRow
          key="date"
          label="Show calendar by"
          value={options.dateProperty}
          options={dateChoices}
          disabled={readOnly}
          onChange={(id) => set({ dateProperty: id })}
        />,
        <ToggleRow
          key="weekends"
          label="Show weekends"
          checked={options.showWeekends !== false}
          disabled={readOnly}
          onChange={(v) => set({ showWeekends: v })}
        />,
        openAs,
      );
      break;
    case "timeline":
      rows.push(
        title,
        <ChoiceRow
          key="date"
          label="Show timeline by"
          value={options.dateProperty}
          options={dateChoices}
          disabled={readOnly}
          onChange={(id) => set({ dateProperty: id })}
        />,
        <ToggleRow
          key="table"
          label="Show table"
          checked={!!options.showTable}
          disabled={readOnly}
          onChange={(v) => set({ showTable: v })}
        />,
        openAs,
      );
      break;
    case "map":
      rows.push(
        title,
        <ChoiceRow
          key="place"
          label="Map by"
          value={options.placeProperty}
          options={props
            .filter((p) => p.type === "place")
            .map((p) => ({ value: p.id, label: p.name }))}
          disabled={readOnly}
          onChange={(id) => set({ placeProperty: id, mapView: undefined })}
        />,
        openAs,
      );
      break;
    case "feed":
      rows.push(title, openAs, loadLimit);
      break;
    case "dashboard": {
      const dashboard = dashboardOf(options);
      const count = widgetCount(dashboard);
      const setDashboard = (next: typeof dashboard) =>
        set({ dashboard: trustDashboard(compactDashboard(next)) });
      rows.push(
        title,
        <ChoiceRow
          key="refresh"
          label="Refresh data"
          value={dashboard.refresh ?? "open"}
          options={[
            { value: "open", label: "When opened" },
            { value: "minute", label: "Every minute" },
            { value: "five_minutes", label: "Every 5 minutes" },
          ]}
          disabled={readOnly}
          onChange={(refresh) => setDashboard({ ...dashboard, refresh })}
        />,
        <SettingRow key="count" label="Widgets" value={`${count} of ${MAX_WIDGETS}`} />,
        readOnly || !count ? null : (
          <SettingRow
            key="clear"
            icon={<Trash2 size={15} />}
            label="Remove all widgets"
            chevron={false}
            destructive
            onClick={async () => {
              if (
                await confirm({
                  title:
                    count === 1
                      ? "Remove the widget from this dashboard?"
                      : `Remove all ${count} widgets from this dashboard?`,
                  description: "The data they summarise is not affected.",
                  confirmLabel: count === 1 ? "Remove widget" : "Remove widgets",
                })
              )
                setDashboard({ ...dashboard, rows: [] });
            }}
          />
        ),
      );
      break;
    }
    default:
      rows.push(title);
  }
  const shown = rows.filter(Boolean);
  if (!shown.length)
    return (
      <p className="px-2 py-2 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
        {view.layout === "chart"
          ? "Chart settings live on the chart itself."
          : "Edit the form’s questions and settings in the form builder."}
      </p>
    );
  return <div className="flex flex-col pb-0.5">{shown}</div>;
}

/** A shown property row in the visibility panel, with a grip that reorders it. */
function SortableShownRow({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled: boolean;
  children: (handle: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  });
  const handle = disabled ? (
    <span className="w-4 shrink-0" aria-hidden />
  ) : (
    <button
      type="button"
      className="easel-hover flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-[4px] text-[var(--text-quaternary)] hover:text-[var(--text-secondary)] active:cursor-grabbing"
      aria-label="Reorder property"
      {...attributes}
      {...listeners}
    >
      <GripVertical size={14} />
    </button>
  );
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("relative", isDragging && "z-10 opacity-60")}
    >
      {children(handle)}
    </div>
  );
}

function PropertiesPanel({
  store,
  onBack,
  onClose,
}: {
  store: DatabaseStore;
  onBack: () => void;
  onClose: () => void;
}) {
  const { database, view, updateView, refresh } = store;
  const { readOnly } = useDatabase();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  if (!database || !view) return null;
  const visible = view.visibleProperties ?? database.properties.map((p) => p.id);
  const match = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  // Shown properties follow the view's column order, as the table does; unlisted ones go last.
  const position = (id: string) => {
    const at = visible.indexOf(id);
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const ordered = [...database.properties].sort((a, b) => position(a.id) - position(b.id));
  const shown = ordered.filter(
    (p) => (visible.includes(p.id) || p.type === "title") && match(p.name),
  );
  // Reordering needs the full list, so it is off while a search narrows it.
  const reorderable = !readOnly && !query.trim();
  const onReorder = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = shown.map((p) => p.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const next = [...ids];
    next.splice(to, 0, ...next.splice(from, 1));
    // Hidden properties keep their places in the saved list, after the shown ones.
    updateView({
      visibleProperties: [...next, ...visible.filter((id) => !next.includes(id))],
    });
  };
  const hidden = database.properties.filter(
    (p) => !visible.includes(p.id) && p.type !== "title" && match(p.name),
  );
  const toggle = (id: string) =>
    updateView({
      visibleProperties: visible.includes(id) ? visible.filter((v) => v !== id) : [...visible, id],
    });

  const row = (p: (typeof database.properties)[number], on: boolean, handle?: ReactNode) => (
    <div key={p.id} className={cn(rowClass, "cursor-default pr-1")}>
      {handle}
      <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
        <Icon name={propertyIconOf(p)} size={15} />
      </span>
      <span className={cn("min-w-0 flex-1 truncate", !on && "text-[var(--text-secondary)]")}>
        {p.name}
      </span>
      {p.type === "title" ? null : (
        <button
          type="button"
          disabled={readOnly}
          aria-label={on ? `Hide ${p.name}` : `Show ${p.name}`}
          onClick={() => toggle(p.id)}
          className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] disabled:pointer-events-none disabled:opacity-40"
        >
          {on ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
      )}
    </div>
  );

  return (
    <div className="flex flex-col">
      <PanelHeader title="Property visibility" onBack={onBack} onClose={onClose} />
      <div className="relative px-1.5 pb-1">
        <Search
          size={14}
          className="pointer-events-none absolute left-3.5 top-2 text-[var(--text-tertiary)]"
        />
        <Input
          autoFocus
          aria-label="Search properties"
          placeholder="Search for a property…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-[30px] pl-7"
        />
      </div>
      <div className="flex items-center justify-between pr-1">
        <SectionLabel>Shown in {view.layout}</SectionLabel>
        {shown.length > 1 && !readOnly ? (
          <button
            type="button"
            className="easel-hover flex h-6 items-center rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
            onClick={() =>
              updateView({
                visibleProperties: database.properties
                  .filter((p) => p.type === "title")
                  .map((p) => p.id),
              })
            }
          >
            Hide all
          </button>
        ) : null}
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onReorder}>
        <SortableContext
          items={shown.map((p) => p.id)}
          strategy={verticalListSortingStrategy}
          disabled={!reorderable}
        >
          {shown.map((p) => (
            <SortableShownRow key={p.id} id={p.id} disabled={!reorderable}>
              {(handle) => row(p, true, handle)}
            </SortableShownRow>
          ))}
        </SortableContext>
      </DndContext>
      {!shown.length && !hidden.length ? (
        <p className="px-2 py-1.5 text-[13px] text-[var(--text-secondary)]">
          No properties match “{query.trim()}”.
        </p>
      ) : null}
      {hidden.length ? (
        <>
          <div className="flex items-center justify-between pr-1">
            <SectionLabel>Hidden</SectionLabel>
            {readOnly ? null : (
              <button
                type="button"
                className="easel-hover flex h-6 items-center rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                onClick={() =>
                  updateView({ visibleProperties: database.properties.map((p) => p.id) })
                }
              >
                Show all
              </button>
            )}
          </div>
          {hidden.map((p) => row(p, false))}
        </>
      ) : null}
      {readOnly ? null : (
        <>
          <Divider />
          <SettingRow
            icon={<Plus size={15} />}
            label="New property"
            chevron={false}
            onClick={async () => {
              try {
                await apiPost(`/api/databases/${database.pageId}/properties`, {
                  name: "Property",
                  type: "text",
                });
                await refresh();
              } catch (e) {
                toast((e as Error).message || "Could not add the property", { tone: "error" });
              }
            }}
          />
        </>
      )}
    </div>
  );
}

function GroupPanel({
  store,
  field,
  onBack,
  onClose,
}: {
  store: DatabaseStore;
  field: "group" | "subGroup";
  onBack: () => void;
  onClose: () => void;
}) {
  const { database, view, updateView, refresh } = store;
  const { readOnly } = useDatabase();
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  if (!database || !view) return null;
  const current = view[field];
  const allowed =
    view.layout === "board" && field === "group" ? boardGroupableTypes : groupableTypes();
  const candidates = database.properties.filter((p) => allowed.includes(p.type));
  const pick = (patch: ViewDTO["group"]) => updateView({ [field]: patch } as Partial<ViewDTO>);

  return (
    <div className="flex flex-col">
      <PanelHeader
        title={field === "group" ? "Group" : "Sub-group"}
        onBack={onBack}
        onClose={onClose}
      />
      <SectionLabel>Group by</SectionLabel>
      {view.layout === "board" && field === "group" ? null : (
        <SettingRow
          label="None"
          chevron={false}
          disabled={readOnly}
          selected={!current}
          onClick={() => pick(null)}
          trailing={!current ? <Check size={14} className="text-[var(--text-secondary)]" /> : null}
        />
      )}
      {candidates.map((p) => (
        <SettingRow
          key={p.id}
          icon={<Icon name={propertyIconOf(p)} size={15} />}
          label={p.name}
          chevron={false}
          disabled={readOnly}
          selected={current?.propertyId === p.id}
          onClick={() => pick({ propertyId: p.id })}
          trailing={
            current?.propertyId === p.id ? (
              <Check size={14} className="text-[var(--text-secondary)]" />
            ) : null
          }
        />
      ))}
      {candidates.length ? null : (
        <>
          <p className="px-2 py-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Group by a status, select or person property. There isn’t one yet.
          </p>
          {readOnly ? null : (
            <SettingRow
              icon={adding ? <Loader2 size={15} className="easel-spin" /> : <Plus size={15} />}
              label="Add a Status property and group by it"
              chevron={false}
              disabled={adding}
              onClick={async () => {
                setAdding(true);
                try {
                  const res = await apiPost<{ property: PropertyDTO }>(
                    `/api/databases/${database.pageId}/properties`,
                    { name: "Status", type: "status" },
                  );
                  await refresh();
                  pick({ propertyId: res.property.id });
                } catch (e) {
                  toast((e as Error).message || "Could not add the property", { tone: "error" });
                } finally {
                  setAdding(false);
                }
              }}
            />
          )}
        </>
      )}
      {current ? (
        <>
          <Divider />
          <ChoiceRow
            label="Group order"
            value={current.order?.length ? "manual" : (current.direction ?? "asc")}
            disabled={readOnly}
            options={[
              { value: "asc", label: "Ascending" },
              { value: "desc", label: "Descending" },
              ...(current.order?.length ? [{ value: "manual" as const, label: "Manual" }] : []),
            ]}
            onChange={(v) => {
              if (v === "manual") return;
              pick({ ...current, order: undefined, direction: v });
            }}
          />
          <ToggleRow
            label="Hide empty groups"
            checked={!!current.hideEmpty}
            disabled={readOnly}
            onChange={(v) => pick({ ...current, hideEmpty: v })}
          />
        </>
      ) : null}
    </div>
  );
}

function SourcesPanel({
  store,
  linked,
  onBack,
  onClose,
  onPanel,
}: {
  store: DatabaseStore;
  linked?: boolean;
  onBack: () => void;
  onClose: () => void;
  onPanel: (panel: Panel) => void;
}) {
  const { container, view, sources, refresh, setViewId } = store;
  const { readOnly } = useDatabase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!container || !view) return null;
  const containerId = container.pageId;
  const canSwitch = !readOnly && view.layout !== "form";

  const switchTo = async (source: DataSourceDTO) => {
    if (!canSwitch || busy || source.id === view.databaseId || !source.accessible) return;
    setBusy(true);
    try {
      await changeViewSource(view.id, source.id);
      await refresh();
    } catch (e) {
      toast((e as Error).message || "Could not change the data source", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const rename = async (source: DataSourceDTO, title: string) => {
    setRenaming(null);
    if (!title.trim() || title.trim() === source.title) return;
    try {
      await renameDataSource(containerId, source.id, title.trim());
      await refresh();
    } catch (e) {
      toast((e as Error).message || "Could not rename the data source", { tone: "error" });
    }
  };

  const remove = async (source: DataSourceDTO, deleteSource: boolean) => {
    const name = sourceTitle(source);
    const confirmed = await confirm(
      deleteSource
        ? {
            title: `Move “${name}” to the trash?`,
            description: "Its pages go with it, and its views here are removed.",
            confirmLabel: "Move to Trash",
          }
        : {
            title: `Remove “${name}” from this database?`,
            description: "Its views here are removed. The data source itself stays where it is.",
            confirmLabel: "Remove data source",
          },
    );
    if (!confirmed) return;
    try {
      await removeDataSource(containerId, source.id, deleteSource);
      if (view.databaseId === source.id) setViewId(undefined);
      await refresh();
      if (deleteSource) window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(deleteSource ? "Data source moved to the trash" : "Data source removed");
    } catch (e) {
      toast((e as Error).message || "Could not remove the data source", { tone: "error" });
    }
  };

  return (
    <div className="flex flex-col">
      <PanelHeader title="Data sources" onBack={onBack} onClose={onClose} />
      <SectionLabel>
        {view.layout === "form" ? "This form writes to" : "This view shows"}
      </SectionLabel>
      {sources.map((source) =>
        renaming === source.id ? (
          <div key={source.id} className="px-1.5 py-0.5">
            <Input
              autoFocus
              defaultValue={source.title}
              maxLength={2000}
              className="h-[30px]"
              onBlur={(e) => void rename(source, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setRenaming(null);
                }
              }}
            />
          </div>
        ) : (
          // The source and its "…" are siblings, not a button inside a button.
          <div
            key={source.id}
            className="easel-hover group/source flex h-[30px] min-w-0 items-center gap-1 rounded-[6px] pr-1 hover:bg-[var(--bg-hover)]"
          >
            <button
              type="button"
              disabled={!canSwitch || !source.accessible}
              aria-current={source.id === view.databaseId ? "true" : undefined}
              onClick={() => void switchTo(source)}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-[6px] pl-2 text-left text-[14px] text-[var(--text-primary)] focus-visible:outline-offset-[-2px] disabled:cursor-default"
            >
              <PageIcon icon={source.icon} size={16} kind="database" />
              <span className="min-w-0 flex-1 truncate">{sourceTitle(source)}</span>
              {source.origin === "linked" ? (
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">Linked</span>
              ) : null}
              {source.id === view.databaseId ? (
                <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
              ) : null}
            </button>
            {readOnly || linked ? null : (
              <SourceMenu
                source={source}
                onRename={() => setRenaming(source.id)}
                onOpen={() => {
                  onClose();
                  router.push(`/${source.id}`);
                }}
                onRemove={() => void remove(source, false)}
                onDelete={() => void remove(source, true)}
              />
            )}
          </div>
        ),
      )}
      {readOnly || linked ? null : (
        <>
          <Divider />
          <SettingRow
            icon={<CopyPlus size={15} />}
            label="New data source"
            chevron={false}
            onClick={() => onPanel("new-source")}
          />
          <SettingRow
            icon={<Link2 size={15} />}
            label="Link existing data source"
            chevron={false}
            onClick={() => onPanel("link-source")}
          />
        </>
      )}
      <p className="px-2 pb-1.5 pt-1 text-[12px] leading-[16px] text-[var(--text-secondary)]">
        Each data source keeps its own properties and pages. Views pick which one they show.
      </p>
    </div>
  );
}

function SourceMenu({
  source,
  onRename,
  onOpen,
  onRemove,
  onDelete,
}: {
  source: DataSourceDTO;
  onRename: () => void;
  onOpen: () => void;
  onRemove: () => void;
  onDelete: () => void;
}) {
  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`Options for ${sourceTitle(source)}`}
          onClick={(e) => e.stopPropagation()}
          className="easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/source:opacity-100 group-focus-within/source:opacity-100 data-[state=open]:bg-[var(--bg-active)] data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100"
        >
          <MoreHorizontal size={15} />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[230px]" onClick={(e) => e.stopPropagation()}>
        <MenuItem
          icon={<Pencil size={15} />}
          disabled={!source.accessible || (source.origin !== "self" && !source.canEdit)}
          onSelect={onRename}
        >
          Rename
        </MenuItem>
        {source.origin === "self" ? null : (
          <MenuItem
            icon={<ArrowUpRight size={15} />}
            disabled={!source.accessible}
            onSelect={onOpen}
          >
            Open as full page
          </MenuItem>
        )}
        {source.origin === "self" ? null : (
          <>
            <MenuSeparator />
            <MenuItem icon={<Unlink size={15} />} onSelect={onRemove}>
              Remove from database
            </MenuItem>
            {source.origin === "child" ? (
              <MenuItem
                icon={<Trash2 size={15} />}
                destructive
                disabled={!source.canEdit}
                onSelect={onDelete}
              >
                Delete data source
              </MenuItem>
            ) : null}
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
