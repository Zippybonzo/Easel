"use client";

import { cn } from "@/lib/cn";
import { debounce } from "@/lib/debounce";
import { apiGet } from "@/lib/fetcher";
import { readStorage, writeStorage } from "@/lib/storage";
import { relativeTime } from "@/lib/time";
import type { SearchHit } from "@/server/search";
import { Loader2, Search } from "@/ui/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "../button";
import { EmptyState } from "../empty-state";
import { ErrorNotice } from "../error-boundary";
import { Input, Select } from "../inputs";
import { PageIcon } from "../page-icon";
import { crumbFor } from "../search/crumbs";
import { Highlight } from "../search/highlight";
import {
  EDITED_LABELS,
  SORT_LABELS,
  type SearchEdited,
  type SearchFilters,
  type SearchSort,
  type SearchType,
  activeFilterCount,
  searchApiParams,
  searchQueryString,
  withoutFilters,
} from "../search/search-params";
import { announceNavigation } from "./nav-intent";
import { PageContextMenu } from "./page-actions";

const PAGE_SIZE = 30;

/**
 * The last results list, "Show more" pages included, so Back from a result puts the whole list
 * (and with it your scroll position) back rather than only the first page.
 */
const CACHE_KEY = "easel-search-results";
const CACHE_MS = 15 * 60_000;
type Cached = { key: string; hits: SearchHit[]; nextOffset: number | null; at: number };

function readCache(key: string): Cached | null {
  try {
    const cached = JSON.parse(readStorage(CACHE_KEY, "session") ?? "null") as Cached | null;
    return cached && cached.key === key && Date.now() - cached.at < CACHE_MS ? cached : null;
  } catch {
    return null;
  }
}

const selectClass =
  "border border-[var(--border-strong)] data-[placeholder]:text-[var(--text-secondary)]";

