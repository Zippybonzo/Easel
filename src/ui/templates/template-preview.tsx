"use client";

import { aggregateRows, aggregationShortLabel, formatAggregation } from "@/database/aggregate";
import { evaluateFilter } from "@/database/filters";
import { groupRowsWithHidden } from "@/database/groups";
import { formatLooseNumber } from "@/database/properties/number";
import { isPropertyValueEmpty } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import { sortRows } from "@/database/sorts";
import type { AggregationId, GroupResult, PropertyDTO, RowDTO, ViewDTO } from "@/database/types";
import { PropertyCell } from "@/database/ui/cells";
import { DatabaseContext, type DatabaseContextValue } from "@/database/ui/context";
import { layoutIcons, propertyIcons } from "@/database/ui/layout-meta";
import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { type PreviewSource, buildTemplatePreview } from "@/templates/database-preview";
import { type DatabaseTemplate, resolveDatabaseTemplate } from "@/templates/databases";
import { ChevronDown, Plus } from "@/ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../app/providers";
import { Chip } from "../chip";
import { Icon } from "../icon";
import { PageIcon } from "../page-icon";

type PreviewView = ViewDTO & { sourceKey: string };

const noop = () => {};
const noopAsync = async () => {};

const WIDTHS: Partial<Record<string, number>> = {
  title: 260,
  text: 260,
  checkbox: 110,
  number: 120,
  date: 150,
  person: 150,
  select: 150,
  status: 150,
  multi_select: 190,
  url: 210,
  email: 220,
  phone: 160,
  formula: 140,
  rollup: 140,
  relation: 200,
  files: 150,
  unique_id: 100,
  created_time: 200,
  last_edited_time: 200,
};

const widthOf = (property: PropertyDTO) => WIDTHS[property.type] ?? 160;

const formatTotal = (agg: AggregationId, value: unknown, property: PropertyDTO) =>
  property.type === "formula" && typeof value === "number" && property.config.numberFormat
    ? formatLooseNumber(value, property.config)
    : formatAggregation(agg, value, property);

const viewKey = (view: PreviewView) => `${view.sourceKey}:${view.name}`;

function Value({
  property,
  row,
  variant = "cell",
}: {
  property: PropertyDTO;
  row: RowDTO;
  variant?: "cell" | "card";
}) {
  const value = row.values[property.id];
  if (property.type !== "title" && isPropertyValueEmpty(property, value)) return null;
  return (
    <span inert className="contents">
      <PropertyCell
        property={property}
        row={row}
        value={value}
        readOnly
        variant={variant}
        onChange={noop}
      />
    </span>
  );
}

function useFresh(names: string[] | undefined, stamp: number | undefined) {
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!names?.length) return;
    setFresh(new Set(names));
    const timer = window.setTimeout(() => setFresh(new Set()), 900);
    return () => window.clearTimeout(timer);
  }, [stamp]);
  return fresh;
}

function columnsOf(view: ViewDTO, source: PreviewSource) {
  const byId = new Map(source.database.properties.map((p) => [p.id, p]));
  const ids = view.visibleProperties ?? source.database.properties.map((p) => p.id);
  const title = source.database.properties.find((p) => p.type === "title")!;
  return [
    title,
    ...ids.map((id) => byId.get(id)).filter((p): p is PropertyDTO => !!p && p.type !== "title"),
  ];
}

function GroupLabel({ group, property }: { group: GroupResult; property?: PropertyDTO }) {
  if (property?.type === "status")
    return (
      <Chip color={group.color ?? "default"} variant="status" className="min-w-0">
        {group.label}
      </Chip>
    );
  return (
    <span
      className="truncate rounded-[3px] px-1.5 py-0.5 text-[13px] font-medium"
      style={{ background: group.color ? chipVar(group.color) : "var(--bg-hover)" }}
    >
      {group.label}
    </span>
  );
}

