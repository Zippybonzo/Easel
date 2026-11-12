"use client";

import { Icon } from "@/ui/icon";
import { ArrowDownUp, Copy, Database, Filter, Layers, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { useEffect, useRef, useState } from "react";
import { boardGroupableTypes, groupableTypes } from "../../groups";
import { sourceDatabase, sourceTitle } from "../../sources";
import type { DatabaseStore } from "../../store";
import {
  type DashboardChart,
  type DashboardWidget,
  type DatabaseDTO,
  type FilterGroup,
  type SortSpec,
  aggregationLabels,
} from "../../types";
import { FilterEditor } from "../../ui/filter-editor";
import { propertyIcons } from "../../ui/layout-meta";
import {
  ChoiceRow,
  Divider,
  PanelHeader,
  SectionLabel,
  SettingRow,
  ToggleRow,
} from "../../ui/settings-rows";
import { SortEditor } from "../../ui/sort-editor";
import { ChartSettingsPanel } from "../chart/chart-settings";
import {
  MAX_TITLE,
  type WidgetPreset,
  asSource,
  convertWidget,
  numberAggregations,
  presetOf,
  retargetWidget,
  widgetDisplayTitle,
} from "./config";
import { useDashboard } from "./context";
import { presetGroups, presetMeta } from "./presets";

export type SettingsPanel = "main" | "filter" | "sort";

const ROWS = "__rows";
const NONE = "__none";

export const panelWidth = (panel: SettingsPanel) =>
  panel === "filter" ? "w-[440px]" : panel === "sort" ? "w-[380px]" : "w-[312px]";

function countConditions(filter: FilterGroup | null | undefined): number {
  return (filter?.conditions ?? []).reduce(
    (n, c) => n + ("conditions" in c ? countConditions(c) : 1),
    0,
  );
}

/**
 * The filter and sort editors read and write a store's current view; this hands them one
 * whose view is the widget, so the same editors serve widgets without a second copy.
 */
function editorStore(
  database: DatabaseDTO,
  widget: DashboardWidget,
  onChange: (patch: { filter?: FilterGroup | null; sorts?: SortSpec[] }) => void,
): DatabaseStore {
  return {
    database,
    view: { filter: widget.filter ?? null, sorts: widget.sorts ?? [] },
    updateView: async (patch: { filter?: FilterGroup | null; sorts?: SortSpec[] }) =>
      onChange(patch),
  } as unknown as DatabaseStore;
}

export function WidgetSettings({
  widget,
  panel,
  onPanel,
  onClose,
}: {
  widget: DashboardWidget;
  panel: SettingsPanel;
  onPanel: (panel: SettingsPanel) => void;
  onClose: () => void;
}) {
  const api = useDashboard();
  const { container, sources, readOnly } = api;
  const schema = sourceDatabase(container, widget.sourceId);
  const source = sources.find((s) => s.id === widget.sourceId) ?? null;
  const properties = source?.accessible ? schema.properties : [];
  const change = (next: (w: DashboardWidget) => DashboardWidget) =>
    api.updateWidget(widget.id, next);
  const patch = (fields: Partial<DashboardWidget>) => change((w) => ({ ...w, ...fields }));

  if (panel === "filter")
    return (
      <div className="flex flex-col">
        <PanelHeader title="Filter" onBack={() => onPanel("main")} onClose={onClose} />
        <div className="-mx-1 -mb-1 border-t border-[var(--border)]">
          <FilterEditor
            store={editorStore(schema, widget, (p) =>
              p.filter !== undefined ? patch({ filter: p.filter }) : null,
            )}
          />
        </div>
      </div>
    );

  if (panel === "sort")
    return (
      <div className="flex flex-col">
        <PanelHeader title="Sort" onBack={() => onPanel("main")} onClose={onClose} />
        <div className="-mx-1 -mb-1 border-t border-[var(--border)]">
          <SortEditor
            store={editorStore(schema, widget, (p) =>
              p.sorts !== undefined ? patch({ sorts: p.sorts }) : null,
            )}
          />
        </div>
      </div>
    );

  const preset = presetOf(widget);
  const filterCount = countConditions(widget.filter);
  const sortCount = widget.sorts?.length ?? 0;
  const accessible = sources.filter((s) => s.accessible);

  return (
    <div className="flex flex-col">
      <TitleField widget={widget} placeholder={widgetDisplayTitle(widget, schema)} />
      <ChoiceRow
        icon={presetMeta[preset].icon(15)}
        label="Type"
        value={preset}
        disabled={readOnly}
        options={presetGroups.flatMap((group) =>
          group.presets.map((p) => ({
            value: p,
            label: presetMeta[p].label,
            icon: presetMeta[p].icon(15),
          })),
        )}
        onChange={(next: WidgetPreset) => change((w) => convertWidget(w, next, schema))}
      />
      {accessible.length > 1 || !source?.accessible ? (
        <ChoiceRow
          icon={<Database size={15} />}
          label="Data source"
          value={widget.sourceId}
          disabled={readOnly}
          options={accessible.map((s) => ({
            value: s.id,
            label: sourceTitle(s),
            icon: <PageIcon icon={s.icon} size={15} kind="database" />,
          }))}
          onChange={(id) => {
            if (id === widget.sourceId) return;
            change((w) => retargetWidget(w, asSource(sourceDatabase(container, id))));
          }}
        />
      ) : null}
      <SettingRow
        icon={<Filter size={15} />}
        label="Filter"
        value={filterCount ? `${filterCount} ${filterCount === 1 ? "filter" : "filters"}` : "None"}
        disabled={readOnly || !properties.length}
        onClick={() => onPanel("filter")}
      />
      {widget.kind === "view" ? (
        <SettingRow
          icon={<ArrowDownUp size={15} />}
          label="Sort"
          value={sortCount ? `${sortCount} ${sortCount === 1 ? "sort" : "sorts"}` : "None"}
          disabled={readOnly || !properties.length}
          onClick={() => onPanel("sort")}
        />
      ) : null}
      <Divider />

      {widget.kind === "chart" && widget.chart ? (
        <ChartSettingsPanel
          properties={properties}
          options={widget.chart}
          types={[widget.chart.chartType]}
          disabled={readOnly}
          onChange={(next) =>
            change((w) => ({ ...w, chart: { ...w.chart!, ...next } as DashboardChart }))
          }
        />
      ) : null}
      {widget.kind === "number" && widget.number ? (
        <NumberSettings widget={widget} database={schema} />
      ) : null}
      {widget.kind === "view" && widget.view ? (
        <ViewSettings widget={widget} database={schema} />
      ) : null}

      {readOnly ? null : (
        <>
          <Divider />
          <SettingRow
            icon={<Copy size={15} />}
            label="Duplicate widget"
            chevron={false}
            onClick={() => {
              onClose();
              api.duplicate(widget.id);
            }}
          />
          <SettingRow
            icon={<Trash2 size={15} />}
            label="Delete widget"
            chevron={false}
            destructive
            onClick={() => {
              onClose();
              api.remove(widget.id);
            }}
          />
        </>
      )}
    </div>
  );
}

function TitleField({ widget, placeholder }: { widget: DashboardWidget; placeholder: string }) {
  const api = useDashboard();
  const [title, setTitle] = useState(widget.title ?? "");
  const latest = useRef({ title, saved: widget.title ?? "" });
  latest.current.title = title;
  latest.current.saved = widget.title ?? "";

  const commit = () => {
    const next = latest.current.title.trim();
    if (next === latest.current.saved.trim()) return;
    api.updateWidget(widget.id, (w) => ({ ...w, title: next || undefined }));
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => commitRef.current(), []);

  return (
    <div className="px-1.5 pb-1 pt-1.5">
      <Input
        aria-label="Widget title"
        value={title}
        placeholder={placeholder}
        maxLength={MAX_TITLE}
        disabled={api.readOnly}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className="h-[30px]"
      />
    </div>
  );
}

function NumberSettings({ widget, database }: { widget: DashboardWidget; database: DatabaseDTO }) {
  const api = useDashboard();
  const number = widget.number!;
  const property = database.properties.find((p) => p.id === number.propertyId);
  const counting = number.aggregation === "count_all" || !property;
  const calculations = numberAggregations(property);
  const set = (next: Partial<typeof number>) =>
    api.updateWidget(widget.id, (w) => ({ ...w, number: { ...w.number!, ...next } }));
  const candidates = database.properties.filter((p) => numberAggregations(p).length);

  return (
    <div className="flex flex-col">
      <SectionLabel>Number</SectionLabel>
      <ChoiceRow
        label="Measure"
        value={counting ? ROWS : property.id}
        disabled={api.readOnly}
        options={[
          { value: ROWS, label: "Count of rows" },
          ...candidates.map((p) => ({
            value: p.id,
            label: p.name,
            icon: <Icon name={propertyIcons[p.type] ?? "Square"} size={15} />,
          })),
        ]}
        onChange={(id) => {
          if (id === ROWS) return set({ aggregation: "count_all", propertyId: undefined });
          const next = database.properties.find((p) => p.id === id);
          const options = numberAggregations(next);
          const preferred = (["sum", "count_values", "checked"] as const).find((a) =>
            options.includes(a),
          );
          set({ propertyId: id, aggregation: preferred ?? options[0] ?? "count_values" });
        }}
      />
      {!counting ? (
        <ChoiceRow
          label="Calculate"
          value={number.aggregation}
          disabled={api.readOnly}
          options={calculations.map((a) => ({ value: a, label: aggregationLabels[a] }))}
          onChange={(aggregation) => set({ aggregation })}
        />
      ) : null}
      <ToggleRow
        label="Show percentage of total"
        checked={number.compare === "total"}
        disabled={api.readOnly}
        onChange={(on) => set({ compare: on ? "total" : "none" })}
      />
      <p className="px-2 pb-1 pt-0.5 text-[12px] leading-[16px] text-[var(--text-tertiary)]">
        Calculated over every row that matches the widget’s filter.
      </p>
    </div>
  );
}

function ViewSettings({ widget, database }: { widget: DashboardWidget; database: DatabaseDTO }) {
  const api = useDashboard();
  const view = widget.view!;
  const options = view.options ?? {};
  const layout = view.layout;
  const setOptions = (next: typeof options) =>
    api.updateWidget(widget.id, (w) => ({
      ...w,
      view: { ...w.view!, options: { ...w.view!.options, ...next } },
    }));
  const groupTypes = layout === "board" ? boardGroupableTypes : groupableTypes();
  const groupChoices = database.properties
    .filter((p) => groupTypes.includes(p.type))
    .map((p) => ({
      value: p.id,
      label: p.name,
      icon: <Icon name={propertyIcons[p.type] ?? "Square"} size={15} />,
    }));
  const dateChoices = database.properties
    .filter((p) => ["date", "created_time", "last_edited_time"].includes(p.type))
    .map((p) => ({ value: p.id, label: p.name }));

  return (
    <div className="flex flex-col">
      <SectionLabel>View</SectionLabel>
      {layout === "calendar" ? (
        <ChoiceRow
          label="Show calendar by"
          value={options.dateProperty ?? null}
          disabled={api.readOnly}
          options={dateChoices}
          onChange={(dateProperty) => setOptions({ dateProperty })}
        />
      ) : (
        <ChoiceRow
          icon={<Layers size={15} />}
          label="Group"
          value={widget.group?.propertyId ?? NONE}
          disabled={api.readOnly}
          options={[
            ...(layout === "board" ? [] : [{ value: NONE, label: "None" }]),
            ...groupChoices,
          ]}
          onChange={(id) =>
            api.updateWidget(widget.id, (w) => ({
              ...w,
              group: id === NONE ? null : { propertyId: id },
            }))
          }
        />
      )}
      {layout === "board" || layout === "gallery" ? (
        <ChoiceRow
          label="Card preview"
          value={options.cardPreview ?? "none"}
          disabled={api.readOnly}
          options={[
            { value: "none", label: "None" },
            { value: "cover", label: "Page cover" },
            ...database.properties
              .filter((p) => p.type === "files")
              .map((p) => ({ value: p.id, label: p.name })),
          ]}
          onChange={(cardPreview) => setOptions({ cardPreview })}
        />
      ) : null}
      {layout !== "calendar" ? (
        <ChoiceRow
          label="Rows shown"
          value={String(options.loadLimit ?? 10)}
          disabled={api.readOnly}
          options={[5, 10, 25, 50].map((n) => ({ value: String(n), label: `${n} rows` }))}
          onChange={(value) => setOptions({ loadLimit: Number(value) })}
        />
      ) : null}
      {layout === "table" ? (
        <ToggleRow
          label="Wrap content"
          checked={!!options.wrap}
          disabled={api.readOnly}
          onChange={(wrap) => setOptions({ wrap })}
        />
      ) : null}
    </div>
  );
}
