"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { AiActionRow } from "@/server/ai/admin";
import { AiMark } from "@/ui/ai";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { FileText, Globe, Table2 } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  SettingsEmpty,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
  SettingsTag,
} from "../primitives";

type Filters = {
  people: { id: string; name: string }[];
  agents: { id: string; name: string }[];
  hasEasel: boolean;
};
type Page = { rows: AiActionRow[]; nextCursor: string | null; filters: Filters | null };

const ALL = "all";

/** The target types that are pages or parts of pages: the ones whose access can hide them. */
const PAGE_TARGETS = new Set(["page", "database", "row", "block", "comment"]);

/** Plain wording for a tool name like `create_page`. */
const toolWords = (tool: string): string =>
  tool.replace(/[._-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/**
 * Tracking of AI actions: what AI changed or sent outside the workspace, newest first. Reads
 * are not logged. Targets link only where the viewer can open them.
 */
export function ActivitySettings() {
  const [rows, setRows] = useState<AiActionRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters | null>(null);
  const [person, setPerson] = useState(ALL);
  const [agent, setAgent] = useState(ALL);
  const [kind, setKind] = useState(ALL);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const request = useRef(0);
  const [tick, setTick] = useState(0);

  const query = useCallback(
    (after?: string | null) => {
      const p = new URLSearchParams();
      if (after) p.set("cursor", after);
      else p.set("filters", "1");
      if (person !== ALL) p.set("userId", person);
      if (agent !== ALL) p.set("agentId", agent);
      if (kind !== ALL) p.set("kind", kind);
      return apiGet<Page>(`/api/workspace/ai/activity?${p}`);
    },
    [person, agent, kind],
  );

  // A new filter starts a new list. A stale answer (from before the filter changed) is dropped.
  useEffect(() => {
    const ticket = ++request.current;
    setError(null);
    // The old list and its cursor belong to the old filters: leaving them up would let "Show
    // older" page through a different filter's rows and mix the two.
    setRows(null);
    setCursor(null);
    query()
      .then((page) => {
        if (ticket !== request.current) return;
        setRows(page.rows);
        setCursor(page.nextCursor);
        setFilters((f) => f ?? page.filters);
      })
      .catch((e) => {
        if (ticket === request.current)
          setError(e instanceof ApiError ? e.message : "Could not load activity.");
      });
  }, [query, tick]);

  const loadMore = async () => {
    if (!cursor) return;
    const ticket = request.current;
    setMore(true);
    setError(null);
    try {
      const page = await query(cursor);
      if (ticket !== request.current) return;
      setRows((r) => [...(r ?? []), ...page.rows]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load more.");
    } finally {
      setMore(false);
    }
  };

  const filtered = person !== ALL || agent !== ALL || kind !== ALL;

  return (
    <SettingsSection
      title="Activity"
      description="Everything AI changed in this workspace, and anything it sent outside it. Reading is not logged. Entries are kept for 180 days."
    >
      <div className="flex flex-wrap items-center gap-2 py-3">
        <Select
          aria-label="Filter by person"
          value={person}
          onValueChange={setPerson}
          className="shadow-[inset_0_0_0_1px_var(--border)]"
          options={[
            { value: ALL, label: "Everyone" },
            ...(filters?.people ?? []).map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
        <Select
          aria-label="Filter by agent"
          value={agent}
          onValueChange={setAgent}
          className="shadow-[inset_0_0_0_1px_var(--border)]"
          options={[
            { value: ALL, label: "Every agent" },
            ...(filters?.hasEasel ? [{ value: "easel", label: "Easel Agent" }] : []),
            ...(filters?.agents ?? []).map((a) => ({ value: a.id, label: a.name })),
          ]}
        />
        <Select
          aria-label="Filter by kind"
          value={kind}
          onValueChange={setKind}
          className="shadow-[inset_0_0_0_1px_var(--border)]"
          options={[
            { value: ALL, label: "All actions" },
            { value: "write", label: "Changes" },
            { value: "external", label: "Sent outside" },
          ]}
        />
        {filtered ? (
          <Button
            size="sm"
            variant="subtle"
            onClick={() => {
              setPerson(ALL);
              setAgent(ALL);
              setKind(ALL);
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      {error && !rows ? (
        <div className="py-6 text-[14px]">
          <p className="text-[var(--text-secondary)]">{error}</p>
          <Button className="mt-3" variant="outline" onClick={() => setTick((t) => t + 1)}>
            Try again
          </Button>
        </div>
      ) : !rows ? (
        <SettingsSkeleton rows={5} table />
      ) : rows.length ? (
        <>
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">What happened</span>
              <span className="hidden w-[170px] sm:block">On</span>
              <span className="w-[112px] text-right">When</span>
            </div>
            {rows.map((r) => (
              <div key={r.id} data-tr data-align="start" className="gap-3 py-2.5">
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span className="mt-px">
                    <Avatar
                      name={r.userName ?? "Automation"}
                      src={r.avatarUrl}
                      userId={r.userId ?? undefined}
                      size={22}
                    />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14px] leading-[20px] [overflow-wrap:anywhere]">
                      {r.summary}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--text-secondary)]">
                      <span>
                        {r.userName ?? (r.userId ? "Former member" : "A scheduled agent")}
                      </span>
                      <span aria-hidden>·</span>
                      <span className="inline-flex items-center gap-1">
                        <AiMark size={12} tone="current" />
                        {r.agentId ? (r.agentName ?? "Deleted agent") : "Easel Agent"}
                      </span>
                      <span aria-hidden>·</span>
                      <span>{toolWords(r.tool)}</span>
                      {r.kind === "external" ? <SettingsTag>Sent outside</SettingsTag> : null}
                    </div>
                    <div className="mt-1 sm:hidden">
                      <Target row={r} />
                    </div>
                  </div>
                </div>
                <div className="hidden w-[170px] min-w-0 sm:block">
                  <Target row={r} />
                </div>
                <time
                  dateTime={r.createdAt}
                  title={new Date(r.createdAt).toLocaleString()}
                  suppressHydrationWarning
                  className="w-[112px] shrink-0 text-right text-[13px] tabular-nums text-[var(--text-secondary)]"
                >
                  {relativeTime(r.createdAt)}
                </time>
              </div>
            ))}
          </SettingsTable>
          {cursor ? (
            <div className="flex justify-center py-3">
              <Button variant="outline" onClick={loadMore} loading={more}>
                Show older
              </Button>
            </div>
          ) : (
            <p className="py-3 text-center text-[12px] text-[var(--text-tertiary)]">
              That’s everything from the last 180 days.
            </p>
          )}
          {error ? (
            <p role="alert" className="pb-3 text-center text-[13px] text-[var(--danger-text)]">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <SettingsEmpty
          icon={<AiMark size={16} tone="current" />}
          description={
            filtered
              ? "Nothing matches these filters."
              : "When Easel Agent or a custom agent creates or edits a page, moves something to Trash or sends something outside, it’s listed here."
          }
        >
          {filtered ? "No matching activity" : "AI hasn’t changed anything yet"}
        </SettingsEmpty>
      )}
    </SettingsSection>
  );
}

function Target({ row }: { row: AiActionRow }) {
  if (row.target)
    return (
      <Link
        href={`/${row.target.pageId}`}
        className="easel-hover -mx-1 inline-flex max-w-full items-center gap-1.5 rounded-[4px] px-1 py-0.5 text-[13px] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
      >
        {row.target.kind === "database" ? (
          <Table2 size={13} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        ) : (
          <FileText size={13} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        )}
        <span className="truncate underline decoration-[var(--text-quaternary)] underline-offset-2">
          {row.target.title || "Untitled"}
        </span>
      </Link>
    );
  if (row.kind === "external")
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-tertiary)]">
        <Globe size={13} aria-hidden /> Outside the workspace
      </span>
    );
  // Only pages and their parts can be hidden from the viewer; an agent or a person named in the
  // summary is not "not shared".
  return row.targetId && row.targetType && PAGE_TARGETS.has(row.targetType) ? (
    <span className="text-[13px] text-[var(--text-tertiary)]">Not shared with you</span>
  ) : (
    <span className="text-[13px] text-[var(--text-tertiary)]">—</span>
  );
}
