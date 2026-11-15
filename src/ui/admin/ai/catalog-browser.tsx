"use client";

import { formatContext, formatTokenPrice } from "@/ai/models";
import type { AiCatalog, AiCatalogModel, AiModelRef } from "@/ai/types";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/time";
import { ProviderGlyph } from "@/ui/ai";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ArrowDown, ArrowUp, Check, RefreshCw, Search, TriangleAlert, X } from "@/ui/icons";
import { Checkbox, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  forwardRef,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CapabilityBadges, FreeBadge } from "./badges";
import {
  CONTEXT_STEPS,
  type CatalogFilters,
  NO_FILTERS,
  PRICE_BANDS,
  type PriceBand,
  SORTS,
  type SortKey,
  activeFilterCount,
  applyFilters,
  formatDollars,
  imageCost,
  indexCatalog,
  makersOf,
  priceRangeLine,
  sortResults,
  summariseSelection,
} from "./catalog-logic";
import { ModelDetails } from "./model-details";
import type { CatalogState } from "./use-catalog";

/** The most models one grant or default set can hold. Matches the server's schema. */
export const MAX_SELECTED = 60;

const ROW_HEIGHT = 56;

export type CatalogSelection = {
  ids: string[];
  onChange: (ids: string[]) => void;
  /** Snapshots of selected models that are no longer in the catalog. */
  retired?: AiModelRef[];
};

/**
 * The model catalog browser: search, filters and sorting over the whole OpenRouter list,
 * entirely in memory, with a details view and, when `selection` is given, ticking and a tray.
 */
export function CatalogBrowser({
  state,
  selection,
  className,
  onRefreshed,
}: {
  state: CatalogState;
  selection?: CatalogSelection;
  className?: string;
  onRefreshed?: (catalog: AiCatalog | null) => void;
}) {
  const { catalog, loading, error, reload } = state;
  if (error && !catalog)
    return (
      <div className={cn("flex items-center justify-center", className)}>
        <EmptyState
          icon={<TriangleAlert size={16} />}
          title="Could not load the model list"
          description={error}
          action={
            <Button variant="outline" onClick={reload}>
              Try again
            </Button>
          }
        />
      </div>
    );
  if (loading || !catalog) return <BrowserSkeleton className={className} />;
  return (
    <Loaded
      state={state}
      catalog={catalog}
      selection={selection}
      className={className}
      onRefreshed={onRefreshed}
    />
  );
}

function BrowserSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col", className)} aria-busy="true" aria-label="Loading models">
      <div className="flex items-center gap-2 px-4 pt-4">
        <Skeleton className="h-9 flex-1 rounded-[10px]" />
        <Skeleton className="h-9 w-[92px] rounded-[10px]" />
      </div>
      <div className="flex gap-2 px-4 py-3">
        {[56, 64, 64, 88, 88, 104].map((w, i) => (
          <Skeleton key={i} className="h-7 rounded-[8px]" style={{ width: w }} />
        ))}
      </div>
      <div className="flex-1 overflow-hidden">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="flex h-14 items-center gap-3 px-4">
            <Skeleton className="h-7 w-7 rounded-[8px]" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3" style={{ width: `${30 + ((i * 13) % 30)}%` }} />
              <Skeleton className="h-2.5" style={{ width: `${40 + ((i * 7) % 25)}%` }} />
            </div>
            <Skeleton className="hidden h-3 w-[160px] sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

