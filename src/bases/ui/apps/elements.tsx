"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { compactNumber } from "@/lib/compact-number";
import { ApiError, api as request } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogContent } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pencil,
  Search,
  X,
} from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import dynamic from "next/dynamic";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { singular } from "../../app-starters";
import {
  type ElementData,
  type ElementQuery,
  type PublicApp,
  type PublicElement,
  type PublicField,
  type PublicPage,
  type PublicRecord,
  asBaseField,
  asQuestion,
} from "../../apps";
import { GRID_COLUMNS, PAGE_RECORD } from "../../interfaces";
import { DATE_BUCKETS, bucketLabel } from "../../time-series";
import { formatDateValue, formatNumberValue } from "../../values";
import { FormRenderer, Question } from "../forms/form-renderer";
import { ValueView, valueText } from "./value";

const Chart = dynamic(() => import("../interfaces/chart"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" radius={8} />,
});

// ---------------------------------------------------------------- talking to the server

type SubmitResult = { ok: boolean; errors?: Record<string, string>; thankYou?: string };

/**
 * The four things an element can ask of the server, always by element id. The same calls
 * reach a published app (`/api/apps/<token>`) and the builder's preview of its draft.
 */
export type AppApi = {
  query: (elementId: string, body?: ElementQuery) => Promise<ElementData>;
  submit: (
    elementId: string,
    answers: Record<string, unknown>,
    honeypot?: string,
  ) => Promise<SubmitResult>;
  update: (
    elementId: string,
    recordId: number,
    cells: Record<string, unknown>,
  ) => Promise<PublicRecord | null>;
  action: (elementId: string, recordId?: number) => Promise<{ ok: true; deleted?: boolean }>;
  /** Where a record's attachment opens from, through the element that shows it. */
  fileUrl: (elementId: string, recordId: number, fileId: string, variant?: string) => string;
};

export function createApi(endpoint: string, takeToken?: () => string | null): AppApi {
  const post = <T,>(elementId: string, op: string, json: unknown) =>
    request<T>(`${endpoint}/elements/${encodeURIComponent(elementId)}/${op}`, {
      method: "POST",
      json,
    });
  const proof = () => {
    const token = takeToken?.();
    return token ? { turnstileToken: token } : {};
  };
  return {
    query: (elementId, body = {}) => post<ElementData>(elementId, "query", body),
    async submit(elementId, answers, honeypot) {
      try {
        return await post<SubmitResult>(elementId, "submit", {
          answers,
          ...(honeypot ? { website: honeypot } : {}),
          ...proof(),
        });
      } catch (e) {
        const errors = (e as ApiError).details as { errors?: Record<string, string> } | undefined;
        if (e instanceof ApiError && errors?.errors) return { ok: false, errors: errors.errors };
        return {
          ok: false,
          errors: { _form: (e as Error).message || "Your response could not be sent. Try again." },
        };
      }
    },
    async update(elementId, recordId, cells) {
      const res = await post<{ record: PublicRecord | null }>(elementId, "update", {
        recordId,
        cells,
        ...proof(),
      });
      return res.record;
    },
    action: (elementId, recordId) =>
      post(elementId, "action", { ...(recordId ? { recordId } : {}), ...proof() }),
    fileUrl: (elementId, recordId, fileId, variant) =>
      `${endpoint}/elements/${encodeURIComponent(elementId)}/files/${fileId}?r=${recordId}${
        variant ? `&v=${variant}` : ""
      }`,
  };
}

export type Runtime = {
  api: AppApi;
  app: Pick<PublicApp, "can" | "pages" | "ownOnly">;
  /** Bumped when data may have changed, so every element reads again. */
  version: number;
  refresh: () => void;
  goToPage: (pageId: string) => void;
  openRecord: (pageId: string, recordId: number, how: "panel" | "page") => void;
  /** Leaves the record that is open (after it was deleted). */
  closeRecord: () => void;
  /** In the builder: say what an unfinished element still needs, and show every button. */
  building: boolean;
};

const RuntimeContext = createContext<Runtime | null>(null);
export const RuntimeProvider = RuntimeContext.Provider;
const useRuntime = () => {
  const value = useContext(RuntimeContext);
  if (!value) throw new Error("App elements need a runtime");
  return value;
};

type PageState = {
  page: PublicPage;
  /** The record a record page was opened for. */
  recordId: number | null;
  controls: Record<string, unknown>;
  setControl: (elementId: string, value: unknown) => void;
  selected: Record<string, number | null>;
  select: (elementId: string, recordId: number | null) => void;
};

const PageContext = createContext<PageState | null>(null);
const usePage = () => {
  const value = useContext(PageContext);
  if (!value) throw new Error("App elements need a page");
  return value;
};

