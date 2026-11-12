"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { compactNumber } from "@/lib/compact-number";
import { apiGet, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { EmptyState } from "@/ui/empty-state";
import { Input, Select } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import type { AutomationDTO } from "../../automations";
import type { FormDTO } from "../../forms";
import { type FilterState, type InterfaceElement, filterFromControls } from "../../interfaces";
import { operatorKind } from "../../operators";
import { DATE_BUCKETS, bucketLabel } from "../../time-series";
import type { BaseField, FilterGroup, QueryResult, RecordDTO } from "../../types";
import { formatDateValue, formatNumberValue, valueToText } from "../../values";
import { basePost } from "../api";
import { CellView } from "../cell-view";
import { useBase } from "../context";

const Chart = dynamic(() => import("./chart"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" radius={8} />,
});

export type PageState = {
  filters: FilterState;
  setFilter: (elementId: string, entry: FilterState[string] | null) => void;
  selected: Record<string, number | null>;
  select: (elementId: string, id: number | null) => void;
  automations: AutomationDTO[];
  forms: FormDTO[];
  version: number;
};

function useExtraFilter(tableId: string | null | undefined, state: PageState): FilterGroup | null {
  const { fieldsOf } = useBase();
  return useMemo(() => {
    if (!tableId) return null;
    const types = new Map(fieldsOf(tableId).map((f) => [f.id, f.type as string]));
    return filterFromControls(state.filters, tableId, types);
  }, [tableId, state.filters, fieldsOf]);
}

function labelFor(
  field: BaseField | undefined,
  key: unknown,
  members: Map<string, { name: string }>,
): { label: string; color?: string } {
  if (key === null || key === undefined || key === "") return { label: "Empty" };
  if (!field) return { label: String(key) };
  if (field.type === "single_select" || field.type === "multi_select") {
    const o = field.config.options?.find((x) => x.id === key);
    return o ? { label: o.name, color: `var(--color-text-${o.color})` } : { label: String(key) };
  }
  if (field.type === "user" || field.type === "created_by" || field.type === "modified_by")
    return { label: members.get(String(key))?.name ?? "Unknown" };
  if (field.type === "checkbox") return { label: Number(key) ? "Checked" : "Unchecked" };
  if (field.type === "date" || field.type === "created_time" || field.type === "modified_time")
    return {
      label: formatDateValue(
        { ...field, config: { ...field.config, includeTime: false } },
        String(key),
      ),
    };
  return { label: String(key) };
}

function useChartData(el: InterfaceElement, state: PageState, grouped: boolean) {
  const { baseId } = useBase();
  const extra = useExtraFilter(el.config.tableId, state);
  const [points, setPoints] = useState<{ key: unknown; value: number; count: number }[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const c = el.config;
  useEffect(() => {
    if (!c.tableId) return;
    let live = true;
    apiPost<{ points: { key: unknown; value: number; count: number }[] }>(
      `/api/bases/${baseId}/chart`,
      {
        tableId: c.tableId,
        viewId: c.viewId ?? null,
        extraFilter: extra,
        groupFieldId: grouped ? (c.groupFieldId ?? null) : null,
        fn: c.fn ?? "count",
        valueFieldId: c.valueFieldId ?? null,
        limit: 30,
        bucket: grouped ? (c.bucket ?? null) : null,
        cumulative: grouped ? !!c.cumulative : false,
      },
    )
      .then((r) => {
        if (!live) return;
        setPoints(r.points);
        setError(null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [
    baseId,
    c.tableId,
    c.viewId,
    c.groupFieldId,
    c.fn,
    c.valueFieldId,
    c.bucket,
    c.cumulative,
    grouped,
    JSON.stringify(extra),
    state.version,
  ]);
  return { points, error };
}

const Unbound = ({ text = "Pick a table in the settings" }: { text?: string }) => (
  <div className="flex h-full items-center justify-center px-4 text-center text-[13px] text-[var(--text-tertiary)] [text-wrap:balance]">
    {text}
  </div>
);

function NumberElement({ el, state }: { el: InterfaceElement; state: PageState }) {
  const { fieldsOf } = useBase();
  const { points, error } = useChartData(el, state, false);
  if (!el.config.tableId) return <Unbound />;
  const field = el.config.valueFieldId
    ? fieldsOf(el.config.tableId).find((f) => f.id === el.config.valueFieldId)
    : undefined;
  const value = points?.[0]?.value ?? 0;
  const text =
    el.config.format === "currency"
      ? formatNumberValue(
          {
            id: "",
            tableId: "",
            name: "",
            type: "currency",
            config: { symbol: field?.config.symbol ?? "$", precision: 0 },
            position: 0,
          },
          value,
        )
      : el.config.format === "percent"
        ? `${Math.round(value * 100)}%`
        : field && el.config.fn !== "count"
          ? formatNumberValue(field.type === "rating" ? { ...field, type: "number" } : field, value)
          : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  // Large totals read better compact than cut off.
  const shown =
    Math.abs(value) >= 1_000_000 && el.w <= 4
      ? el.config.format === "currency"
        ? `${field?.config.symbol ?? "$"}${compactNumber(value)}`
        : compactNumber(value)
      : text;
  return (
    <div className="flex h-full flex-col justify-center px-4">
      <div className="truncate text-[13px] text-[var(--text-secondary)]">
        {el.config.title || "Records"}
      </div>
      {points ? (
        <div
          className="easel-fade-up mt-1 truncate text-[32px] font-semibold tabular-nums leading-tight"
          title={text}
        >
          {shown}
        </div>
      ) : error ? null : (
        <Skeleton className="mt-2 h-[34px] w-[60%]" />
      )}
      {error ? (
        <div className="mt-1 line-clamp-2 text-[12px] text-[var(--danger)]">{error}</div>
      ) : null}
    </div>
  );
}

function ChartElement({ el, state }: { el: InterfaceElement; state: PageState }) {
  const { fieldsOf, memberById } = useBase();
  const { points, error } = useChartData(el, state, true);
  if (!el.config.tableId) return <Unbound />;
  const group = el.config.groupFieldId
    ? fieldsOf(el.config.tableId).find((f) => f.id === el.config.groupFieldId)
    : undefined;
  if (!group) return <Unbound text="Pick a field to group by" />;
  const series = el.config.chart === "line" || el.config.chart === "area";
  // Grouped by period: the server sends one point per day, week, month… in order.
  const bucket = operatorKind(group) === "date" ? (el.config.bucket ?? null) : null;
  const additive = !el.config.fn || el.config.fn === "count" || el.config.fn === "sum";
  const cumulative = !!bucket && additive && !!el.config.cumulative;
  // A trend line has no place for records without a value; bars and slices keep them.
  const data = (points ?? [])
    .filter((p) => !series || (p.key !== null && p.key !== ""))
    .map((p) => {
      if (bucket) return { label: bucketLabel(String(p.key), bucket), value: p.value };
      const l = labelFor(group, p.key, memberById);
      return { label: l.label, value: p.value, color: l.color };
    });
  const measure =
    el.config.fn === "count" || !el.config.fn
      ? "Records"
      : `${{ sum: "Total", avg: "Average", min: "Lowest", max: "Highest" }[el.config.fn]} ${fieldsOf(el.config.tableId).find((f) => f.id === el.config.valueFieldId)?.name ?? ""}`;
  const per = DATE_BUCKETS.find((b) => b.value === bucket)?.per;
  return (
    <div className="flex h-full flex-col px-3 pb-2 pt-3">
      <div className="mb-2 truncate text-[13px] font-medium">
        {el.config.title ||
          (bucket
            ? `${cumulative ? "Cumulative " : ""}${cumulative ? measure.toLowerCase() : measure} ${cumulative ? `by ${bucket}` : per} · ${group.name}`
            : `${measure} by ${group.name}`)}
      </div>
      <div className="min-h-0 flex-1">
        {error ? (
          <p className="text-[12px] text-[var(--danger)]">{error}</p>
        ) : points ? (
          <Chart kind={el.config.chart ?? "bar"} points={data} />
        ) : (
          <Skeleton className="h-full w-full" radius={8} />
        )}
      </div>
    </div>
  );
}

function useRecords(el: InterfaceElement, state: PageState, limit = 50) {
  const { baseId, viewsOf } = useBase();
  const extra = useExtraFilter(el.config.tableId, state);
  const [records, setRecords] = useState<RecordDTO[] | null>(null);
  const [total, setTotal] = useState(0);
  const c = el.config;
  useEffect(() => {
    if (!c.tableId) return;
    const view = c.viewId ? viewsOf(c.tableId).find((v) => v.id === c.viewId) : undefined;
    let live = true;
    apiPost<QueryResult>(`/api/bases/${baseId}/tables/${c.tableId}/query`, {
      filter: view?.config.filter ?? null,
      sorts: view?.config.sorts ?? [],
      extraFilter: extra,
      limit,
    })
      .then((r) => {
        if (!live) return;
        setRecords(r.records);
        setTotal(r.total);
      })
      .catch(() => live && setRecords([]));
    return () => {
      live = false;
    };
  }, [baseId, c.tableId, c.viewId, JSON.stringify(extra), state.version, limit]);
  return { records, total };
}

function ListElement({ el, state }: { el: InterfaceElement; state: PageState }) {
  const { fieldsOf, table } = useBase();
  const { records, total } = useRecords(el, state);
  if (!el.config.tableId) return <Unbound />;
  const t = table(el.config.tableId);
  const all = fieldsOf(el.config.tableId);
  const primary = all.find((f) => f.id === t?.primaryFieldId);
  const cols = (
    el.config.fieldIds?.length
      ? el.config.fieldIds
          .map((id) => all.find((f) => f.id === id))
          .filter((f): f is BaseField => !!f)
      : all.filter((f) => f.id !== primary?.id).slice(0, 3)
  ).filter((f) => f.id !== primary?.id);
  const selected = state.selected[el.id];
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center px-3 text-[13px] font-medium">
        <span className="min-w-0 truncate">{el.config.title || t?.name}</span>
        <span className="ml-2 shrink-0 text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
          {total.toLocaleString()}
        </span>
      </div>
      <div className="easel-scroll min-h-0 flex-1 overflow-auto">
        {records === null
          ? Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="flex h-[36px] items-center border-t border-[var(--border)] px-3"
              >
                <Skeleton className="h-[12px] w-[40%]" />
              </div>
            ))
          : records.map((r) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={selected === r.id}
                onClick={() => state.select(el.id, selected === r.id ? null : r.id)}
                className={cn(
                  "easel-hover grid h-[36px] w-full items-center gap-3 border-t border-[var(--border)] px-3 text-left text-[13px]",
                  selected === r.id ? "bg-[var(--accent-bg)]" : "hover:bg-[var(--bg-hover)]",
                )}
                style={{
                  gridTemplateColumns: `minmax(120px,2fr) repeat(${cols.length}, minmax(80px,1fr))`,
                }}
              >
                <span className="truncate font-medium">
                  {primary
                    ? valueToText(primary, r.cells[primary.id]) || "Unnamed record"
                    : `#${r.id}`}
                </span>
                {cols.map((f) => (
                  <span key={f.id} className="min-w-0 overflow-hidden">
                    <CellView field={f} value={r.cells[f.id]} />
                  </span>
                ))}
              </button>
            ))}
        {records && !records.length ? (
          <EmptyState
            compact
            className="border-t border-[var(--border)] py-6"
            title="No records"
            description={
              Object.keys(state.filters).length
                ? "Nothing matches the filters on this page."
                : undefined
            }
          />
        ) : null}
      </div>
    </div>
  );
}

const KanbanColumns = ({ children }: { children: React.ReactNode }) => (
  <div className="easel-scroll flex min-h-0 flex-1 gap-2 overflow-x-auto p-2">{children}</div>
);

function KanbanElement({ el, state }: { el: InterfaceElement; state: PageState }) {
  const { fieldsOf, table } = useBase();
  const { records } = useRecords(el, state, 200);
  if (!el.config.tableId) return <Unbound />;
  const all = fieldsOf(el.config.tableId);
  const stack = all.find((f) => f.id === el.config.stackFieldId && f.type === "single_select");
  if (!stack) return <Unbound text="Pick a single select field to stack by" />;
  const primary = all.find((f) => f.id === table(el.config.tableId!)?.primaryFieldId);
  const columns = [
    ...(stack.config.options ?? []).map((o) => ({ key: o.id as string | null, o })),
    { key: null, o: undefined },
  ];
  return (
    <div className="flex h-full flex-col">
      {el.config.title ? (
        <div className="truncate px-3 pt-3 text-[13px] font-medium">{el.config.title}</div>
      ) : null}
      <KanbanColumns>
        {columns.map(({ key, o }) => {
          const list = (records ?? []).filter((r) => (r.cells[stack.id] ?? null) === key);
          if (!o && !list.length) return null;
          return (
            <div
              key={key ?? "none"}
              className="flex w-[220px] shrink-0 flex-col rounded-[8px] bg-[var(--bg-sidebar)] p-1.5"
            >
              <div className="mb-1 flex h-6 items-center gap-2 px-1 text-[12px]">
                {o ? (
                  <Chip color={o.color}>{o.name}</Chip>
                ) : (
                  <span className="text-[var(--text-tertiary)]">Empty</span>
                )}
                <span className="tabular-nums text-[var(--text-tertiary)]">{list.length}</span>
              </div>
              <div className="easel-scroll flex min-h-0 flex-col gap-1.5 overflow-y-auto">
                {records === null ? <Skeleton className="h-[48px] w-full" radius={8} /> : null}
                {list.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={state.selected[el.id] === r.id}
                    onClick={() => state.select(el.id, r.id)}
                    className={cn(
                      "easel-hover rounded-[8px] bg-[var(--bg-primary)] px-2 py-1.5 text-left text-[13px] [overflow-wrap:anywhere]",
                      state.selected[el.id] === r.id
                        ? "shadow-[0_0_0_2px_var(--accent)]"
                        : "shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)]",
                    )}
                  >
                    {primary
                      ? valueToText(primary, r.cells[primary.id]) || "Unnamed record"
                      : `#${r.id}`}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </KanbanColumns>
    </div>
  );
}

function DetailElement({
  el,
  state,
  page,
}: { el: InterfaceElement; state: PageState; page: InterfaceElement[] }) {
  const { baseId, fieldsOf, table } = useBase();
  const source = page.find((p) => p.id === el.config.sourceElementId);
  const recordId = source ? state.selected[source.id] : null;
  const tableId = source?.config.tableId ?? null;
  const [record, setRecord] = useState<RecordDTO | null>(null);
  useEffect(() => {
    if (!tableId || !recordId) return setRecord(null);
    let live = true;
    apiGet<{ record: RecordDTO }>(`/api/bases/${baseId}/tables/${tableId}/records/${recordId}`)
      .then((r) => live && setRecord(r.record))
      .catch(() => live && setRecord(null));
    return () => {
      live = false;
    };
  }, [baseId, tableId, recordId, state.version]);
  if (!source) return <Unbound text="Pick a list or kanban element to follow" />;
  if (!recordId) return <Unbound text="Select a record to see it here" />;
  if (!record || !tableId)
    return (
      <div className="p-4">
        <Skeleton className="mb-3 h-6 w-1/2" />
        <Skeleton className="mb-2 h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    );
  const all = fieldsOf(tableId);
  const primary = all.find((f) => f.id === table(tableId)?.primaryFieldId);
  const shown = el.config.fieldIds?.length
    ? all.filter((f) => el.config.fieldIds!.includes(f.id))
    : all.filter((f) => f.id !== primary?.id);
  return (
    <div className="easel-scroll easel-fade-up h-full overflow-y-auto p-4">
      {el.config.title ? (
        <div className="mb-1 truncate text-[13px] font-medium text-[var(--text-secondary)]">
          {el.config.title}
        </div>
      ) : null}
      <h3 className="mb-3 text-[20px] font-semibold [overflow-wrap:anywhere] [text-wrap:balance]">
        {primary
          ? valueToText(primary, record.cells[primary.id]) || "Unnamed record"
          : `#${record.id}`}
      </h3>
      <div className="flex flex-col gap-2">
        {shown.map((f) => (
          <div key={f.id} className="grid grid-cols-[120px_1fr] gap-2 text-[13px]">
            <span className="truncate text-[var(--text-secondary)]">{f.name}</span>
            <div className="min-w-0">
              <CellView field={f} value={record.cells[f.id]} wrap />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FilterElement({ el, state }: { el: InterfaceElement; state: PageState }) {
  const { fieldsOf } = useBase();
  const field = el.config.tableId
    ? fieldsOf(el.config.tableId).find((f) => f.id === el.config.filterFieldId)
    : undefined;
  if (!field) return <Unbound text="Pick a field to filter by" />;
  const current = state.filters[el.id]?.value;
  const set = (value: unknown) =>
    state.setFilter(
      el.id,
      value === null || value === "" || value === undefined
        ? null
        : { fieldId: field.id, tableId: el.config.tableId!, value },
    );
  let control: React.ReactNode;
  if (field.type === "single_select" || field.type === "multi_select")
    control = (
      <Select
        value={(current as string) ?? "__all"}
        onValueChange={(v) => set(v === "__all" ? null : field.type === "multi_select" ? [v] : v)}
        options={[
          { value: "__all", label: "All" },
          ...(field.config.options ?? []).map((o) => ({ value: o.id, label: o.name })),
        ]}
        className="h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]"
      />
    );
  else if (field.type === "checkbox")
    control = (
      <Select
        value={current === undefined ? "__all" : current ? "yes" : "no"}
        onValueChange={(v) => set(v === "__all" ? null : v === "yes")}
        options={[
          { value: "__all", label: "All" },
          { value: "yes", label: "Checked" },
          { value: "no", label: "Unchecked" },
        ]}
        className="h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]"
      />
    );
  else if (field.type === "date")
    control = (
      <Select
        value={(current as { mode?: string } | undefined)?.mode ?? "__all"}
        onValueChange={(v) => set(v === "__all" ? null : { mode: v })}
        options={[
          { value: "__all", label: "Any time" },
          { value: "past_week", label: "Past week" },
          { value: "past_month", label: "Past month" },
          { value: "this_month", label: "This month" },
          { value: "past_year", label: "Past year" },
          { value: "next_month", label: "Next month" },
        ]}
        className="h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]"
      />
    );
  else
    control = (
      <Input
        placeholder="Type to filter"
        aria-label={el.config.title || field.name}
        value={(current as string) ?? ""}
        onChange={(e) => set(e.target.value)}
        className="h-8"
      />
    );
  return (
    <div className="flex h-full flex-col justify-center gap-1 px-3">
      <span className="truncate text-[12px] text-[var(--text-secondary)]">
        {el.config.title || field.name}
      </span>
      {control}
    </div>
  );
}

function ButtonElement({ el, state }: { el: InterfaceElement; state: PageState }) {
  const { baseId, canEdit } = useBase();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const form =
    el.config.action === "form" ? state.forms.find((f) => f.id === el.config.formId) : undefined;
  const automation =
    el.config.action !== "form"
      ? state.automations.find((a) => a.id === el.config.automationId)
      : undefined;
  if (!form && !automation) return <Unbound text="Pick what the button does" />;
  return (
    <div className="flex h-full items-center px-3">
      {form ? (
        <a
          href={`/bf/${form.token}`}
          target="_blank"
          rel="noreferrer"
          className="easel-hover easel-press inline-flex h-9 min-w-0 max-w-full items-center rounded-[8px] px-4 text-[14px] font-medium hover:brightness-95"
          style={{ background: chipVar(el.config.color ?? "blue") }}
        >
          <span className="truncate">{el.config.label || form.name}</span>
        </a>
      ) : (
        <Button
          loading={busy}
          disabled={!canEdit}
          className="h-9 px-4"
          style={{ background: chipVar(el.config.color ?? "blue") }}
          onClick={async () => {
            setBusy(true);
            try {
              const res = await basePost<{ status: string; error: string | null }>(
                `/api/bases/${baseId}/automations/${automation!.id}/run`,
              );
              toast(
                res.status === "error"
                  ? `“${automation!.name}” failed: ${res.error}`
                  : `Ran “${automation!.name}”`,
                { tone: res.status === "error" ? "error" : "success" },
              );
            } catch (e) {
              toast((e as Error).message, { tone: "error" });
            } finally {
              setBusy(false);
            }
          }}
        >
          {el.config.label || automation!.name}
        </Button>
      )}
    </div>
  );
}

export function ElementView({
  el,
  state,
  page,
}: { el: InterfaceElement; state: PageState; page: InterfaceElement[] }) {
  switch (el.type) {
    case "heading":
      return (
        <h2
          className={cn(
            "flex h-full items-end px-3 pb-1 text-[22px] font-semibold",
            !el.config.text && "text-[var(--text-tertiary)]",
          )}
        >
          <span className="min-w-0 truncate">{el.config.text || "Heading"}</span>
        </h2>
      );
    case "text":
      return (
        <p
          className={cn(
            "easel-scroll h-full overflow-y-auto whitespace-pre-wrap px-3 py-2 text-[14px] [overflow-wrap:anywhere]",
            el.config.text ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]",
          )}
        >
          {el.config.text || "Text"}
        </p>
      );
    case "divider":
      return (
        <div className="flex h-full items-center px-3">
          <div className="h-px w-full bg-[var(--border)]" />
        </div>
      );
    case "number":
      return <NumberElement el={el} state={state} />;
    case "chart":
      return <ChartElement el={el} state={state} />;
    case "list":
      return <ListElement el={el} state={state} />;
    case "kanban":
      return <KanbanElement el={el} state={state} />;
    case "detail":
      return <DetailElement el={el} state={state} page={page} />;
    case "filter":
      return <FilterElement el={el} state={state} />;
    case "button":
      return <ButtonElement el={el} state={state} />;
  }
}