function Loaded({
  state,
  catalog,
  selection,
  className,
  onRefreshed,
}: {
  state: CatalogState;
  catalog: AiCatalog;
  selection?: CatalogSelection;
  className?: string;
  onRefreshed?: (catalog: AiCatalog | null) => void;
}) {
  const { toast } = useToast();
  const [filters, setFilters] = useState<CatalogFilters>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey>("relevance");
  const [openId, setOpenId] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => indexCatalog(catalog.models), [catalog.models]);
  const byId = useMemo(() => new Map(catalog.models.map((m) => [m.id, m])), [catalog.models]);
  const makers = useMemo(() => makersOf(catalog.models), [catalog.models]);
  const totals = useMemo(
    () => ({
      free: catalog.models.filter((m) => m.free).length,
      tools: catalog.models.filter((m) => m.tools).length,
      vision: catalog.models.filter((m) => m.vision).length,
      imageOut: catalog.models.filter((m) => m.imageOut).length,
      reasoning: catalog.models.filter((m) => m.reasoning).length,
      structured: catalog.models.filter((m) => m.structured).length,
    }),
    [catalog.models],
  );

  const selectedIds = selection?.ids;
  const selectedSet = useMemo(() => new Set(selectedIds ?? []), [selectedIds]);
  const deferredQuery = useDeferredValue(filters.query);
  const results = useMemo(() => {
    const found = applyFilters(rows, { ...filters, query: deferredQuery }, selectedSet);
    return sortResults(found, sort, !!deferredQuery.trim());
    // selectedSet only matters for the "selected only" filter, so a tick does not re-sort the list
    // unless that filter is on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filters, deferredQuery, sort, filters.selectedOnly ? selectedSet : null]);

  const patch = useCallback((next: Partial<CatalogFilters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setActive(0);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const virtual = useVirtualizer({
    count: results.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  useEffect(() => {
    if (results.length)
      virtual.scrollToIndex(Math.min(active, results.length - 1), { align: "auto" });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const atLimit = (selection?.ids.length ?? 0) >= MAX_SELECTED;
  const toggle = useCallback(
    (id: string) => {
      if (!selection) return;
      if (selectedSet.has(id)) selection.onChange(selection.ids.filter((x) => x !== id));
      else if (selection.ids.length < MAX_SELECTED) selection.onChange([...selection.ids, id]);
      else toast(`A workspace can have up to ${MAX_SELECTED} models.`, { tone: "error" });
    },
    [selection, selectedSet, toast],
  );

  const onListKey = (event: React.KeyboardEvent) => {
    if (!results.length) return;
    const last = results.length - 1;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 400) / ROW_HEIGHT) - 1);
    const move = (to: number) => {
      event.preventDefault();
      setActive(Math.max(0, Math.min(last, to)));
    };
    switch (event.key) {
      case "ArrowDown":
        return move(active + 1);
      case "ArrowUp":
        if (active === 0) {
          event.preventDefault();
          searchRef.current?.focus();
          return;
        }
        return move(active - 1);
      case "PageDown":
        return move(active + page);
      case "PageUp":
        return move(active - page);
      case "Home":
        return move(0);
      case "End":
        return move(last);
      case "Enter": {
        event.preventDefault();
        const hit = results[active];
        if (hit) setOpenId(hit.model.id);
        return;
      }
      case " ": {
        const hit = results[active];
        if (hit && selection) {
          event.preventDefault();
          toggle(hit.model.id);
        }
        return;
      }
    }
  };

  const open = openId ? (byId.get(openId) ?? null) : null;

  // Escape closes the details first. The dialog around the browser checks for the marker below
  // and lets this one through instead of closing itself.
  useEffect(() => {
    if (!openId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenId(null);
      listRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openId]);
  const count = activeFilterCount(filters) + (filters.query.trim() ? 1 : 0);

  const selectedModels = useMemo(
    () => (selectedIds ?? []).map((id) => byId.get(id)).filter((m): m is AiCatalogModel => !!m),
    [selectedIds, byId],
  );

  const refresh = async () => {
    const message = await state.refresh();
    if (message) toast(message, { tone: "error" });
    else toast("Model list updated");
    onRefreshed?.(null);
  };

  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      <div className="flex min-h-0 flex-1">
        {/* The list side. Its own width, not the dialog's, decides which columns show. */}
        <div className="@container flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 px-4 pt-3">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-[var(--bg-input)] px-3 shadow-[inset_0_0_0_1px_var(--border-strong)] transition-shadow focus-within:shadow-[var(--shadow-focus)]">
              <Search size={15} className="shrink-0 text-[var(--text-tertiary)]" />
              <input
                ref={searchRef}
                data-bare
                value={filters.query}
                onChange={(e) => patch({ query: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    listRef.current?.focus();
                  } else if (e.key === "Enter" && results[0]) {
                    e.preventDefault();
                    setOpenId(results[Math.min(active, results.length - 1)]!.model.id);
                  } else if (e.key === "Escape" && filters.query) {
                    e.preventDefault();
                    e.stopPropagation();
                    patch({ query: "" });
                  }
                }}
                placeholder="Search by name, maker or what it does"
                aria-label="Search models"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
              />
              {filters.query ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    patch({ query: "" });
                    searchRef.current?.focus();
                  }}
                  className="easel-hover -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                >
                  <X size={14} />
                </button>
              ) : null}
            </label>
            <Tooltip
              label="Fetch the latest list from OpenRouter"
              description={`Last fetched ${relativeTime(catalog.fetchedAt)}`}
            >
              <Button
                variant="outline"
                onClick={refresh}
                loading={state.refreshing}
                aria-label="Refresh the model list"
              >
                {state.refreshing ? null : <RefreshCw size={14} />}
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            </Tooltip>
          </div>

          {/* Filters: a row that scrolls sideways on a phone */}
          <div
            role="group"
            aria-label="Filters"
            className="easel-scroll flex items-center gap-1.5 overflow-x-auto px-4 py-2.5 [scrollbar-width:none]"
          >
            <FilterChip
              on={filters.free}
              onClick={() => patch({ free: !filters.free })}
              count={totals.free}
            >
              Free
            </FilterChip>
            <Tooltip
              label="Can use tools"
              description="Easel Agent and custom agents can only run on models that can."
            >
              <FilterChip
                on={filters.tools}
                onClick={() => patch({ tools: !filters.tools })}
                count={totals.tools}
              >
                Tools
              </FilterChip>
            </Tooltip>
            <FilterChip
              on={filters.vision}
              onClick={() => patch({ vision: !filters.vision })}
              count={totals.vision}
            >
              Vision
            </FilterChip>
            <FilterChip
              on={filters.imageOut}
              onClick={() => patch({ imageOut: !filters.imageOut })}
              count={totals.imageOut}
            >
              Image output
            </FilterChip>
            <FilterChip
              on={filters.reasoning}
              onClick={() => patch({ reasoning: !filters.reasoning })}
              count={totals.reasoning}
            >
              Reasoning
            </FilterChip>
            <FilterChip
              on={filters.structured}
              onClick={() => patch({ structured: !filters.structured })}
              count={totals.structured}
            >
              Structured
            </FilterChip>
            <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border)]" />
            <Select
              aria-label="Context size"
              value={String(filters.minContext)}
              onValueChange={(v) => patch({ minContext: Number(v) })}
              options={CONTEXT_STEPS.map((s) => ({ value: String(s.value), label: s.label }))}
              className={selectChip(filters.minContext > 0)}
            />
            <Select
              aria-label="Price"
              value={filters.price}
              onValueChange={(v) => patch({ price: v as PriceBand })}
              options={PRICE_BANDS.map((b) => ({ value: b.value, label: b.label }))}
              className={selectChip(filters.price !== "any")}
            />
            <MakerFilter
              makers={makers}
              value={filters.makers}
              onChange={(m) => patch({ makers: m })}
            />
            {selection ? (
              <FilterChip
                on={filters.selectedOnly}
                onClick={() => patch({ selectedOnly: !filters.selectedOnly })}
                count={selection.ids.length}
              >
                Selected
              </FilterChip>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-3 px-4 pb-2 text-[12px] text-[var(--text-tertiary)]">
            <span aria-live="polite" className="tabular-nums">
              {results.length === catalog.models.length
                ? `${catalog.models.length.toLocaleString("en-US")} models`
                : `${results.length.toLocaleString("en-US")} of ${catalog.models.length.toLocaleString("en-US")} models`}
              <span className="hidden sm:inline">
                {" · "}updated {relativeTime(catalog.fetchedAt)}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {count ? (
                <button
                  type="button"
                  onClick={() => patch({ ...NO_FILTERS })}
                  className="easel-hover rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
                >
                  Clear filters
                </button>
              ) : null}
              <Select
                aria-label="Sort by"
                value={sort}
                onValueChange={(v) => {
                  setSort(v as SortKey);
                  setActive(0);
                  scrollRef.current?.scrollTo({ top: 0 });
                }}
                options={SORTS.filter(
                  // With nothing typed there is nothing to match: the default order is newest.
                  (s) => s.value !== "newest" || !!filters.query.trim() || sort === "newest",
                ).map((s) => ({
                  value: s.value,
                  label: s.value === "relevance" && !filters.query.trim() ? "Newest" : s.label,
                }))}
                className="h-6 text-[12px] text-[var(--text-secondary)]"
              />
            </span>
          </div>

          <ColumnHead sort={sort} setSort={setSort} selectable={!!selection} />

          <div
            ref={listRef}
            role="listbox"
            tabIndex={0}
            aria-label="Models"
            aria-multiselectable={selection ? true : undefined}
            aria-activedescendant={
              results[active] ? `model-${results[active]!.model.id}` : undefined
            }
            onKeyDown={onListKey}
            className="group/list relative min-h-0 flex-1 outline-none"
          >
            <div
              ref={scrollRef}
              className="easel-scroll absolute inset-0 overflow-y-auto overscroll-contain"
            >
              {results.length ? (
                <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
                  {virtual.getVirtualItems().map((item) => {
                    const { model } = results[item.index]!;
                    return (
                      <div
                        key={model.id}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: item.size,
                          transform: `translateY(${item.start}px)`,
                        }}
                      >
                        <ModelRow
                          model={model}
                          selectable={!!selection}
                          selected={selectedSet.has(model.id)}
                          active={item.index === active}
                          opened={openId === model.id}
                          onOpen={() => {
                            setActive(item.index);
                            setOpenId(model.id);
                          }}
                          onToggle={() => toggle(model.id)}
                          blocked={atLimit && !selectedSet.has(model.id)}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={<Search size={16} />}
                  title={
                    filters.query.trim()
                      ? `No models match “${filters.query.trim()}”`
                      : "No models match these filters"
                  }
                  description={
                    count > 1 || (count === 1 && !filters.query.trim())
                      ? "Try removing a filter."
                      : "Try a shorter word, or the maker's name."
                  }
                  action={
                    count ? (
                      <Button variant="outline" onClick={() => patch({ ...NO_FILTERS })}>
                        Clear filters
                      </Button>
                    ) : undefined
                  }
                />
              )}
            </div>
          </div>
        </div>

        {/* The details side: beside the list on a wide screen, over it on a narrow one */}
        {open ? (
          <div
            data-catalog-details=""
            className={cn(
              "easel-fade absolute inset-0 z-10 flex min-h-0 flex-col bg-[var(--bg-primary)]",
              "lg:static lg:inset-auto lg:z-auto lg:w-[392px] lg:shrink-0 lg:border-l lg:border-[var(--border)]",
            )}
          >
            <ModelDetails
              key={open.id}
              model={open}
              className="min-h-0 flex-1"
              onClose={() => {
                setOpenId(null);
                listRef.current?.focus();
              }}
              selection={
                selection
                  ? { selected: selectedSet.has(open.id), onToggle: () => toggle(open.id), atLimit }
                  : undefined
              }
            />
          </div>
        ) : null}
      </div>

      {selection ? (
        <SelectionTray
          selection={selection}
          models={selectedModels}
          visible={results.map((r) => r.model)}
          all={catalog.models}
          atLimit={atLimit}
          onOpen={setOpenId}
        />
      ) : null}
    </div>
  );
}

const selectChip = (on: boolean) =>
  cn(
    "h-7 shrink-0 whitespace-nowrap rounded-[8px] text-[13px] shadow-[inset_0_0_0_1px_var(--border)]",
    on && "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]",
  );

const FilterChip = forwardRef<
  HTMLButtonElement,
  {
    on: boolean;
    onClick?: () => void;
    count?: number;
    children: ReactNode;
  } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children">
>(({ on, onClick, count, children, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-pressed={on}
    onClick={onClick}
    {...rest}
    className={cn(
      "easel-hover easel-press flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-2 text-[13px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
      on
        ? "bg-[var(--accent-bg)] font-medium text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]"
        : "text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
    )}
  >
    {children}
    {count !== undefined ? (
      <span
        className={cn(
          "text-[11px] font-normal tabular-nums",
          on ? "text-[var(--accent)] opacity-80" : "text-[var(--text-tertiary)]",
        )}
      >
        {count}
      </span>
    ) : null}
  </button>
));
FilterChip.displayName = "FilterChip";

function MakerFilter({
  makers,
  value,
  onChange,
}: {
  makers: ReturnType<typeof makersOf>;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = q.trim()
    ? makers.filter((m) => `${m.name} ${m.provider}`.toLowerCase().includes(q.trim().toLowerCase()))
    : makers;
  const on = value.length > 0;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "easel-hover flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-2 text-[13px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
            on
              ? "bg-[var(--accent-bg)] font-medium text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]"
              : "text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
          )}
        >
          {on
            ? value.length === 1
              ? (makers.find((m) => m.provider === value[0])?.name ?? "1 maker")
              : `${value.length} makers`
            : "Maker"}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0" align="start">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            autoFocus
            data-bare
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a maker"
            aria-label="Find a maker"
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
        <div className="easel-scroll max-h-[300px] overflow-y-auto p-1">
          {shown.map((m) => {
            const checked = value.includes(m.provider);
            return (
              <button
                key={m.provider}
                type="button"
                role="menuitemcheckbox"
                aria-checked={checked}
                onClick={() =>
                  onChange(checked ? value.filter((x) => x !== m.provider) : [...value, m.provider])
                }
                className="easel-hover flex min-h-[32px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] outline-none hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]"
              >
                <ProviderGlyph provider={m.provider} name={m.name} size={20} />
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
                  {m.count}
                </span>
                <span className="flex w-4 justify-center">
                  {checked ? <Check size={14} className="text-[var(--accent)]" /> : null}
                </span>
              </button>
            );
          })}
          {!shown.length ? (
            <div className="px-3 py-5 text-center text-[13px] text-[var(--text-tertiary)]">
              No maker matches
            </div>
          ) : null}
        </div>
        {on ? (
          <div className="border-t border-[var(--border)] p-1">
            <button
              type="button"
              onClick={() => onChange([])}
              className="easel-hover flex h-8 w-full items-center rounded-[8px] px-2 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Clear makers
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** Column templates, by the width of the list itself (container queries, so the details pane counts). */
const GRID_BROWSE =
  "grid-cols-[minmax(0,1fr)] @[520px]:grid-cols-[minmax(0,1fr)_56px_72px_72px] @[800px]:grid-cols-[minmax(0,1fr)_minmax(0,230px)_56px_72px_72px]";

function ColumnHead({
  sort,
  setSort,
  selectable,
}: {
  sort: SortKey;
  setSort: (s: SortKey) => void;
  selectable: boolean;
}) {
  const head = (label: string, asc: SortKey, desc: SortKey | null, align: "left" | "right") => {
    const on = sort === asc || sort === desc;
    return (
      <button
        type="button"
        onClick={() => setSort(sort === asc && desc ? desc : asc)}
        className={cn(
          "easel-hover flex h-6 items-center gap-0.5 rounded-[6px] px-1 text-[12px] font-medium outline-none hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]",
          align === "right" && "ml-auto",
          on ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
        )}
      >
        {label}
        {on ? (
          sort === desc ? (
            <ArrowDown size={11} aria-hidden />
          ) : (
            <ArrowUp size={11} aria-hidden />
          )
        ) : null}
      </button>
    );
  };
  return (
    <div
      className={cn(
        "hidden grid-flow-col items-center gap-3 border-y border-[var(--border)] px-4 @[520px]:grid",
        GRID_BROWSE,
      )}
    >
      <div className={cn("flex items-center", selectable ? "pl-[68px]" : "pl-[36px]")}>
        {head("Model", "name", null, "left")}
      </div>
      <div className="hidden min-w-0 pl-1 text-[12px] font-medium text-[var(--text-tertiary)] @[800px]:block">
        Can do
      </div>
      <div>{head("Context", "context", null, "right")}</div>
      <div>{head("Input", "price-asc", "price-desc", "right")}</div>
      <div>
        <span className="block px-1 text-right text-[12px] font-medium text-[var(--text-tertiary)]">
          Output
        </span>
      </div>
    </div>
  );
}

function ModelRow({
  model,
  selectable,
  selected,
  active,
  opened,
  blocked,
  onOpen,
  onToggle,
}: {
  model: AiCatalogModel;
  selectable: boolean;
  selected: boolean;
  active: boolean;
  opened: boolean;
  blocked: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const perImage = model.imageOut && !model.completionPrice ? imageCost(model) : null;
  const priceIn = model.free ? "$0" : formatTokenPrice(model.promptPrice);
  const priceOut = model.free
    ? "$0"
    : perImage !== null
      ? `${formatDollars(perImage)}/img`
      : formatTokenPrice(model.completionPrice);
  return (
    <div
      id={`model-${model.id}`}
      role="option"
      aria-selected={selectable ? selected : opened}
      onClick={onOpen}
      className={cn(
        "group grid h-full cursor-pointer grid-flow-col items-center gap-3 px-4 transition-colors",
        GRID_BROWSE,
        selected && "bg-[var(--accent-bg)]",
        !selected && opened && "bg-[var(--bg-active)]",
        !selected && !opened && "hover:bg-[var(--bg-hover)]",
        active && "group-focus-within/list:shadow-[inset_0_0_0_1.5px_var(--accent)]",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {selectable ? (
          <span
            onClick={(e) => e.stopPropagation()}
            className="-m-2 flex h-9 w-9 shrink-0 items-center justify-center"
          >
            <Checkbox
              checked={selected}
              disabled={blocked}
              tabIndex={-1}
              onCheckedChange={onToggle}
              aria-label={`${selected ? "Remove" : "Add"} ${model.name}`}
            />
          </span>
        ) : null}
        <ProviderGlyph provider={model.provider} name={model.providerName} size={28} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-medium leading-[20px]" title={model.name}>
              {model.name}
            </span>
            <FreeBadge model={model} />
          </span>
          <span className="block truncate text-[12px] leading-[16px] text-[var(--text-tertiary)]">
            <span className="@[520px]:hidden">
              {formatContext(model.contextLength)}
              {model.free ? "" : ` · ${priceIn} in · ${priceOut} out`}
              {" · "}
              {model.providerName}
            </span>
            <span className="hidden @[520px]:inline">
              {model.providerName} · {model.id}
            </span>
          </span>
        </span>
      </div>
      <div className="hidden min-w-0 @[800px]:block">
        <CapabilityBadges model={model} />
      </div>
      <div className="hidden text-right text-[13px] tabular-nums text-[var(--text-secondary)] @[520px]:block">
        {formatContext(model.contextLength)}
      </div>
      <div
        className={cn(
          "hidden text-right text-[13px] tabular-nums @[520px]:block",
          model.free ? "text-[var(--text-quaternary)]" : "text-[var(--text-primary)]",
        )}
      >
        {priceIn}
      </div>
      <div
        className={cn(
          "hidden text-right text-[13px] tabular-nums @[520px]:block",
          model.free ? "text-[var(--text-quaternary)]" : "text-[var(--text-primary)]",
        )}
      >
        {priceOut}
      </div>
    </div>
  );
}

function SelectionTray({
  selection,
  models,
  visible,
  all,
  atLimit,
  onOpen,
}: {
  selection: CatalogSelection;
  models: AiCatalogModel[];
  visible: AiCatalogModel[];
  all: AiCatalogModel[];
  atLimit: boolean;
  onOpen: (id: string) => void;
}) {
  const summary = summariseSelection([...models, ...(selection.retired ?? [])]);
  const [expanded, setExpanded] = useState(false);
  const room = MAX_SELECTED - selection.ids.length;
  const chosen = new Set(selection.ids);
  const freeToAdd = all.filter((m) => m.free && !chosen.has(m.id));
  const shownToAdd = visible.filter((m) => !chosen.has(m.id));
  const add = (list: AiCatalogModel[]) =>
    selection.onChange([...selection.ids, ...list.slice(0, Math.max(0, room)).map((m) => m.id)]);

  const warnings: { id: string; tone: "warn" | "note"; text: string }[] = [];
  if (!summary.count)
    warnings.push({
      id: "none",
      tone: "note",
      text: "Nothing selected yet. Tick the models to allow.",
    });
  else {
    if (!summary.tools)
      warnings.push({
        id: "tools",
        tone: "warn",
        text: "No selected model can use tools. Easel Agent and custom agents would have nothing to run on.",
      });
    if (!summary.image)
      warnings.push({
        id: "image",
        tone: "note",
        text: "No image model selected, so image generation will be off.",
      });
  }
  const retired = selection.retired ?? [];

  return (
    <div className="border-t border-[var(--border)] bg-[var(--bg-primary)]">
      {expanded && (models.length || retired.length) ? (
        <ul className="easel-scroll flex max-h-[92px] flex-wrap gap-1.5 overflow-y-auto px-4 pt-3">
          {models.map((m) => (
            <li key={m.id}>
              <span className="inline-flex h-6 max-w-[220px] items-center gap-1 rounded-[7px] bg-[var(--bg-hover)] pl-1 pr-0.5 text-[12px]">
                <ProviderGlyph provider={m.provider} name={m.providerName} size={16} />
                <button
                  type="button"
                  onClick={() => onOpen(m.id)}
                  className="min-w-0 truncate rounded-[4px] px-0.5 outline-none hover:underline focus-visible:shadow-[var(--shadow-focus)]"
                >
                  {m.name}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${m.name}`}
                  onClick={() => selection.onChange(selection.ids.filter((x) => x !== m.id))}
                  className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
                >
                  <X size={12} />
                </button>
              </span>
            </li>
          ))}
          {retired.map((m) => (
            <li key={m.id}>
              <span className="inline-flex h-6 max-w-[240px] items-center gap-1 rounded-[7px] bg-[var(--color-bg-orange)] pl-2 pr-0.5 text-[12px]">
                <span className="min-w-0 truncate">{m.name} (retired)</span>
                <button
                  type="button"
                  aria-label={`Remove ${m.name}`}
                  onClick={() => selection.onChange(selection.ids.filter((x) => x !== m.id))}
                  className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] hover:bg-[var(--bg-active)]"
                >
                  <X size={12} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          disabled={!summary.count}
          className="easel-hover -ml-1.5 min-w-0 rounded-[8px] px-1.5 py-0.5 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none"
        >
          <span className="block text-[14px] font-medium tabular-nums">
            {summary.count} selected
            <span className="font-normal text-[var(--text-tertiary)]">
              {" "}
              of {MAX_SELECTED}
              {summary.count ? (expanded ? " · hide" : " · review") : ""}
            </span>
          </span>
          {summary.count ? (
            <span className="block truncate text-[12px] text-[var(--text-secondary)]">
              {priceRangeLine(summary)}
              {summary.free && summary.free !== summary.count ? ` · ${summary.free} free` : ""}
            </span>
          ) : null}
        </button>
        <span className="ml-auto flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            variant="subtle"
            disabled={!freeToAdd.length || atLimit}
            onClick={() => add(freeToAdd)}
          >
            Add free models
          </Button>
          {shownToAdd.length > 0 && shownToAdd.length < all.length ? (
            <Button
              size="sm"
              variant="subtle"
              disabled={atLimit || shownToAdd.length > room}
              onClick={() => add(shownToAdd)}
              title={
                shownToAdd.length > room
                  ? `${shownToAdd.length} results do not fit in the ${room} places left`
                  : undefined
              }
            >
              Add {shownToAdd.length} shown
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="subtle"
            disabled={!summary.count}
            onClick={() => selection.onChange([])}
          >
            Clear
          </Button>
        </span>
      </div>
      {warnings.length ? (
        <ul className="space-y-1 px-4 pb-2.5">
          {warnings.map((w) => (
            <li
              key={w.id}
              className={cn(
                "flex items-start gap-1.5 text-[12px] leading-[17px]",
                w.tone === "warn" ? "text-[var(--danger-text)]" : "text-[var(--text-secondary)]",
              )}
            >
              {w.tone === "warn" ? (
                <TriangleAlert size={13} className="mt-[2px] shrink-0" aria-hidden />
              ) : null}
              {w.text}
            </li>
          ))}
        </ul>
      ) : null}
      {retired.length ? (
        <p className="px-4 pb-2.5 text-[12px] leading-[17px] text-[var(--text-secondary)]">
          {retired.length === 1 ? "1 model is" : `${retired.length} models are`} no longer in the
          OpenRouter list and will be dropped when you save.
        </p>
      ) : null}
    </div>
  );
}