/** Holds what a page's elements share: filter values, list selections, the page's record. */
export function PageScope({
  page,
  recordId = null,
  children,
}: { page: PublicPage; recordId?: number | null; children: React.ReactNode }) {
  const [controls, setControls] = useState<Record<string, unknown>>({});
  const [selected, setSelected] = useState<Record<string, number | null>>({});
  const value = useMemo<PageState>(
    () => ({
      page,
      recordId,
      controls,
      setControl: (id, v) =>
        setControls((c) => {
          const next = { ...c };
          if (v === null || v === undefined || v === "") delete next[id];
          else next[id] = v;
          return next;
        }),
      selected,
      select: (id, recordId) => setSelected((s) => ({ ...s, [id]: recordId })),
    }),
    [page, recordId, controls, selected],
  );
  return <PageContext.Provider value={value}>{children}</PageContext.Provider>;
}

/** The values of the page's filter controls that apply to an element's table. */
function useControls(el: PublicElement): Record<string, unknown> | undefined {
  const { page, controls } = usePage();
  return useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const other of page.elements)
      if (other.type === "filter" && other.tableId && other.tableId === el.tableId)
        if (controls[other.id] !== undefined) out[other.id] = controls[other.id];
    return Object.keys(out).length ? out : undefined;
  }, [page, controls, el.tableId]);
}

/** The record a detail or button works on: its list's selection, or the page's record. */
function useRecordId(el: PublicElement): number | null {
  const { recordId, selected } = usePage();
  if (el.source === PAGE_RECORD) return recordId;
  return el.source ? (selected[el.source] ?? null) : null;
}

