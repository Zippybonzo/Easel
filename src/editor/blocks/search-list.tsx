"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet } from "@/lib/fetcher";
import { Search } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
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
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const request = useRef(0);
  const skip = useRef(new Set<string>());
  skip.current = new Set(exclude ?? []);

  const search = useMemo(
    () =>
      debounce((q: string, id: number) => {
        const done = (list: SearchTarget[], error = false) => {
          if (id !== request.current) return;
          setResults(skip.current.size ? list.filter((t) => !skip.current.has(t.id)) : list);
          setActive(0);
          setFailed(error);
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
            .catch(() => done([], true));
          return;
        }
        apiGet<{ hits: { pageId: string; title: string; icon: any; kind: "page" | "database" }[] }>(
          `/api/search?q=${encodeURIComponent(q)}&types=${kind}&titleOnly=1&limit=20`,
        )
          .then((r) =>
            done(r.hits.map((h) => ({ id: h.pageId, title: h.title, icon: h.icon, kind: h.kind }))),
          )
          .catch(() => done([], true));
      }, 180),
    [kind],
  );

  useEffect(() => {
    setLoading(true);
    search(query, ++request.current);
  }, [query, search]);

  const empty = loading
    ? "Searching…"
    : failed
      ? "Couldn’t load results. Check your connection and try again."
      : query.trim()
        ? `No ${kind === "database" ? "databases" : "pages"} found`
        : `No recent ${kind === "database" ? "databases" : "pages"}`;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-2 py-1.5">
        <Search size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
        <Input
          autoFocus={autoFocus}
          placeholder={
            placeholder ?? (kind === "database" ? "Search for a database…" : "Search for a page…")
          }
          aria-label={kind === "database" ? "Search databases" : "Search pages"}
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
      <div className="easel-scroll max-h-[280px] overflow-y-auto p-1" role="listbox">
        {!query.trim() && results.length ? (
          <div className="px-2 pb-1 pt-1 text-[12px] font-medium text-[var(--text-tertiary)]">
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
                "easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[var(--text-primary)]",
                index === active && "bg-[var(--bg-hover)]",
              )}
              onMouseEnter={() => setActive(index)}
              onClick={() => onSelect(r)}
            >
              <PageIcon icon={r.icon} size={16} kind={r.kind} />
              <span className="min-w-0 flex-1 truncate text-[14px]">{r.title || "Untitled"}</span>
            </button>
          ))
        ) : (
          <div className="px-2 py-3 text-center text-[13px] text-[var(--text-tertiary)] [text-wrap:pretty]">
            {empty}
          </div>
        )}
      </div>
    </div>
  );
}
