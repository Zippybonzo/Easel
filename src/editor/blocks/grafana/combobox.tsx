"use client";

import { cn } from "@/lib/cn";
import { fuzzyFilter } from "@/lib/fuzzy";
import { ChevronDown, Loader2, Search } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";

export type ComboItem = {
  value: string;
  label?: string;
  /** A short tag on the right, such as a metric's type. */
  detail?: string;
  /** A line of help under the name. */
  description?: string;
  /** Items with a group are listed under a heading, in the order the groups first appear. */
  group?: string;
};

type Row = { kind: "group"; label: string } | { kind: "item"; item: ComboItem; index: number };

const TYPE_TONES: Record<string, string> = {
  counter: "bg-[var(--color-bg-blue)] text-[var(--color-text-blue)]",
  gauge: "bg-[var(--color-bg-green)] text-[var(--color-text-green)]",
  histogram: "bg-[var(--color-bg-purple)] text-[var(--color-text-purple)]",
  summary: "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]",
};

/**
 * A searchable picker for long lists: metric names, label values, operations. It loads its
 * items when it opens and keeps only the rows on screen in the DOM, so thousands of metrics
 * scroll smoothly. The popover is modal: inside the chart editor's dialog, a non-modal popover
 * is outside the dialog's scroll lock and the wheel would never reach the list.
 */
export function Combobox({
  value,
  onChange,
  load,
  placeholder,
  searchPlaceholder = "Search…",
  allowCustom,
  className,
  triggerLabel,
  width = 360,
  disabled,
  empty = "Nothing found",
  icon,
  trigger,
  countNoun,
  align = "start",
}: {
  value: string;
  onChange: (next: string) => void;
  load: () => Promise<ComboItem[]> | ComboItem[];
  placeholder: string;
  searchPlaceholder?: string;
  allowCustom?: boolean;
  className?: string;
  triggerLabel?: string;
  width?: number;
  disabled?: boolean;
  empty?: string;
  icon?: ReactNode;
  /** A trigger of the caller's own, in place of the default field-like button. */
  trigger?: ReactNode;
  /** "metrics" shows "1,204 metrics" under the search. */
  countNoun?: string;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ComboItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const scroller = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const loader = useRef(load);
  loader.current = load;

  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(null);
    setError(null);
    setQuery("");
    setActive(0);
    Promise.resolve(loader.current()).then(
      (next) => live && setItems(next),
      (e) => live && setError((e as Error).message || "Couldn’t load the list"),
    );
    return () => {
      live = false;
    };
  }, [open]);

  const filtered = useMemo(() => {
    if (!items) return [];
    return fuzzyFilter(items, query, (i) => [i.value, i.label ?? "", i.description ?? ""]);
  }, [items, query]);

  const custom =
    allowCustom && query.trim() && !filtered.some((i) => i.value === query.trim())
      ? query.trim()
      : null;
  // The typed text goes last, so Enter takes the best real match, like Grafana's pickers.
  const options: ComboItem[] = custom
    ? [...filtered, { value: custom, detail: "Use as typed" }]
    : filtered;

  // Headings only while browsing; a search ranks across groups.
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let group: string | undefined;
    options.forEach((item, index) => {
      if (!query && item.group && item.group !== group) {
        group = item.group;
        out.push({ kind: "group", label: item.group });
      }
      out.push({ kind: "item", item, index });
    });
    return out;
  }, [options, query]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => {
      const row = rows[i];
      if (row?.kind === "group") return 28;
      return row?.item.description ? 46 : 30;
    },
    overscan: 8,
  });

  useEffect(() => {
    const rowIndex = rows.findIndex((r) => r.kind === "item" && r.index === active);
    if (rowIndex >= 0) virtualizer.scrollToIndex(rowIndex, { align: "auto" });
  }, [active, rows, virtualizer]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild disabled={disabled}>
        {trigger ?? (
          <button
            type="button"
            aria-label={triggerLabel}
            className={cn(
              "easel-hover flex h-8 min-w-0 items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] px-2 text-left text-[13px] shadow-[inset_0_0_0_1px_var(--border)] outline-none hover:shadow-[inset_0_0_0_1px_var(--border-strong)] focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50 data-[state=open]:shadow-[var(--shadow-focus)]",
              className,
            )}
          >
            {icon}
            <span
              className={cn(
                "min-w-0 flex-1 truncate font-mono",
                !value && "font-sans text-[var(--text-tertiary)]",
              )}
            >
              {value || placeholder}
            </span>
            <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        className="flex flex-col overflow-hidden p-0"
        style={{ width }}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-2.5">
          <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            data-bare
            autoFocus
            value={query}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            role="combobox"
            aria-controls={listId}
            aria-expanded
            aria-autocomplete="list"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(options.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "PageDown") {
                e.preventDefault();
                setActive((a) => Math.min(options.length - 1, a + 10));
              } else if (e.key === "PageUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 10));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const item = options[active];
                if (item) pick(item.value);
              }
            }}
            className="h-10 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
          {!items && !error ? (
            <Loader2 size={14} className="easel-spin shrink-0 text-[var(--text-tertiary)]" />
          ) : countNoun && items ? (
            <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-tertiary)]">
              {query ? `${filtered.length.toLocaleString()} of ` : ""}
              {items.length.toLocaleString()} {countNoun}
            </span>
          ) : null}
        </div>
        {error ? (
          <div className="px-3 py-3 text-[13px] text-[var(--danger)]">{error}</div>
        ) : items && !options.length ? (
          <div className="px-3 py-3 text-[13px] text-[var(--text-tertiary)]">{empty}</div>
        ) : !items ? (
          <div className="flex flex-col gap-1.5 p-2" aria-hidden>
            {Array.from({ length: 6 }, (_, i) => (
              <span
                key={i}
                className="easel-skeleton h-5 rounded-[6px]"
                style={{ width: `${85 - i * 7}%` }}
              />
            ))}
          </div>
        ) : (
          <div
            ref={scroller}
            id={listId}
            role="listbox"
            className="easel-scroll max-h-[min(360px,50vh)] overflow-y-auto overscroll-contain p-1"
          >
            <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((v) => {
                const row = rows[v.index]!;
                if (row.kind === "group")
                  return (
                    <div
                      key={`g-${row.label}`}
                      className="absolute inset-x-0 flex items-end px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-tertiary)]"
                      style={{ top: v.start, height: v.size }}
                    >
                      {row.label}
                    </div>
                  );
                const { item, index } = row;
                const selected = item.value === value;
                return (
                  <button
                    key={`${item.value}-${index}`}
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    onMouseMove={() => index !== active && setActive(index)}
                    onClick={() => pick(item.value)}
                    className={cn(
                      "absolute inset-x-0 flex min-w-0 flex-col justify-center rounded-[6px] px-2 text-left",
                      index === active && "bg-[var(--bg-hover)]",
                    )}
                    style={{ top: v.start, height: v.size }}
                  >
                    <span className="flex w-full min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate font-mono text-[13px]",
                          selected && "font-semibold text-[var(--accent)]",
                        )}
                      >
                        {item.label ?? item.value}
                      </span>
                      {item.detail ? (
                        <span
                          className={cn(
                            "shrink-0 rounded-[4px] px-1.5 text-[11px] leading-[18px]",
                            TYPE_TONES[item.detail] ?? "text-[var(--text-tertiary)]",
                          )}
                        >
                          {item.detail}
                        </span>
                      ) : null}
                    </span>
                    {item.description ? (
                      <span className="truncate text-[12px] leading-4 text-[var(--text-secondary)]">
                        {item.description}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