export function SearchResults({
  initialFilters,
  initialHits,
  initialNextOffset,
  searchedAt: searchedAtIso,
  members,
  teamspaces,
}: {
  initialFilters: SearchFilters;
  initialHits: SearchHit[];
  initialNextOffset: number | null;
  /** When the server ran the first search. */
  searchedAt: string;
  members: { id: string; name: string }[];
  teamspaces: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [filters, setFilters] = useState(initialFilters);
  const [hits, setHits] = useState(initialHits);
  const [nextOffset, setNextOffset] = useState(initialNextOffset);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestRef = useRef(0);
  // "Edited in the past week" is measured from when the search began, so "Show more" pages
  // the same set of results rather than one whose edge has crept forward.
  const searchedAt = useRef(new Date(searchedAtIso));
  const listRef = useRef<HTMLDivElement | null>(null);
  // The server already answered the address you arrived with.
  const answered = useRef(searchQueryString(initialFilters));
  const teamspaceNames = useMemo(
    () => new Map(teamspaces.map((t) => [t.id, t.name])),
    [teamspaces],
  );
  const filterCount = activeFilterCount(filters);
  const query = filters.q.trim();

  // Back from a result: the list as you left it, extra pages and all. Before the first paint,
  // so the short list the server sent never flashes first.
  useLayoutEffect(() => {
    const cached = readCache(answered.current);
    if (cached && cached.hits.length > initialHits.length) {
      setHits(cached.hits);
      setNextOffset(cached.nextOffset);
    }
  }, []);

  useEffect(() => {
    if (!query) return;
    writeStorage(
      CACHE_KEY,
      JSON.stringify({
        key: searchQueryString(filters),
        hits,
        nextOffset,
        at: Date.now(),
      } satisfies Cached),
      "session",
    );
  }, [hits, nextOffset]);

  const run = useMemo(
    () =>
      debounce(async (active: SearchFilters, requestId: number) => {
        if (!active.q.trim()) {
          setHits([]);
          setNextOffset(null);
          setFailed(false);
          setLoading(false);
          return;
        }
        const params = searchApiParams(active, searchedAt.current, { limit: PAGE_SIZE });
        try {
          const res = await apiGet<{ hits: SearchHit[]; nextOffset: number | null }>(
            `/api/search?${params}`,
          );
          if (requestId !== requestRef.current) return;
          setHits(res.hits);
          setNextOffset(res.nextOffset);
          setFailed(false);
        } catch {
          if (requestId !== requestRef.current) return;
          setHits([]);
          setNextOffset(null);
          setFailed(true);
        } finally {
          if (requestId === requestRef.current) setLoading(false);
        }
      }, 200),
    [],
  );

  useEffect(() => () => run.cancel(), [run]);

  const start = useCallback(
    (active: SearchFilters) => {
      const requestId = ++requestRef.current;
      searchedAt.current = new Date();
      setLoading(!!active.q.trim());
      setLoadingMore(false);
      setFailed(false);
      run(active, requestId);
    },
    [run],
  );

  // The address follows the search (replacing, not adding, history entries), so Back from a
  // result, a reload or a copied link brings it back.
  useEffect(() => {
    const search = searchQueryString(filters);
    if (search !== location.search)
      history.replaceState(history.state, "", `${location.pathname}${search}`);
    if (search === answered.current) return;
    answered.current = search;
    start(filters);
  }, [filters, start]);

  // Enter while the results are still catching up with what you typed waits for them, then
  // opens the top one: never the stale list the last keystroke left behind.
  const openWhenReady = useRef(false);
  useEffect(() => {
    if (loading || !openWhenReady.current) return;
    openWhenReady.current = false;
    listRef.current?.querySelector<HTMLElement>("[data-result]")?.click();
  }, [loading, hits]);

  // The button that clears the filters goes away with them; the search field takes the focus.
  const clearFilters = () => {
    openWhenReady.current = false;
    setFilters(withoutFilters);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>("[data-search-field]")
        ?.focus({ preventScroll: true }),
    );
  };

  const update = (patch: Partial<SearchFilters>) => {
    openWhenReady.current = false;
    setFilters((f) => ({ ...f, ...patch }));
  };

  const showMore = async () => {
    if (nextOffset === null || loadingMore) return;
    const requestId = requestRef.current;
    const exact = hits.filter((h) => !h.similar);
    setLoadingMore(true);
    try {
      const params = searchApiParams(filters, searchedAt.current, {
        limit: PAGE_SIZE,
        offset: nextOffset,
      });
      const res = await apiGet<{ hits: SearchHit[]; nextOffset: number | null }>(
        `/api/search?${params}`,
      );
      if (requestId !== requestRef.current) return;
      const seen = new Set(hits.map((h) => h.pageId));
      const fresh = res.hits.filter((h) => !h.similar && !seen.has(h.pageId));
      setHits([...exact, ...fresh, ...hits.filter((h) => h.similar)]);
      setNextOffset(res.nextOffset);
      // Keyboard focus goes on to the first new result, as if the list had always been longer.
      if (fresh[0])
        requestAnimationFrame(() =>
          listRef.current
            ?.querySelector<HTMLElement>(`[data-result="${fresh[0]!.pageId}"]`)
            ?.focus({ preventScroll: false }),
        );
    } catch {
      // The button stays, so another click tries again.
    } finally {
      if (requestId === requestRef.current) setLoadingMore(false);
    }
  };

  const exact = hits.filter((h) => !h.similar);
  const similar = hits.filter((h) => h.similar);
  const countLabel = exact.length
    ? `${exact.length}${nextOffset !== null ? "+" : ""} ${exact.length === 1 && nextOffset === null ? "result" : "results"}`
    : similar.length
      ? `No exact matches for “${query}”`
      : "";

  // Up and Down walk the results from the search field and between them; Enter in the field
  // opens the first one.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const links = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-result]") ?? [])];
    const inField = e.target instanceof HTMLInputElement;
    if (e.key === "Enter" && inField && loading && query && !e.nativeEvent.isComposing) {
      e.preventDefault();
      openWhenReady.current = true;
      return;
    }
    if (!links.length) return;
    const at = links.indexOf(e.target as HTMLElement);
    if (e.key === "Enter" && inField && !e.nativeEvent.isComposing) {
      e.preventDefault();
      links[0]!.click();
    } else if (e.key === "ArrowDown" && (inField || at !== -1)) {
      e.preventDefault();
      links[inField ? 0 : Math.min(at + 1, links.length - 1)]!.focus();
    } else if (e.key === "ArrowUp" && at !== -1) {
      e.preventDefault();
      if (at === 0) document.querySelector<HTMLInputElement>("[data-search-field]")?.focus();
      else links[at - 1]!.focus();
    }
  };

  const renderHit = (hit: SearchHit) => {
    const crumb = crumbFor(
      hit.teamspaceId ? teamspaceNames.get(hit.teamspaceId) : undefined,
      hit.path,
    );
    return (
      <PageContextMenu
        key={hit.pageId}
        page={{ id: hit.pageId, title: hit.title, icon: hit.icon, kind: hit.kind }}
      >
        <Link
          href={`/${hit.pageId}`}
          prefetch={false}
          data-result={hit.pageId}
          onPointerEnter={() => router.prefetch(`/${hit.pageId}`)}
          onFocus={() => router.prefetch(`/${hit.pageId}`)}
          onNavigate={() =>
            announceNavigation({
              id: hit.pageId,
              title: hit.title,
              icon: hit.icon,
              kind: hit.kind,
            })
          }
          className="easel-hover flex gap-2.5 rounded-[8px] px-2 py-2 hover:bg-[var(--bg-hover)] focus-visible:outline-offset-[-2px] data-[state=open]:bg-[var(--bg-hover)]"
        >
          <span className="flex h-[22px] shrink-0 items-center">
            <PageIcon icon={hit.icon} size={18} kind={hit.kind} />
          </span>
          <span className="min-w-0 flex-1">
            <Highlight
              text={hit.title || "Untitled"}
              query={hit.similar ? "" : query}
              className="block truncate text-[14px] font-medium leading-[22px]"
            />
            {crumb ? (
              <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                {crumb}
              </span>
            ) : null}
            {hit.snippet ? (
              <span
                className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] text-[var(--text-secondary)] [&_mark]:rounded-[2px] [&_mark]:bg-[var(--search-highlight)] [&_mark]:text-[var(--text-primary)]"
                dangerouslySetInnerHTML={{ __html: hit.snippet }}
              />
            ) : null}
          </span>
          {hit.lastEditedAt ? (
            <span
              className="shrink-0 whitespace-nowrap text-[12px] leading-[22px] text-[var(--text-secondary)]"
              suppressHydrationWarning
            >
              {relativeTime(hit.lastEditedAt)}
            </span>
          ) : null}
        </Link>
      </PageContextMenu>
    );
  };

  return (
    <div onKeyDown={onKeyDown}>
      <div className="relative mb-3">
        <Search
          size={16}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
        />
        <Input
          autoFocus={!initialFilters.q}
          data-search-field
          enterKeyHint="search"
          className="h-10 pl-9 pr-9 text-[15px]"
          placeholder="Search pages and their content"
          aria-label="Search"
          value={filters.q}
          onChange={(e) => update({ q: e.target.value })}
        />
        {loading ? (
          <Loader2
            size={15}
            className="easel-spin absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
        ) : null}
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Select
          className={selectClass}
          aria-label="Teamspace"
          value={filters.teamspaceId}
          onValueChange={(teamspaceId) => update({ teamspaceId })}
          placeholder="In teamspace"
          options={[
            { value: "", label: "All teamspaces" },
            ...teamspaces.map((t) => ({ value: t.id, label: t.name })),
          ]}
        />
        <Select
          className={selectClass}
          aria-label="Created by"
          value={filters.createdBy}
          onValueChange={(createdBy) => update({ createdBy })}
          placeholder="Created by"
          options={[
            { value: "", label: "Anyone" },
            ...members.map((m) => ({ value: m.id, label: m.name })),
          ]}
        />
        <Select
          className={selectClass}
          aria-label="Type"
          value={filters.type}
          onValueChange={(type) => update({ type: type as SearchType })}
          placeholder="Type"
          options={[
            { value: "", label: "Pages and databases" },
            { value: "page", label: "Pages" },
            { value: "database", label: "Databases" },
          ]}
        />
        <Select
          className={selectClass}
          aria-label="Last edited"
          value={filters.edited}
          onValueChange={(edited) => update({ edited: edited as SearchEdited })}
          placeholder="Last edited"
          options={[
            { value: "", label: "Any time" },
            ...Object.entries(EDITED_LABELS).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Select
          className={selectClass}
          aria-label="Search in"
          value={filters.titleOnly ? "1" : "0"}
          onValueChange={(v) => update({ titleOnly: v === "1" })}
          options={[
            { value: "0", label: "Titles and content" },
            { value: "1", label: "Only titles" },
          ]}
        />
      </div>

      {/* Always mounted, so screen readers hear the first count and "no results" too. */}
      <p role="status" className="sr-only">
        {loading
          ? ""
          : countLabel ||
            (query && !failed
              ? `No pages match “${query}”${filterCount ? " with these filters" : ""}`
              : "")}
      </p>
      {hits.length ? (
        <div
          ref={listRef}
          className={cn(
            "flex flex-col transition-opacity duration-[var(--dur-hover)]",
            loading && "opacity-60",
          )}
          aria-busy={loading}
        >
          <div className="mb-1 flex min-h-7 items-center justify-between gap-3 pl-2">
            <p
              aria-hidden
              className="min-w-0 truncate text-[12px] tabular-nums text-[var(--text-secondary)]"
            >
              {countLabel}
            </p>
            {exact.length > 1 || filters.sort !== "relevance" ? (
              <Select
                className="h-6 shrink-0 text-[12px] text-[var(--text-secondary)]"
                aria-label="Sort"
                value={filters.sort}
                onValueChange={(sort) => update({ sort: sort as SearchSort })}
                options={Object.entries(SORT_LABELS).map(([value, label]) => ({
                  value,
                  label: `Sort: ${label}`,
                }))}
              />
            ) : null}
          </div>
          {exact.map(renderHit)}
          {nextOffset !== null && exact.length ? (
            <div className="px-2 pt-2">
              <Button variant="subtle" size="sm" loading={loadingMore} onClick={showMore}>
                Show more results
              </Button>
            </div>
          ) : null}
          {similar.length ? (
            <>
              <h2
                className={cn(
                  "px-2 pb-1 text-[12px] font-medium text-[var(--text-secondary)]",
                  exact.length ? "mt-4 pt-3" : "mt-2",
                  exact.length && "border-t border-[var(--border)]",
                )}
              >
                Similar titles
              </h2>
              {similar.map(renderHit)}
            </>
          ) : null}
          {filterCount && !nextOffset ? (
            <p className="px-2 pt-4 text-[13px] text-[var(--text-secondary)]">
              Not finding it?{" "}
              <button
                type="button"
                className="rounded-[4px] font-medium text-[var(--accent-text)] hover:underline"
                onClick={clearFilters}
              >
                Search without filters
              </button>
            </p>
          ) : null}
        </div>
      ) : failed ? (
        <ErrorNotice
          title="Search failed"
          detail="Check your connection and try again."
          onRetry={() => start(filters)}
        />
      ) : query && !loading ? (
        <EmptyState
          icon={<Search size={16} />}
          title={`No pages match “${query}”`}
          description={
            filterCount
              ? `Nothing matches with ${filterCount === 1 ? "this filter" : "these filters"}.`
              : "Try fewer words, or the start of a word."
          }
          action={
            filterCount ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : !query ? (
        <EmptyState
          icon={<Search size={16} />}
          title={
            filters.teamspaceId && teamspaceNames.get(filters.teamspaceId)
              ? `Search ${teamspaceNames.get(filters.teamspaceId)}`
              : "Search your workspace"
          }
          description="Results appear as you type. Filter by teamspace, author, type or date."
        />
      ) : null}
    </div>
  );
}
