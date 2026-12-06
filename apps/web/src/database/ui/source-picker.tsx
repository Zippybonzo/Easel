"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet } from "@/lib/fetcher";
import { ChevronLeft, Loader2, Search } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid } from "./layout-grid";
import type { LayoutId } from "./layout-meta";

export type PickedDatabase = {
  id: string;
  title: string;
  icon: any;
  path: { id: string; title: string }[];
  root: string | null;
};

export const breadcrumbOf = (db: Pick<PickedDatabase, "path" | "root">) =>
  [db.root, ...db.path.map((p) => p.title)].filter(Boolean).join(" / ");

export function SourcePicker({
  onSelect,
  title = "Select data source",
  placeholder = "Search for a data source…",
  exclude,
}: {
  onSelect: (db: PickedDatabase) => void;
  title?: string;
  placeholder?: string;
  exclude?: string[];
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickedDatabase[] | null>(null);
  const [active, setActive] = useState(0);
  const request = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const skip = useMemo(() => new Set(exclude ?? []), [exclude]);

  const search = useMemo(
    () =>
      debounce((q: string, id: number) => {
        apiGet<{ databases: PickedDatabase[] }>(
          `/api/databases?picker=1${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`,
        )
          .then((r) => {
            if (id !== request.current) return;
            setResults(r.databases);
            setActive(0);
          })
          .catch(() => id === request.current && setResults([]));
      }, 160),
    [],
  );

  useEffect(() => {
    search(query, ++request.current);
  }, [query, search]);

  const shown = (results ?? []).filter((r) => !skip.has(r.id));

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div className="flex flex-col">
      <div className="flex h-[34px] items-center px-3 pt-1 text-[12px] font-medium text-[var(--text-secondary)]">
        {title}
      </div>
      <div className="mx-2 mb-1 flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
        <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        <input
          autoFocus
          data-bare
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(shown.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && shown[active]) {
              e.preventDefault();
              onSelect(shown[active]!);
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
        />
        {results === null ? (
          <Loader2 size={14} className="easel-spin shrink-0 text-[var(--text-tertiary)]" />
        ) : null}
      </div>
      <div
        ref={listRef}
        role="listbox"
        aria-label="Data sources"
        className="easel-scroll max-h-[300px] overflow-y-auto overscroll-contain px-1 pb-1"
      >
        {shown.map((db, index) => {
          const crumb = breadcrumbOf(db);
          return (
            <button
              key={db.id}
              type="button"
              role="option"
              data-index={index}
              aria-selected={index === active}
              onMouseMove={() => setActive(index)}
              onClick={() => onSelect(db)}
              className={cn(
                "flex min-h-[42px] w-full items-center gap-2.5 rounded-[6px] px-2 py-1 text-left outline-none",
                index === active && "bg-[var(--bg-hover)]",
              )}
            >
              <PageIcon icon={db.icon} size={18} kind="database" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] leading-[20px] text-[var(--text-primary)]">
                  {db.title}
                </span>
                {crumb ? (
                  <span className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                    {crumb}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
        {results !== null && !shown.length ? (
          <div className="px-2 py-4 text-center text-[13px] text-[var(--text-secondary)]">
            {query.trim() ? `No data sources match “${query.trim()}”` : "No databases yet"}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function SourceThenLayout({
  onCreate,
  exclude,
  initial,
}: {
  onCreate: (db: PickedDatabase, layout: LayoutId) => Promise<void> | void;
  exclude?: string[];
  initial?: PickedDatabase | null;
}) {
  const [picked, setPicked] = useState<PickedDatabase | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  if (!picked) return <SourcePicker onSelect={setPicked} exclude={exclude} />;
  return (
    <div className="flex flex-col p-1.5">
      <div className="flex h-[34px] items-center gap-1 px-0.5">
        <button
          type="button"
          aria-label="Choose another data source"
          onClick={() => setPicked(null)}
          className="easel-hover easel-press flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
        >
          <ChevronLeft size={16} />
        </button>
        <PageIcon icon={picked.icon} size={16} kind="database" />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{picked.title}</span>
        {busy ? <Loader2 size={14} className="easel-spin text-[var(--text-tertiary)]" /> : null}
      </div>
      <div className="px-1.5 pb-1 pt-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
        Choose a layout
      </div>
      <LayoutGrid
        autoFocus
        disabled={() => busy}
        onSelect={async (layout) => {
          if (busy) return;
          setBusy(true);
          try {
            await onCreate(picked, layout);
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
