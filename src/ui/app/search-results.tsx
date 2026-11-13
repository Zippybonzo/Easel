"use client";

import { debounce } from "@/lib/debounce";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { SearchHit } from "@/server/search";
import { Loader2, Search } from "@/ui/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "../empty-state";
import { ErrorNotice } from "../error-boundary";
import { Input, Select } from "../inputs";
import { PageIcon } from "../page-icon";
import { crumbFor } from "../search/crumbs";
import { Highlight } from "../search/highlight";
import { PageContextMenu } from "./page-actions";

export function SearchResults({
  initialQuery,
  initialHits,
  members,
  teamspaces,
}: {
  initialQuery: string;
  initialHits: SearchHit[];
  members: { id: string; name: string }[];
  teamspaces: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [hits, setHits] = useState(initialHits);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const requestRef = useRef(0);
  const [teamspaceId, setTeamspaceId] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  const [titleOnly, setTitleOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const teamspaceNames = useMemo(
    () => new Map(teamspaces.map((t) => [t.id, t.name])),
    [teamspaces],
  );

  const run = useMemo(
    () =>
      debounce(async (q: string, filters: Record<string, string>, requestId: number) => {
        if (!q.trim()) {
          setHits([]);
          setFailed(false);
          setLoading(false);
          return;
        }
        const params = new URLSearchParams({ q, limit: "30", ...filters });
        try {
          const res = await apiGet<{ hits: SearchHit[] }>(`/api/search?${params}`);
          if (requestId !== requestRef.current) return;
          setHits(res.hits);
          setFailed(false);
        } catch {
          if (requestId !== requestRef.current) return;
          setHits([]);
          setFailed(true);
        } finally {
          if (requestId === requestRef.current) setLoading(false);
        }
      }, 200),
    [],
  );

  useEffect(() => () => run.cancel(), [run]);

  const start = useCallback(() => {
    const requestId = ++requestRef.current;
    setLoading(!!query.trim());
    setFailed(false);
    run(
      query,
      {
        ...(teamspaceId ? { teamspaceId } : {}),
        ...(createdBy ? { createdBy } : {}),
        ...(titleOnly ? { titleOnly: "1" } : {}),
      },
      requestId,
    );
  }, [query, teamspaceId, createdBy, titleOnly, run]);

  useEffect(() => {
    start();
  }, [start]);

  return (
    <div>
      <div className="relative mb-3">
        <Search
          size={16}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
        />
        <Input
          autoFocus
          className="h-10 pl-9 pr-9 text-[15px]"
          placeholder="Search pages and their content"
          aria-label="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {loading ? (
          <Loader2
            size={15}
            className="easel-spin absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
        ) : null}
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <Select
          className="border border-[var(--border-strong)]"
          value={teamspaceId}
          onValueChange={setTeamspaceId}
          placeholder="In teamspace"
          options={[
            { value: "", label: "All teamspaces" },
            ...teamspaces.map((t) => ({ value: t.id, label: t.name })),
          ]}
        />
        <Select
          className="border border-[var(--border-strong)]"
          value={createdBy}
          onValueChange={setCreatedBy}
          placeholder="Created by"
          options={[
            { value: "", label: "Anyone" },
            ...members.map((m) => ({ value: m.id, label: m.name })),
          ]}
        />
        <Select
          className="border border-[var(--border-strong)]"
          value={titleOnly ? "1" : "0"}
          onValueChange={(v) => setTitleOnly(v === "1")}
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
          : hits.length
            ? hits.length === 30
              ? "First 30 results"
              : `${hits.length} ${hits.length === 1 ? "result" : "results"}`
            : query.trim()
              ? `No pages match “${query.trim()}”`
              : ""}
      </p>
      {hits.length ? (
        <div className="flex flex-col" aria-busy={loading}>
          <p
            aria-hidden
            className="mb-1 px-2 text-[12px] tabular-nums text-[var(--text-secondary)]"
          >
            {hits.length === 30
              ? "First 30 results"
              : `${hits.length} ${hits.length === 1 ? "result" : "results"}`}
          </p>
          {hits.map((hit) => {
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
                  onPointerEnter={() => router.prefetch(`/${hit.pageId}`)}
                  onFocus={() => router.prefetch(`/${hit.pageId}`)}
                  className="easel-hover flex gap-2.5 rounded-[8px] px-2 py-2 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
                >
                  <span className="flex h-[22px] shrink-0 items-center">
                    <PageIcon icon={hit.icon} size={18} kind={hit.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <Highlight
                      text={hit.title || "Untitled"}
                      query={query}
                      className="block truncate text-[14px] font-medium leading-[22px]"
                    />
                    {crumb ? (
                      <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                        {crumb}
                      </span>
                    ) : null}
                    <span
                      className="mt-0.5 line-clamp-2 text-[13px] leading-[18px] text-[var(--text-secondary)] [&_mark]:rounded-[2px] [&_mark]:bg-[var(--search-highlight)] [&_mark]:text-[var(--text-primary)]"
                      dangerouslySetInnerHTML={{ __html: hit.snippet }}
                    />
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
          })}
        </div>
      ) : failed ? (
        <ErrorNotice
          title="Search failed"
          detail="Check your connection and try again."
          onRetry={start}
        />
      ) : query.trim() && !loading ? (
        <EmptyState
          icon={<Search size={16} />}
          title={`No pages match “${query}”`}
          description="Try fewer words, or widen the filters above."
        />
      ) : !query.trim() ? (
        <EmptyState
          icon={<Search size={16} />}
          title="Search your workspace"
          description="Results appear as you type. Filter by teamspace, author, or titles only."
        />
      ) : null}
    </div>
  );
}
