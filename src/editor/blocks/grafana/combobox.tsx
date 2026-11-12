"use client";

import { cn } from "@/lib/cn";
import { fuzzyFilter } from "@/lib/fuzzy";
import { ChevronDown, Loader2, Search } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

export type ComboItem = { value: string; label?: string; detail?: string; description?: string };

const LIMIT = 300;

/**
 * A searchable picker for long lists (metric names, label values). Items load when it opens,
 * and with `allowCustom` whatever was typed can be used as is.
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
}: {
  value: string;
  onChange: (next: string) => void;
  load: () => Promise<ComboItem[]>;
  placeholder: string;
  searchPlaceholder?: string;
  allowCustom?: boolean;
  className?: string;
  triggerLabel?: string;
  width?: number;
  disabled?: boolean;
  empty?: string;
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ComboItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement | null>(null);
  const loader = useRef(load);
  loader.current = load;

  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(null);
    setError(null);
    setQuery("");
    setActive(0);
    loader.current().then(
      (next) => live && setItems(next),
      (e) => live && setError((e as Error).message || "Couldn’t load the list"),
    );
    return () => {
      live = false;
    };
  }, [open]);

  const filtered = useMemo(() => {
    if (!items) return [];
    return fuzzyFilter(items, query, (i) => [i.value, i.label ?? ""]).slice(0, LIMIT);
  }, [items, query]);

  const custom =
    allowCustom && query.trim() && !filtered.some((i) => i.value === query.trim())
      ? query.trim()
      : null;
  // The typed text goes last, so Enter takes the best real match, like Grafana's pickers.
  const options: ComboItem[] = custom
    ? [...filtered, { value: custom, detail: "Use as typed" }]
    : filtered;

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={triggerLabel}
          className={cn(
            "easel-hover flex h-8 min-w-0 items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] px-2 text-left text-[13px] shadow-[inset_0_0_0_1px_var(--border)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50 data-[state=open]:shadow-[var(--shadow-focus)]",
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
      </PopoverTrigger>
      <PopoverContent
        className="flex flex-col p-0"
        style={{ width }}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-2.5">
          <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            autoFocus
            value={query}
            placeholder={searchPlaceholder}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(options.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const item = options[active];
                if (item) pick(item.value);
              }
            }}
            className="h-9 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
          {!items && !error ? (
            <Loader2 size={14} className="easel-spin shrink-0 text-[var(--text-tertiary)]" />
          ) : null}
        </div>
        <div ref={list} role="listbox" className="easel-scroll max-h-[320px] overflow-y-auto p-1">
          {error ? (
            <div className="px-2 py-3 text-[13px] text-[var(--danger)]">{error}</div>
          ) : items && !options.length ? (
            <div className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">{empty}</div>
          ) : (
            options.map((item, index) => (
              <button
                key={`${item.value}-${index}`}
                type="button"
                role="option"
                data-index={index}
                aria-selected={index === active}
                onMouseMove={() => setActive(index)}
                onClick={() => pick(item.value)}
                className={cn(
                  "flex w-full min-w-0 flex-col rounded-[8px] px-2 py-1 text-left",
                  index === active && "bg-[var(--bg-hover)]",
                )}
              >
                <span className="flex w-full min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]">
                    {item.label ?? item.value}
                  </span>
                  {item.detail ? (
                    <span className="shrink-0 text-[11px] text-[var(--text-tertiary)]">
                      {item.detail}
                    </span>
                  ) : null}
                </span>
                {item.description ? (
                  <span className="line-clamp-2 text-[12px] leading-4 text-[var(--text-secondary)]">
                    {item.description}
                  </span>
                ) : null}
              </button>
            ))
          )}
          {items && items.length > LIMIT && filtered.length === LIMIT ? (
            <div className="px-2 py-1.5 text-[12px] text-[var(--text-tertiary)]">
              Showing the first {LIMIT}. Type to narrow it down.
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
