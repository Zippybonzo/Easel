"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet } from "@/lib/fetcher";
import { Input } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export type SearchTarget = { id: string; title: string; icon: any; kind: "page" | "database" };

type RecentRow = { id: string; title: string; icon_json: string | null; kind?: string };

const parseIcon = (raw: string | null) => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

export function SearchList({
  kind,
  placeholder,
  onSelect,
  autoFocus = true,
  exclude,
}: {
  kind: "page" | "database";
  placeholder?: string;
  onSelect: (target: SearchTarget) => void;
  autoFocus?: boolean;
  exclude?: string[];
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(0);
  const request = useRef(0);
  const skip = useRef(new Set<string>());
  skip.current = new Set(exclude ?? []);

  const search = useMemo(
    () =>
      debounce((q: string, id: number) => {
        const done = (list: SearchTarget[]) => {
          if (id !== request.current) return;
          setResults(skip.current.size ? list.filter((t) => !skip.current.has(t.id)) : list);
          setActive(0);
          setLoading(false);
        };
        if (!q.trim()) {
          apiGet<RecentRow[]>("/api/pages/recent")
            .then((rows) =>
              done(
                rows
                  .filter((r) => (kind === "database" ? r.kind === "database" : true))
                  .map((r) => ({
                    id: r.id,
                    title: r.title,
                    icon: parseIcon(r.icon_json),
                    kind: r.kind === "database" ? "database" : "page",
                  })),
              ),
            )
            .catch(() => done([]));
          return;
        }
        apiGet<{ hits: { pageId: string; title: string; icon: any; kind: "page" | "database" }[] }>(
          `/api/search?q=${encodeURIComponent(q)}&types=${kind}&titleOnly=1&limit=20`,
        )
          .then((r) =>
            done(r.hits.map((h) => ({ id: h.pageId, title: h.title, icon: h.icon, kind: h.kind }))),
          )
          .catch(() => done([]));
      }, 180),
    [kind],
  );

  useEffect(() => {
    setLoading(true);
    search(query, ++request.current);
  }, [query, search]);

  const empty = loading
    ? "Searching…"
    : query.trim()
      ? `No ${kind === "database" ? "databases" : "pages"} found`
      : `No recent ${kind === "database" ? "databases" : "pages"}`;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-2 py-1.5">
        <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        <Input
          autoFocus={autoFocus}
          placeholder={
            placeholder ?? (kind === "database" ? "Search for a database…" : "Search for a page…")
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && results[active]) {
              e.preventDefault();
              onSelect(results[active]!);
            }
          }}
          className="bg-transparent"
        />
      </div>
      <div className="easel-scroll max-h-[280px] overflow-y-auto p-1.5" role="listbox">
        {!query.trim() && results.length ? (
          <div className="px-1.5 pb-1 pt-0.5 text-[11px] font-medium text-[var(--text-tertiary)]">
            Recent
          </div>
        ) : null}
        {results.length ? (
          results.map((r, index) => (
            <button
              type="button"
              key={r.id}
              role="option"
              aria-selected={index === active}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-[8px] px-1.5 text-left hover:bg-[var(--bg-hover)]",
                index === active && "bg-[var(--bg-hover)]",
              )}
              onMouseEnter={() => setActive(index)}
              onClick={() => onSelect(r)}
            >
              <PageIcon icon={r.icon} size={16} kind={r.kind} />
              <span className="truncate text-[14px]">{r.title || "Untitled"}</span>
            </button>
          ))
        ) : (
          <div className="px-2 py-3 text-center text-[13px] text-[var(--text-tertiary)]">
            {empty}
          </div>
        )}
      </div>
    </div>
  );
}