function useElementData(el: PublicElement, body: ElementQuery, enabled = true) {
  const { api, version, building } = useRuntime();
  const [data, setData] = useState<ElementData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const key = JSON.stringify(body);
  useEffect(() => {
    if (!enabled) {
      setData(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    api
      .query(el.id, body)
      .then((res) => {
        if (!live) return;
        setData(res);
        setError(null);
      })
      .catch((e: Error) => {
        if (!live) return;
        // While building, an element just added is not saved yet; the next save reads again.
        if (
          building &&
          e instanceof ApiError &&
          e.status === 404 &&
          /part of the app/.test(e.message)
        )
          return;
        setError(e.message || "Could not load this");
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [api, el.id, key, enabled, version, building]);
  return { data, error, loading };
}

const Hint = ({ text }: { text: string }) => (
  <div className="flex h-full min-h-[72px] items-center justify-center px-4 text-center text-[13px] text-[var(--text-tertiary)] [text-wrap:balance]">
    {text}
  </div>
);

const Problem = ({ text }: { text: string }) => (
  <p role="alert" className="px-3 py-2 text-[13px] leading-[18px] text-[var(--danger-text)]">
    {text}
  </p>
);

// ---------------------------------------------------------------- numbers and charts

function NumberElement({ el }: { el: PublicElement }) {
  const controls = useControls(el);
  const { data, error } = useElementData(el, { controls });
  const value = data?.kind === "points" ? (data.points[0]?.value ?? 0) : 0;
  const field = el.value ? asBaseField(el.value) : null;
  const symbol = field?.config.symbol ?? "$";
  const text =
    el.format === "currency"
      ? formatNumberValue(
          { ...(field ?? asBaseField(BLANK)), type: "currency", config: { symbol, precision: 0 } },
          value,
        )
      : el.format === "percent"
        ? `${Math.round(value * 100)}%`
        : field && el.fn !== "count"
          ? formatNumberValue(field.type === "rating" ? { ...field, type: "number" } : field, value)
          : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  // Large totals read better compact than cut off.
  const shown =
    Math.abs(value) >= 1_000_000 && el.w <= 4
      ? el.format === "currency"
        ? `${symbol}${compactNumber(value)}`
        : compactNumber(value)
      : text;
  return (
    <div className="flex h-full flex-col justify-center px-4 py-3">
      <div className="truncate text-[13px] text-[var(--text-secondary)]">
        {el.title || el.tableName || "Records"}
      </div>
      {data ? (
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
        <div className="mt-1 line-clamp-2 text-[12px] text-[var(--danger-text)]">{error}</div>
      ) : null}
    </div>
  );
}

const BLANK: PublicField = { id: "", name: "", type: "number", config: {} };

function pointLabel(field: PublicField, key: unknown): { label: string; color?: string } {
  if (key === null || key === undefined || key === "") return { label: "Empty" };
  if (field.type === "single_select" || field.type === "multi_select") {
    const o = field.config.options?.find((x) => x.id === key);
    return o ? { label: o.name, color: `var(--color-text-${o.color})` } : { label: String(key) };
  }
  if (field.type === "checkbox") return { label: Number(key) ? "Checked" : "Unchecked" };
  if (field.type === "date" || field.type === "created_time" || field.type === "modified_time")
    return {
      label: formatDateValue(
        { ...asBaseField(field), config: { ...field.config, includeTime: false } },
        String(key),
      ),
    };
  return { label: String(key) };
}

function ChartElement({ el }: { el: PublicElement }) {
  const controls = useControls(el);
  const { data, error } = useElementData(el, { controls });
  const group = el.group!;
  const series = el.chart === "line" || el.chart === "area";
  const bucket = el.bucket ?? null;
  const points = data?.kind === "points" ? data.points : null;
  // A trend line has no place for records without a value; bars and slices keep them.
  const shown = (points ?? [])
    .filter((p) => !series || (p.key !== null && p.key !== ""))
    .map((p) => {
      if (bucket) return { label: bucketLabel(String(p.key), bucket), value: p.value };
      const l = pointLabel(group, p.key);
      return { label: l.label, value: p.value, color: l.color };
    });
  const measure =
    !el.fn || el.fn === "count" || !el.value
      ? el.tableName || "Records"
      : `${{ sum: "Total", avg: "Average", min: "Lowest", max: "Highest" }[el.fn]} ${el.value.name.toLowerCase()}`;
  const per = DATE_BUCKETS.find((b) => b.value === bucket)?.per;
  return (
    <div className="flex h-full flex-col px-3 pb-2 pt-3">
      <div className="mb-2 truncate text-[13px] font-medium">
        {el.title ||
          (bucket
            ? el.cumulative
              ? `Cumulative ${measure.toLowerCase()} by ${bucket}`
              : `${measure} ${per}`
            : `${measure} by ${group.name.toLowerCase()}`)}
      </div>
      <div className="min-h-0 flex-1">
        {error ? (
          <Problem text={error} />
        ) : points ? (
          <Chart kind={el.chart ?? "bar"} points={shown} />
        ) : (
          <Skeleton className="h-full w-full" radius={8} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- lists

function useNarrow(limit: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setNarrow(node.clientWidth < limit);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [limit]);
  return { ref, narrow };
}

function useOpenRecord(el: PublicElement) {
  const runtime = useRuntime();
  const page = usePage();
  if (el.open === "none") return null;
  return (recordId: number) => {
    if ((el.open === "panel" || el.open === "page") && el.targetPageId)
      runtime.openRecord(el.targetPageId, recordId, el.open);
    else page.select(el.id, page.selected[el.id] === recordId ? null : recordId);
  };
}

/** Builds the address of a record's attachment as the given element serves it. */
function useFileUrl(elementId: string, recordId: number) {
  const { api } = useRuntime();
  return useCallback(
    (fileId: string, variant?: string) => api.fileUrl(elementId, recordId, fileId, variant),
    [api, elementId, recordId],
  );
}

const blank = (v: unknown) =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

/** A record in a list: a row of columns, or on a narrow list its name over what it holds. */
function ListRow({
  elementId,
  narrow,
  title,
  columns,
  record,
}: {
  elementId: string;
  narrow: boolean;
  title: string;
  columns: PublicField[];
  record: PublicRecord;
}) {
  const fileUrl = useFileUrl(elementId, record.id);
  if (!narrow)
    return (
      <>
        <span className="truncate font-medium">{title}</span>
        {columns.map((f) => (
          <span key={f.id} className="flex min-w-0 items-center overflow-hidden">
            <ValueView field={f} value={record.cells[f.id]} fileUrl={fileUrl} fileLinks={false} />
          </span>
        ))}
      </>
    );
  const filled = columns.filter((f) => !blank(record.cells[f.id]));
  return (
    <>
      <span className="block truncate font-medium">{title}</span>
      {filled.length ? (
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--text-secondary)]">
          {filled.map((f) => (
            <span key={f.id} className="flex min-w-0 max-w-full items-center">
              <ValueView field={f} value={record.cells[f.id]} fileUrl={fileUrl} fileLinks={false} />
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
}

function KanbanCard({ el, record }: { el: PublicElement; record: PublicRecord }) {
  const fileUrl = useFileUrl(el.id, record.id);
  return (
    <>
      <span className="block font-medium [overflow-wrap:anywhere]">
        {valueText(el.primary, el.primary ? record.cells[el.primary.id] : null) || "Untitled"}
      </span>
      {(el.fields ?? [])
        .filter((f) => !blank(record.cells[f.id]))
        .map((f) => (
          <span key={f.id} className="mt-1 flex min-w-0 text-[12px]">
            <ValueView field={f} value={record.cells[f.id]} fileUrl={fileUrl} fileLinks={false} />
          </span>
        ))}
    </>
  );
}

/** "deals" for 14 of Deals, "deal" for one; a name that is not a plural is left alone. */
function countNoun(tableName: string | undefined, total: number): string {
  const name = (tableName ?? "records").trim();
  const lower = /^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name;
  return total === 1 ? singular(lower) : lower;
}

function ListElement({ el }: { el: PublicElement }) {
  const page = usePage();
  const controls = useControls(el);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<ElementQuery["sort"]>(null);
  const [offset, setOffset] = useState(0);
  const { ref, narrow } = useNarrow(520);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const controlsKey = JSON.stringify(controls ?? null);
  // A new search, sort or filter starts again from the first page.
  useEffect(() => setOffset(0), [search, sort, controlsKey]);
  const { data, error, loading } = useElementData(el, {
    controls,
    ...(search ? { search } : {}),
    ...(sort ? { sort } : {}),
    ...(offset ? { offset } : {}),
  });
  const open = useOpenRecord(el);
  const result = data?.kind === "records" ? data : null;
  const columns = el.fields ?? [];
  const primary = el.primary ?? null;
  const selected = page.selected[el.id];
  const size = result?.pageSize ?? el.pageSize ?? 25;
  const total = result?.total ?? 0;
  const toggleSort = (fieldId: string) =>
    setSort((s) =>
      s?.fieldId !== fieldId
        ? { fieldId, dir: "asc" }
        : s.dir === "asc"
          ? { fieldId, dir: "desc" }
          : null,
    );
  const template = `minmax(140px,2fr) repeat(${columns.length}, minmax(96px,1fr))`;
  const heading = (field: PublicField, first = false) => {
    const active = sort?.fieldId === field.id;
    const label = (
      <>
        <span className="truncate">{field.name}</span>
        {active ? (
          sort!.dir === "asc" ? (
            <ArrowUp size={12} aria-hidden className="shrink-0" />
          ) : (
            <ArrowDown size={12} aria-hidden className="shrink-0" />
          )
        ) : null}
      </>
    );
    return el.sortable ? (
      <button
        key={field.id}
        type="button"
        onClick={() => toggleSort(field.id)}
        aria-label={`Sort by ${field.name}`}
        className={cn(
          "easel-hover flex h-8 min-w-0 items-center gap-1 text-left hover:text-[var(--text-primary)]",
          active && "text-[var(--text-primary)]",
          first && "font-medium",
        )}
      >
        {label}
      </button>
    ) : (
      <span key={field.id} className="flex h-8 min-w-0 items-center gap-1">
        {label}
      </span>
    );
  };
  return (
    <div ref={ref} className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        {/* Untitled, the header counts what is listed ("14 deals") instead of repeating the
            table's name under a page that usually carries it already. */}
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-[14px] font-medium">
            {el.title ||
              (result
                ? `${total.toLocaleString()} ${countNoun(el.tableName, total)}`
                : el.tableName)}
          </span>
          {result && el.title ? (
            <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
              {total.toLocaleString()}
            </span>
          ) : null}
        </div>
        {el.searchable ? (
          <label className="relative ml-auto flex w-full min-w-0 items-center sm:w-[220px]">
            <Search
              size={14}
              aria-hidden
              className="pointer-events-none absolute left-2 text-[var(--text-tertiary)]"
            />
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Search"
              aria-label={`Search ${el.title || el.tableName || "records"}`}
              className="h-7 pl-7 pr-7"
            />
            {typed ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setTyped("")}
                className="easel-hover absolute right-1 flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X size={12} aria-hidden />
              </button>
            ) : null}
          </label>
        ) : null}
      </div>
      {!narrow && (primary || columns.length) ? (
        <div
          className="grid shrink-0 items-center gap-3 border-t border-[var(--border)] px-3 text-[12px] text-[var(--text-secondary)]"
          style={{ gridTemplateColumns: template }}
        >
          {primary ? heading(primary, true) : <span />}
          {columns.map((f) => heading(f))}
        </div>
      ) : null}
      <div
        className={cn(
          "easel-scroll min-h-0 flex-1 overflow-auto transition-opacity",
          loading && result && "opacity-60",
        )}
      >
        {error ? <Problem text={error} /> : null}
        {!result && !error
          ? Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="flex h-[40px] items-center border-t border-[var(--border)] px-3"
              >
                <Skeleton className="h-[12px] w-[40%]" />
              </div>
            ))
          : null}
        {result?.records.map((r) => {
          const body = (
            <ListRow
              key="row"
              elementId={el.id}
              narrow={narrow}
              title={valueText(primary, primary ? r.cells[primary.id] : null) || "Untitled"}
              columns={columns}
              record={r}
            />
          );
          const rowClass = cn(
            "w-full border-t border-[var(--border)] px-3 text-left text-[14px]",
            narrow ? "block py-2.5" : "grid min-h-[40px] items-center gap-3 py-1.5",
            selected === r.id && "bg-[var(--accent-bg)]",
          );
          const style = narrow ? undefined : { gridTemplateColumns: template };
          return open ? (
            <button
              key={r.id}
              type="button"
              aria-pressed={el.open === "select" ? selected === r.id : undefined}
              onClick={() => open(r.id)}
              className={cn(
                rowClass,
                "easel-hover",
                selected !== r.id && "hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
              )}
              style={style}
            >
              {body}
            </button>
          ) : (
            <div key={r.id} className={rowClass} style={style}>
              {body}
            </div>
          );
        })}
        {result && !result.records.length ? (
          <EmptyState
            compact
            className="border-t border-[var(--border)]"
            title={search ? `Nothing matches “${search}”` : "Nothing here yet"}
            description={
              search
                ? "Try a different search."
                : controls
                  ? "Nothing matches the filters on this page."
                  : undefined
            }
          />
        ) : null}
      </div>
      {result && total > size ? (
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-[var(--border)] px-3 text-[12px] text-[var(--text-secondary)]">
          <span className="tabular-nums">
            {(offset + 1).toLocaleString()}–{Math.min(offset + size, total).toLocaleString()} of{" "}
            {total.toLocaleString()}
          </span>
          <span className="flex items-center gap-1">
            <Button
              size="icon"
              variant="subtle"
              aria-label="Previous page"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - size))}
            >
              <ChevronLeft size={16} aria-hidden />
            </Button>
            <Button
              size="icon"
              variant="subtle"
              aria-label="Next page"
              disabled={offset + size >= total}
              onClick={() => setOffset(offset + size)}
            >
              <ChevronRight size={16} aria-hidden />
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}

function KanbanElement({ el }: { el: PublicElement }) {
  const page = usePage();
  const controls = useControls(el);
  const { data, error } = useElementData(el, { controls });
  const open = useOpenRecord(el);
  const stack = el.stack!;
  const records = data?.kind === "records" ? data.records : null;
  const columns = [
    ...(stack.config.options ?? []).map((o) => ({ key: o.id as string | null, o })),
    { key: null, o: undefined },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      {el.title ? (
        <div className="truncate px-3 pt-3 text-[14px] font-medium">{el.title}</div>
      ) : null}
      {error ? <Problem text={error} /> : null}
      <div className="easel-scroll flex min-h-0 flex-1 gap-2 overflow-x-auto p-2">
        {columns.map(({ key, o }) => {
          const list = (records ?? []).filter((r) => (r.cells[stack.id] ?? null) === key);
          if (!o && !list.length) return null;
          return (
            <div
              key={key ?? "none"}
              className="flex w-[232px] shrink-0 flex-col rounded-[6px] bg-[var(--bg-sidebar)] p-1.5"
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
                {list.map((r) => {
                  const chosen = page.selected[el.id] === r.id;
                  const card = <KanbanCard key="card" el={el} record={r} />;
                  const cardClass = cn(
                    "rounded-[6px] bg-[var(--bg-primary)] px-2 py-1.5 text-left text-[13px]",
                    chosen ? "shadow-[0_0_0_2px_var(--accent)]" : "shadow-[var(--shadow-card)]",
                  );
                  return open ? (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => open(r.id)}
                      className={cn(
                        cardClass,
                        "easel-hover",
                        !chosen && "hover:shadow-[var(--shadow-card-hover)]",
                      )}
                    >
                      {card}
                    </button>
                  ) : (
                    <div key={r.id} className={cardClass}>
                      {card}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one record

function DetailElement({ el }: { el: PublicElement }) {
  const runtime = useRuntime();
  const { toast } = useToast();
  const recordId = useRecordId(el);
  const { data, error } = useElementData(el, recordId ? { recordId } : {}, recordId !== null);
  const [saved, setSaved] = useState<PublicRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const loaded = data?.kind === "record" ? data.record : null;
  const fileUrl = useFileUrl(el.id, recordId ?? 0);
  // What was just saved shows at once; the next read replaces it.
  const record = saved && saved.id === recordId ? saved : loaded;
  useEffect(() => {
    setSaved(null);
  }, [loaded]);
  useEffect(() => {
    setEditing(false);
    setErrors({});
  }, [recordId]);

  if (recordId === null)
    return (
      <Hint
        text={
          el.source === PAGE_RECORD
            ? "Open a record from a list to see it here"
            : "Select a record to see it here"
        }
      />
    );
  if (error)
    return (
      <Problem text={error === "Record not found" ? "This record is no longer here." : error} />
    );
  if (!record)
    return (
      <div className="p-5">
        <Skeleton className="mb-4 h-6 w-1/2" />
        <Skeleton className="mb-2 h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    );
  const primary = el.primary ?? null;
  const fields = el.fields ?? [];
  const editable = new Set(runtime.app.can.edit ? (el.editable ?? []) : []);
  const editableFields = [...(primary ? [primary] : []), ...fields].filter((f) =>
    editable.has(f.id),
  );
  const title = valueText(primary, primary ? record.cells[primary.id] : null) || "Untitled";
  const start = () => {
    setDraft(Object.fromEntries(editableFields.map((f) => [f.id, record.cells[f.id] ?? null])));
    setErrors({});
    setEditing(true);
  };
  const save = async () => {
    const changed: Record<string, unknown> = {};
    for (const f of editableFields)
      if (JSON.stringify(draft[f.id] ?? null) !== JSON.stringify(record.cells[f.id] ?? null))
        changed[f.id] = draft[f.id] ?? null;
    if (!Object.keys(changed).length) return setEditing(false);
    setBusy(true);
    try {
      const next = await runtime.api.update(el.id, record.id, changed);
      if (next) setSaved(next);
      setEditing(false);
      runtime.refresh();
      toast("Saved", { tone: "success" });
    } catch (e) {
      const fieldId = ((e as ApiError).details as { fieldId?: string } | undefined)?.fieldId;
      const message = (e as Error).message || "Could not save";
      if (fieldId) {
        const name = editableFields.find((f) => f.id === fieldId)?.name;
        setErrors({ [fieldId]: name ? message.replace(`${name}: `, "") : message });
      } else setErrors({ _form: message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="easel-fade-up flex h-full min-h-0 flex-col">
      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mb-4 flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {el.title ? (
              <div className="mb-0.5 truncate text-[12px] font-medium text-[var(--text-tertiary)]">
                {el.title}
              </div>
            ) : null}
            {editing && primary && editable.has(primary.id) ? (
              <Question
                compact
                q={asQuestion(primary)}
                value={draft[primary.id]}
                error={errors[primary.id]}
                onChange={(v) => setDraft((d) => ({ ...d, [primary.id]: v }))}
              />
            ) : (
              <h3 className="text-[20px] font-semibold leading-[26px] tracking-[-0.01em] [overflow-wrap:anywhere] [text-wrap:balance]">
                {title}
              </h3>
            )}
          </div>
          {editableFields.length && !editing ? (
            <Button size="sm" variant="outline" onClick={start} className="shrink-0">
              <Pencil size={14} aria-hidden /> Edit
            </Button>
          ) : null}
        </div>
        <div className="flex flex-col gap-3">
          {fields.map((f) =>
            editing && editable.has(f.id) ? (
              <Question
                key={f.id}
                compact
                q={asQuestion(f)}
                value={draft[f.id]}
                error={errors[f.id]}
                onChange={(v) => setDraft((d) => ({ ...d, [f.id]: v }))}
              />
            ) : (
              <div
                key={f.id}
                className="grid grid-cols-1 gap-x-3 gap-y-0.5 text-[14px] sm:grid-cols-[minmax(96px,160px)_1fr]"
              >
                <span className="truncate text-[13px] leading-[22px] text-[var(--text-secondary)]">
                  {f.name}
                </span>
                <div className="flex min-h-[22px] min-w-0 items-center">
                  <ValueView field={f} value={record.cells[f.id]} wrap fileUrl={fileUrl} />
                </div>
              </div>
            ),
          )}
        </div>
        {errors._form ? (
          <p role="alert" className="mt-3 text-[13px] text-[var(--danger-text)]">
            {errors._form}
          </p>
        ) : null}
      </div>
      {editing ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
          <Button variant="subtle" onClick={() => setEditing(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy}>
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- controls

const controlBox = "h-8 w-full shadow-[inset_0_0_0_1px_var(--border-strong)]";

function FilterElement({ el }: { el: PublicElement }) {
  const page = usePage();
  const field = el.filter!;
  const current = page.controls[el.id];
  const set = (value: unknown) => page.setControl(el.id, value);
  let control: React.ReactNode;
  if (field.type === "single_select" || field.type === "multi_select")
    control = (
      <Select
        value={(Array.isArray(current) ? (current[0] as string) : (current as string)) ?? "__all"}
        onValueChange={(v) => set(v === "__all" ? null : field.type === "multi_select" ? [v] : v)}
        options={[
          { value: "__all", label: "All" },
          ...(field.config.options ?? []).map((o) => ({ value: o.id, label: o.name })),
        ]}
        aria-label={el.title || field.name}
        className={controlBox}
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
        aria-label={el.title || field.name}
        className={controlBox}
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
        aria-label={el.title || field.name}
        className={controlBox}
      />
    );
  else control = <TextFilter label={el.title || field.name} value={current} onChange={set} />;
  return (
    <div className="flex h-full flex-col justify-end gap-1 px-1 pb-1">
      <span className="truncate text-[12px] font-medium text-[var(--text-secondary)]">
        {el.title || field.name}
      </span>
      {control}
    </div>
  );
}

/** Typing filters after a pause, so each keystroke is not a request. */
function TextFilter({
  label,
  value,
  onChange,
}: { label: string; value: unknown; onChange: (v: unknown) => void }) {
  const [typed, setTyped] = useState(typeof value === "string" ? value : "");
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    const timer = setTimeout(() => latest.current(typed.trim() || null), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  return (
    <Input
      placeholder="Type to filter"
      aria-label={label}
      value={typed}
      onChange={(e) => setTyped(e.target.value)}
      className="h-8"
    />
  );
}

function ButtonElement({ el }: { el: PublicElement }) {
  const runtime = useRuntime();
  const page = usePage();
  const { toast } = useToast();
  const confirm = useConfirm();
  const recordId = useRecordId(el);
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const action = el.action!;
  const { can } = runtime.app;
  const writes =
    action.kind === "update" || action.kind === "delete" || action.kind === "automation";
  // A button a visitor may not press is left out rather than shown dead.
  if (!runtime.building && ((writes && !can.edit) || (action.kind === "form" && !can.submit)))
    return null;
  const needsRecord =
    action.kind === "update" ||
    action.kind === "delete" ||
    (action.kind === "automation" && action.record);
  const waiting = needsRecord && recordId === null;
  const style = { background: chipVar(el.color ?? "blue") };
  const className = "h-9 max-w-full px-4";
  // A button placed against the right edge of the page hugs that edge.
  // Sits on the bottom edge of its cell, level with a filter control placed beside it.
  const row = cn(
    "flex h-full items-end px-1 pb-1",
    // (not in a side panel, where everything is one column and buttons line up on the left)
    el.x > 0 && el.x + el.w >= GRID_COLUMNS && "md:group-data-[stacked=false]/grid:justify-end",
  );
  const label = <span className="truncate">{el.label}</span>;

  if (action.kind === "url")
    return (
      <div className={row}>
        <Button asChild className={className} style={style}>
          <a href={action.url} target="_blank" rel="noreferrer noopener">
            {label}
            <ExternalLink size={14} aria-hidden className="shrink-0" />
          </a>
        </Button>
      </div>
    );

  const press = async () => {
    if (action.kind === "page") return runtime.goToPage(action.pageId);
    if (action.kind === "form") return setFormOpen(true);
    const ask =
      action.kind === "delete"
        ? {
            title: el.confirm || "Delete this record?",
            description: "This cannot be undone.",
            confirmLabel: "Delete",
          }
        : el.confirm
          ? { title: el.confirm, confirmLabel: el.label ?? "Continue", destructive: false }
          : null;
    if (ask && !(await confirm(ask))) return;
    setBusy(true);
    try {
      const res = await runtime.api.action(el.id, recordId ?? undefined);
      toast(
        el.done ||
          (action.kind === "delete"
            ? "Deleted"
            : action.kind === "automation"
              ? `${el.label} started`
              : "Updated"),
        { tone: "success" },
      );
      if (res.deleted) {
        if (el.source === PAGE_RECORD) runtime.closeRecord();
        else if (el.source) page.select(el.source, null);
      }
      runtime.refresh();
      // An automation runs after the press; look again once it has had a moment to finish.
      if (action.kind === "automation") setTimeout(runtime.refresh, 3000);
    } catch (e) {
      toast((e as Error).message || "That did not work", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={row}>
      <Button
        loading={busy}
        disabled={waiting}
        title={waiting ? "Select a record first" : undefined}
        className={className}
        style={style}
        onClick={() => void press()}
      >
        {label}
      </Button>
      {action.kind === "form" && el.form ? (
        <Dialog open={formOpen} onOpenChange={setFormOpen}>
          <DialogContent maxWidth={640} aria-describedby={undefined}>
            <DialogPrimitive.Title className="sr-only">
              {el.form.title || el.label}
            </DialogPrimitive.Title>
            <div className="easel-scroll max-h-[85dvh] overflow-y-auto">
              <AppForm el={el} />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function AppForm({ el }: { el: PublicElement }) {
  const runtime = useRuntime();
  const [honeypot, setHoneypot] = useState("");
  if (!runtime.app.can.submit && !runtime.building)
    return <Hint text="You can look around this app, but not add to it." />;
  return (
    <FormRenderer
      embedded
      hideTitle={el.type === "form" && !!el.hideTitle}
      form={el.form!}
      onSubmit={async (answers) => {
        const res = await runtime.api.submit(el.id, answers, honeypot);
        if (res.ok) runtime.refresh();
        return res;
      }}
      footer={
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden
          name="website"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
          className="absolute -left-[9999px] h-px w-px opacity-0"
        />
      }
    />
  );
}

/** One element of a page. */
export function ElementBody({ el }: { el: PublicElement }) {
  const { building } = useRuntime();
  if (el.type === "heading")
    return (
      <h2
        className={cn(
          "flex h-full items-end px-1 pb-1 text-[20px] font-semibold leading-[26px]",
          !el.text && "text-[var(--text-tertiary)]",
        )}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {el.text || (building ? "Heading" : "")}
        </span>
      </h2>
    );
  if (el.type === "text")
    return (
      <p
        className={cn(
          "whitespace-pre-wrap px-1 py-1 text-[14px] leading-[22px] [overflow-wrap:anywhere]",
          el.text ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]",
        )}
      >
        {el.text || (building ? "Text" : "")}
      </p>
    );
  if (el.type === "divider")
    return (
      <div className="flex h-full min-h-3 items-center px-1">
        <div className="h-px w-full bg-[var(--border)]" />
      </div>
    );
  // Something not set up yet says what it needs while building, and is simply absent after.
  if (el.hint) return building ? <Hint text={el.hint} /> : null;
  switch (el.type) {
    case "number":
      return <NumberElement el={el} />;
    case "chart":
      return <ChartElement el={el} />;
    case "list":
      return <ListElement el={el} />;
    case "kanban":
      return <KanbanElement el={el} />;
    case "detail":
      return <DetailElement el={el} />;
    case "filter":
      return <FilterElement el={el} />;
    case "button":
      return <ButtonElement el={el} />;
    case "form":
      return <AppForm el={el} />;
  }
}

/** Elements drawn as cards; the rest sit straight on the page. */
export const CARD_TYPES = new Set(["number", "chart", "list", "kanban", "detail", "form"]);
/** On a wide screen these keep exactly the height the builder gave them. */
const FIXED_HEIGHT = new Set([
  "number",
  "chart",
  "kanban",
  "button",
  "filter",
  "heading",
  "divider",
]);
/** These are at least that tall and grow with what they hold. */
const GROWS = new Set(["detail", "form", "text"]);

export const GRID_ROW = 44;
export const GRID_GAP = 12;

/**
 * A page as visitors see it: the builder's 12-column grid on a wide screen, one column in
 * reading order on a narrow one (or always, inside a side panel).
 */
export function PageGrid({ page, stacked = false }: { page: PublicPage; stacked?: boolean }) {
  const { building } = useRuntime();
  const elements = page.elements.filter((el) => building || !el.hint);
  if (!elements.length) return <EmptyState compact title="This page is empty" className="py-16" />;
  return (
    <div
      data-stacked={stacked}
      className={cn("group/grid flex flex-col gap-3", !stacked && "md:grid md:grid-cols-12")}
      style={{ gridAutoRows: `minmax(${GRID_ROW}px, auto)` }}
    >
      {elements.map((el) => {
        const height = el.h * GRID_ROW + (el.h - 1) * GRID_GAP;
        return (
          <section
            key={el.id}
            data-app-element={el.type}
            className={cn(
              "min-w-0",
              CARD_TYPES.has(el.type) &&
                "overflow-hidden rounded-[8px] bg-[var(--bg-primary)] shadow-[0_0_0_1px_var(--border)]",
              // In one column a chart or kanban needs a height of its own; a list is as tall
              // as its rows, up to most of the screen.
              (el.type === "chart" || el.type === "kanban") && "h-[320px]",
              // A flex column, so a list taller than its limit scrolls inside its card.
              el.type === "list" && "flex max-h-[80dvh] flex-col",
              !stacked && FIXED_HEIGHT.has(el.type) && "md:h-[var(--h)]",
              !stacked && GROWS.has(el.type) && "md:min-h-[var(--h)]",
              !stacked && el.type === "list" && "md:max-h-[var(--h)] md:self-start",
            )}
            style={
              {
                "--h": `${height}px`,
                gridColumn: `${Math.min(el.x, GRID_COLUMNS - 1) + 1} / span ${el.w}`,
                gridRow: `${el.y + 1} / span ${el.h}`,
              } as React.CSSProperties
            }
          >
            <ElementBody el={el} />
          </section>
        );
      })}
    </div>
  );
}

/** A callback that stays the same while always calling the latest function given. */
export function useStable<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(((...args: never[]) => ref.current(...args)) as T, []);
}