function TableRows({
  rows,
  columns,
  fresh,
}: {
  rows: RowDTO[];
  columns: PropertyDTO[];
  fresh: Set<string>;
}) {
  return (
    <>
      {rows.map((row) => (
        <div key={row.id} className="flex min-h-[34px] border-b border-[var(--border)]" role="row">
          {columns.map((property) => (
            <div
              key={property.id}
              role="cell"
              className={cn(
                "flex shrink-0 items-center overflow-hidden border-r border-[var(--border)] px-2 transition-colors duration-700 last:border-r-0",
                fresh.has(property.name) ? "bg-[var(--accent-bg)]" : "bg-transparent",
              )}
              style={{ width: widthOf(property) }}
            >
              <div className="flex min-w-0 flex-1 items-center text-[14px]">
                <Value property={property} row={row} />
              </div>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

function PreviewTable({
  view,
  source,
  rows,
  lookup,
  fresh,
}: {
  view: ViewDTO;
  source: PreviewSource;
  rows: RowDTO[];
  lookup: LookupCtx;
  fresh: Set<string>;
}) {
  const columns = columnsOf(view, source);
  const scroller = useRef<HTMLDivElement | null>(null);
  const props = useMemo(
    () => new Map(source.database.properties.map((p) => [p.id, p])),
    [source.database.properties],
  );
  const groupProperty = view.group ? props.get(view.group.propertyId) : undefined;
  const groups = groupProperty
    ? groupRowsWithHidden(rows, view.group!, props, lookup).groups.filter((g) => g.count > 0)
    : null;

  useEffect(() => {
    const name = [...fresh][0];
    if (!name || !scroller.current) return;
    const target = scroller.current.querySelector<HTMLElement>(
      `[data-preview-col="${CSS.escape(name)}"]`,
    );
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({
      inline: "nearest",
      block: "nearest",
      behavior: reduce ? "auto" : "smooth",
    });
  }, [fresh]);

  const aggregations = view.options.aggregations ?? {};
  const hasFooter = Object.keys(aggregations).length > 0;

  return (
    <div
      ref={scroller}
      className="easel-scroll overflow-x-auto pb-2"
      role="table"
      aria-label={view.name}
    >
      <div className="w-max min-w-full">
        <div
          className="flex h-[34px] border-y border-[var(--border)] text-[14px] text-[var(--text-secondary)]"
          role="row"
        >
          {columns.map((property) => (
            <div
              key={property.id}
              role="columnheader"
              data-preview-col={property.name}
              className={cn(
                "flex shrink-0 items-center gap-1.5 overflow-hidden border-r border-[var(--border)] px-2.5 transition-colors duration-700 last:border-r-0",
                fresh.has(property.name) ? "bg-[var(--accent-bg)] text-[var(--accent)]" : "",
              )}
              style={{ width: widthOf(property) }}
            >
              <Icon
                name={propertyIcons[property.type] ?? "Square"}
                size={14}
                className="shrink-0 text-[var(--text-tertiary)]"
              />
              <span className="truncate">{property.name}</span>
            </div>
          ))}
        </div>
        {groups ? (
          groups.map((group) => (
            <div key={group.key}>
              <div className="flex h-[42px] items-center gap-1.5 border-b border-[var(--border)] px-1 pt-2">
                <ChevronDown size={14} className="text-[var(--text-tertiary)]" />
                <GroupLabel group={group} property={groupProperty} />
                <span className="text-[13px] tabular-nums text-[var(--text-tertiary)]">
                  {group.count}
                </span>
              </div>
              <TableRows rows={group.rows ?? []} columns={columns} fresh={fresh} />
            </div>
          ))
        ) : (
          <TableRows rows={rows} columns={columns} fresh={fresh} />
        )}
        <div className="flex h-[34px] items-center gap-1.5 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-tertiary)]">
          <Plus size={14} /> New page
        </div>
        {hasFooter ? (
          <div className="flex h-[32px] text-[12px] text-[var(--text-tertiary)]">
            {columns.map((property) => {
              const agg = aggregations[property.id] as AggregationId | undefined;
              const total = agg ? aggregateRows(rows, property, agg, lookup) : null;
              return (
                <div
                  key={property.id}
                  className="flex shrink-0 items-center justify-end gap-1 px-2"
                  style={{ width: widthOf(property) }}
                >
                  {agg && total !== null ? (
                    <>
                      <span>{aggregationShortLabel[agg] ?? agg}</span>
                      <span className="font-medium text-[var(--text-secondary)]">
                        {formatTotal(agg, total, property)}
                      </span>
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CardBody({
  row,
  properties,
  fresh,
}: {
  row: RowDTO;
  properties: PropertyDTO[];
  fresh: Set<string>;
}) {
  const shown = properties.filter(
    (p) => p.type === "checkbox" || !isPropertyValueEmpty(p, row.values[p.id]),
  );
  return (
    <div className="p-2.5">
      <div className="flex items-start gap-1.5">
        {row.icon ? <PageIcon icon={row.icon} size={16} fallback={false} /> : null}
        <span className="min-w-0 flex-1 break-words text-[14px] font-medium">{row.title}</span>
      </div>
      {shown.length ? (
        <div className="mt-1.5 flex flex-col gap-1">
          {shown.map((property) => (
            <div
              key={property.id}
              className={cn(
                "-mx-1 rounded-[4px] px-1 text-[12px] text-[var(--text-secondary)] transition-colors duration-700",
                fresh.has(property.name) ? "bg-[var(--accent-bg)]" : "bg-transparent",
              )}
            >
              <Value property={property} row={row} variant="card" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const cardClass =
  "overflow-hidden rounded-[8px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)]";

function PreviewBoard({
  view,
  source,
  rows,
  lookup,
  fresh,
}: {
  view: ViewDTO;
  source: PreviewSource;
  rows: RowDTO[];
  lookup: LookupCtx;
  fresh: Set<string>;
}) {
  const props = new Map(source.database.properties.map((p) => [p.id, p]));
  const groupProperty = view.group ? props.get(view.group.propertyId) : undefined;
  if (!groupProperty || !view.group) return null;
  const groups = groupRowsWithHidden(rows, view.group, props, lookup).groups.filter(
    (g) => g.count > 0 || (g.key !== "" && !view.options.hideEmptyGroups),
  );
  const cardProps = columnsOf(view, source).filter((p) => p.type !== "title");
  return (
    <div className="easel-scroll flex gap-3 overflow-x-auto pb-3">
      {groups.map((group) => (
        <div key={group.key || "none"} className="flex w-[240px] shrink-0 flex-col">
          <div className="mb-2 flex items-center gap-1.5 px-1 py-1">
            <GroupLabel group={group} property={groupProperty} />
            <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
              {group.count}
            </span>
          </div>
          <div
            className="flex flex-col gap-2 rounded-[12px] p-1"
            style={{
              background:
                view.options.colorColumns && group.color
                  ? `var(--color-bg-${group.color})`
                  : undefined,
            }}
          >
            {(group.rows ?? []).map((row) => (
              <div key={row.id} className={cardClass}>
                <CardBody row={row} properties={cardProps} fresh={fresh} />
              </div>
            ))}
            <div className="flex h-8 items-center gap-1.5 px-2 text-[14px] text-[var(--text-tertiary)]">
              <Plus size={14} /> New page
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function PreviewGallery({
  view,
  source,
  rows,
  fresh,
}: {
  view: ViewDTO;
  source: PreviewSource;
  rows: RowDTO[];
  fresh: Set<string>;
}) {
  const cardProps = columnsOf(view, source).filter((p) => p.type !== "title");
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3 pb-3">
      {rows.map((row) => (
        <div key={row.id} className={cn(cardClass, "ring-1 ring-[var(--border)]")}>
          {view.options.cardPreview !== "none" ? (
            <div className="flex h-[96px] items-center justify-center bg-[var(--bg-secondary)] text-[36px] text-[var(--emoji-ink)]">
              {row.icon?.emoji ?? ""}
            </div>
          ) : null}
          <CardBody row={row} properties={cardProps} fresh={fresh} />
        </div>
      ))}
    </div>
  );
}

function PreviewList({
  view,
  source,
  rows,
  fresh,
}: {
  view: ViewDTO;
  source: PreviewSource;
  rows: RowDTO[];
  fresh: Set<string>;
}) {
  const props = columnsOf(view, source).filter((p) => p.type !== "title");
  return (
    <div className="flex flex-col">
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex h-[38px] items-center gap-2 border-b border-[var(--border)] px-1 text-[14px]"
        >
          <PageIcon icon={row.icon} size={16} />
          <span className="min-w-0 flex-1 truncate font-medium">{row.title}</span>
          {props.map((property) => (
            <span
              key={property.id}
              className={cn(
                "flex max-w-[180px] shrink-0 items-center rounded-[4px] px-1 text-[13px] text-[var(--text-secondary)] transition-colors duration-700",
                fresh.has(property.name) ? "bg-[var(--accent-bg)]" : "bg-transparent",
              )}
            >
              <Value property={property} row={row} variant="card" />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

const startOf = (row: RowDTO, id: string | undefined) => {
  const value = id ? (row.values[id] as { start?: string; end?: string | null } | null) : null;
  return value?.start ? value : null;
};

const dayKey = (iso: string) => iso.slice(0, 10);

function PreviewCalendar({
  view,
  source,
  rows,
  weekStart,
}: {
  view: ViewDTO;
  source: PreviewSource;
  rows: RowDTO[];
  weekStart: 0 | 1;
}) {
  const dateId = view.options.dateProperty;
  const today = new Date();
  const first = new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1));
  const lead = (first.getUTCDay() - weekStart + 7) % 7;
  const start = new Date(first);
  start.setUTCDate(1 - lead);
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const byDay = new Map<string, RowDTO[]>();
  for (const row of rows) {
    const value = startOf(row, dateId);
    if (!value) continue;
    const key = dayKey(value.start!);
    byDay.set(key, [...(byDay.get(key) ?? []), row]);
  }
  const names =
    weekStart === 1
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const extra = columnsOf(view, source)
    .filter((p) => p.type !== "title")
    .slice(0, 1);
  return (
    <div className="pb-3">
      <div className="mb-2 text-[14px] font-semibold">
        {first.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}
      </div>
      <div className="grid grid-cols-7 border-l border-t border-[var(--border)] text-[12px]">
        {names.map((name) => (
          <div
            key={name}
            className="border-b border-r border-[var(--border)] px-2 py-1 text-[var(--text-tertiary)]"
          >
            {name}
          </div>
        ))}
        {Array.from({ length: 35 }, (_, i) => {
          const day = new Date(start);
          day.setUTCDate(start.getUTCDate() + i);
          const key = day.toISOString().slice(0, 10);
          const events = byDay.get(key) ?? [];
          const inMonth = day.getUTCMonth() === first.getUTCMonth();
          return (
            <div
              key={key}
              className={cn(
                "flex min-h-[86px] min-w-0 flex-col gap-1 border-b border-r border-[var(--border)] p-1",
                inMonth ? "" : "bg-[var(--bg-secondary)]",
              )}
            >
              <span
                className={cn(
                  "flex h-5 min-w-5 items-center justify-center self-end rounded-full px-1 text-[12px] tabular-nums",
                  key === todayKey
                    ? "bg-[var(--accent-fill)] font-semibold text-white"
                    : inMonth
                      ? "text-[var(--text-secondary)]"
                      : "text-[var(--text-tertiary)]",
                )}
              >
                {day.getUTCDate()}
              </span>
              {events.slice(0, 2).map((row) => (
                <div
                  key={row.id}
                  className={cn(cardClass, "px-1.5 py-1 ring-1 ring-[var(--border)]")}
                >
                  <div className="truncate text-[12px] font-medium">{row.title}</div>
                  {extra.map((property) =>
                    isPropertyValueEmpty(property, row.values[property.id]) ? null : (
                      <div
                        key={property.id}
                        className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]"
                      >
                        <Value property={property} row={row} variant="card" />
                      </div>
                    ),
                  )}
                </div>
              ))}
              {events.length > 2 ? (
                <span className="px-1 text-[11px] text-[var(--text-tertiary)]">
                  +{events.length - 2} more
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const DAY = 86_400_000;

function PreviewTimeline({ view, rows }: { view: ViewDTO; rows: RowDTO[] }) {
  const dateId = view.options.dateProperty;
  const spans = rows
    .map((row) => {
      const value = startOf(row, dateId);
      if (!value) return null;
      const from = new Date(value.start!).getTime();
      const to = value.end ? new Date(value.end).getTime() : from + DAY;
      return { row, from, to: Math.max(to, from + DAY) };
    })
    .filter((s): s is { row: RowDTO; from: number; to: number } => !!s);
  if (!spans.length) return null;
  const now = Date.now();
  const min = Math.min(now - 14 * DAY, ...spans.map((s) => s.from));
  const max = Math.max(now + 30 * DAY, ...spans.map((s) => s.to));
  const pct = (t: number) => ((t - min) / (max - min)) * 100;
  const months: { label: string; at: number }[] = [];
  const cursor = new Date(min);
  cursor.setUTCDate(1);
  while (cursor.getTime() < max) {
    if (cursor.getTime() >= min)
      months.push({
        label: cursor.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }),
        at: pct(cursor.getTime()),
      });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return (
    <div className="easel-scroll overflow-x-auto pb-3">
      <div className="relative min-w-[720px]">
        <div className="relative h-7 border-b border-[var(--border)] text-[12px] text-[var(--text-tertiary)]">
          {months.map((m) => (
            <span
              key={`${m.label}-${m.at}`}
              className="absolute top-1.5"
              style={{ left: `${m.at}%` }}
            >
              {m.label}
            </span>
          ))}
        </div>
        <span
          className="absolute bottom-0 top-7 w-px bg-[var(--accent)]"
          style={{ left: `${pct(now)}%` }}
        />
        <div className="flex flex-col gap-2 py-3">
          {spans.map(({ row, from, to }) => (
            <div key={row.id} className="relative h-8">
              <div
                className={cn(
                  cardClass,
                  "absolute flex h-full items-center gap-1.5 px-2 ring-1 ring-[var(--border)]",
                )}
                style={{ left: `${pct(from)}%`, width: `max(${pct(to) - pct(from)}%, 120px)` }}
              >
                <PageIcon icon={row.icon} size={14} fallback={false} />
                <span className="truncate text-[13px] font-medium">{row.title}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PreviewChart({
  view,
  source,
  rows,
  lookup,
}: {
  view: ViewDTO;
  source: PreviewSource;
  rows: RowDTO[];
  lookup: LookupCtx;
}) {
  const props = new Map(source.database.properties.map((p) => [p.id, p]));
  const x = view.options.xAxis ? props.get(view.options.xAxis.propertyId) : undefined;
  const yProp = view.options.yAxis?.propertyId
    ? props.get(view.options.yAxis.propertyId)
    : undefined;
  if (!x) return null;
  const groups = groupRowsWithHidden(
    rows,
    {
      propertyId: x.id,
      ...(view.options.xAxis?.bucket ? { bucket: view.options.xAxis.bucket } : {}),
    },
    props,
    lookup,
  ).groups.filter((g) => g.count > 0);
  const values = groups.map((g) => {
    const raw = yProp
      ? aggregateRows(g.rows ?? [], yProp, view.options.yAxis?.aggregation ?? "sum", lookup)
      : g.count;
    return { ...g, value: typeof raw === "number" ? raw : 0 };
  });
  const total = values.reduce((s, v) => s + v.value, 0) || 1;
  const max = Math.max(...values.map((v) => v.value), 1);
  const color = (c?: string) => `var(--color-text-${!c || c === "default" ? "blue" : c})`;
  if (view.options.chartType === "donut") {
    let at = 0;
    const stops = values
      .map((v) => {
        const from = at;
        at += (v.value / total) * 360;
        return `${color(v.color)} ${from}deg ${at}deg`;
      })
      .join(", ");
    return (
      <div className="flex flex-wrap items-center gap-8 py-4">
        <span
          className="relative h-[180px] w-[180px] shrink-0 rounded-full"
          style={{ background: `conic-gradient(${stops})` }}
        >
          <span className="absolute inset-[30px] flex flex-col items-center justify-center rounded-full bg-[var(--bg-primary)]">
            <span className="text-[16px] font-semibold tabular-nums">
              {yProp ? formatTotal("sum", total, yProp) : total}
            </span>
            <span className="text-[12px] text-[var(--text-tertiary)]">
              {yProp?.name ?? "Count"}
            </span>
          </span>
        </span>
        <div className="flex flex-col gap-1.5 text-[13px]">
          {values.map((v) => (
            <span key={v.key} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: color(v.color) }} />
              <span>{v.label}</span>
              <span className="text-[var(--text-tertiary)]">
                {Math.round((v.value / total) * 100)}%
              </span>
            </span>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-[200px] items-end gap-3 border-b border-[var(--border)] px-2 pb-1 pt-4">
      {values.map((v) => (
        <div key={v.key} className="flex min-w-0 flex-1 flex-col items-center gap-1">
          <div
            className="w-full max-w-[44px] rounded-t-[4px]"
            style={{ height: `${(v.value / max) * 150}px`, background: color(v.color) }}
          />
          <span className="w-full truncate text-center text-[11px] text-[var(--text-tertiary)]">
            {v.label}
          </span>
        </div>
      ))}
    </div>
  );
}

export function TemplatePreview({
  template,
  features,
  flash,
}: {
  template: DatabaseTemplate;
  features: string[];
  flash?: { names: string[]; stamp: number } | null;
}) {
  const { user, workspace } = useWorkspace();
  const preview = useMemo(
    () =>
      buildTemplatePreview(resolveDatabaseTemplate(template, features), {
        userId: user.id,
        userName: user.name,
      }),
    [template, features, user.id, user.name],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const view = preview.views.find((v) => viewKey(v) === selected) ?? preview.views[0]!;
  const source = preview.sources.find((s) => s.key === view.sourceKey)!;
  const fresh = useFresh(flash?.names, flash?.stamp);

  const members = useMemo(
    () => [{ id: user.id, name: user.name, avatarUrl: user.avatarUrl }],
    [user.id, user.name, user.avatarUrl],
  );
  const lookup: LookupCtx = useMemo(
    () => ({
      users: new Map(members.map((m) => [m.id, m])),
      pages: preview.pageRefs,
    }),
    [members, preview.pageRefs],
  );
  const context: DatabaseContextValue = useMemo(
    () => ({
      database: source.database,
      members,
      pageRefs: preview.pageRefs,
      fileRefs: new Map(),
      currentUserId: user.id,
      readOnly: true,
      updateValue: noopAsync,
      openRow: noop,
      refresh: noop,
      reloadRows: noopAsync,
      registerPageRefs: noop,
      rowById: (id) => source.rows.find((row) => row.id === id),
      writeCells: noopAsync,
    }),
    [source.database, source.rows, members, preview.pageRefs, user.id],
  );
  const rows = useMemo(() => {
    const props = new Map(source.database.properties.map((p) => [p.id, p]));
    const filtered = source.rows.filter((row) =>
      evaluateFilter(row, view.filter, { properties: props, now: new Date(), userId: user.id }),
    );
    return sortRows(filtered, view.sorts, props, lookup);
  }, [source, view, user.id, lookup]);

  const body = (() => {
    switch (view.layout) {
      case "board":
        return (
          <PreviewBoard view={view} source={source} rows={rows} lookup={lookup} fresh={fresh} />
        );
      case "gallery":
        return <PreviewGallery view={view} source={source} rows={rows} fresh={fresh} />;
      case "list":
        return <PreviewList view={view} source={source} rows={rows} fresh={fresh} />;
      case "calendar":
        return (
          <PreviewCalendar
            view={view}
            source={source}
            rows={rows}
            weekStart={workspace.startWeekOn}
          />
        );
      case "timeline":
        return <PreviewTimeline view={view} rows={rows} />;
      case "chart":
        return <PreviewChart view={view} source={source} rows={rows} lookup={lookup} />;
      default:
        return (
          <PreviewTable view={view} source={source} rows={rows} lookup={lookup} fresh={fresh} />
        );
    }
  })();

  return (
    <div className="flex min-w-0 flex-col px-6 pb-8 pt-7 sm:px-10 sm:pt-9">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="shrink-0 text-[30px] leading-none text-[var(--emoji-ink)]">
          {template.emoji}
        </span>
        <h3 className="truncate text-[28px] font-bold leading-[36px] tracking-[-0.01em]">
          {template.name}
        </h3>
      </div>
      <div
        role="tablist"
        aria-label="Views"
        className="easel-scroll -mx-1 mt-4 flex items-center gap-1 overflow-x-auto border-b border-[var(--border)] px-1 pb-1.5"
      >
        {preview.views.map((v) => {
          const active = viewKey(v) === viewKey(view);
          return (
            <button
              key={viewKey(v)}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelected(viewKey(v))}
              className={cn(
                "easel-hover flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-2 text-[14px] font-medium",
                active
                  ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
              )}
            >
              <Icon
                name={v.icon ?? layoutIcons[v.layout]}
                glyph="solid"
                size={16}
                className="shrink-0"
              />
              {v.name}
            </button>
          );
        })}
      </div>
      <DatabaseContext.Provider value={context}>
        <div className="mt-3 min-w-0">
          {rows.length || view.layout === "calendar" ? (
            body
          ) : (
            <p className="py-10 text-center text-[14px] text-[var(--text-secondary)]">
              Nothing matches this view’s filter yet.
            </p>
          )}
        </div>
      </DatabaseContext.Provider>
    </div>
  );
}
