"use client";

import { activityTemplate } from "@/lib/activity-labels";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import type { UpdateEntry } from "@/server/db/queries/updates";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Clock } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { PageTitle } from "@/ui/page-title";
import { useMemo, useRef, useState } from "react";
import { useToast } from "../toast";
import { PageLink } from "./page-link";
import { groupUpdates } from "./updates-feed";

const parseIcon = (json: string | null) => {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

/** All updates, a page at a time: "Show older updates" carries on where the list stops. */
export function UpdatesList({
  initial,
  initialNextBefore,
  timeZone,
  now,
}: {
  initial: UpdateEntry[];
  initialNextBefore: string | null;
  /** The viewer's zone (from their cookie), so days split where theirs do. */
  timeZone: string;
  /** When the server rendered, so the day headings match on both sides. */
  now: string;
}) {
  const { toast } = useToast();
  const [entries, setEntries] = useState(initial);
  const [nextBefore, setNextBefore] = useState(initialNextBefore);
  const [loading, setLoading] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const groups = useMemo(
    () => groupUpdates(entries, new Date(now), timeZone),
    [entries, now, timeZone],
  );

  const showOlder = async () => {
    if (!nextBefore || loading) return;
    setLoading(true);
    try {
      const res = await apiGet<{ entries: UpdateEntry[]; nextBefore: string | null }>(
        `/api/workspace/updates?before=${encodeURIComponent(nextBefore)}`,
      );
      const seen = new Set(entries.map((e) => e.id));
      const fresh = res.entries.filter((e) => !seen.has(e.id));
      setEntries((current) => {
        const known = new Set(current.map((e) => e.id));
        return [...current, ...fresh.filter((e) => !known.has(e.id))];
      });
      setNextBefore(res.nextBefore);
      setAnnouncement(
        fresh.length
          ? `${fresh.length} older ${fresh.length === 1 ? "update" : "updates"} loaded${res.nextBefore ? "" : ", that’s everything"}`
          : "No older updates",
      );
      // Keyboard focus carries on into the new entries, as if the list had always been longer.
      if (fresh[0])
        requestAnimationFrame(() =>
          rootRef.current
            ?.querySelector<HTMLElement>(`[data-entry="${fresh[0]!.id}"] a`)
            ?.focus({ preventScroll: false }),
        );
    } catch {
      toast("Couldn’t load older updates", { tone: "error" });
    } finally {
      setLoading(false);
    }
  };

  if (!groups.length)
    return (
      <EmptyState
        icon={<Clock size={16} />}
        title="No updates yet"
        description="Edits, new pages and changes to teamspaces show up here as they happen."
      />
    );

  return (
    <div ref={rootRef}>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {groups.map(([label, rows], index) => (
        <section key={`${label}-${index}`} className="mb-6">
          <h2 className="mb-1 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
            {label}
          </h2>
          <ul className="flex flex-col">
            {rows.map(({ entry: a, count }) => {
              const template = activityTemplate(a.kind);
              const [before, after] = template.split("{page}");
              const icon = parseIcon(a.page_icon);
              const kind =
                a.page_kind === "database" || a.page_kind === "base" ? a.page_kind : "page";
              return (
                <li key={a.id} data-entry={a.id} className="flex items-start gap-2.5 px-2 py-1.5">
                  <span className="flex h-6 shrink-0 items-center">
                    <Avatar
                      name={a.name || "Easel"}
                      src={a.avatar_url}
                      userId={a.actor_id ?? "system"}
                      size={22}
                    />
                  </span>
                  <span className="min-w-0 flex-1 text-[14px] leading-6 text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {a.name || "Someone"}
                    </span>{" "}
                    {before}
                    {!template.includes("{page}") ? null : a.page_id ? (
                      <PageLink
                        intent={{ id: a.page_id, title: a.page_title ?? "", icon, kind }}
                        className="inline-flex max-w-full items-center gap-1 align-bottom font-medium text-[var(--text-primary)] underline decoration-transparent underline-offset-2 transition-colors hover:decoration-[var(--border-strong)]"
                      >
                        <PageIcon icon={icon} size={14} kind={kind} />
                        <PageTitle
                          title={a.page_title}
                          firstLine={a.page_first_line}
                          className="truncate"
                        />
                      </PageLink>
                    ) : (
                      "a page"
                    )}
                    {after}
                    {count > 1 ? (
                      <span className="ml-1.5 whitespace-nowrap text-[12px] tabular-nums text-[var(--text-secondary)]">
                        {count} times
                      </span>
                    ) : null}
                  </span>
                  <time
                    dateTime={a.created_at}
                    title={new Date(a.created_at).toLocaleString("en-GB", {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone,
                    })}
                    suppressHydrationWarning
                    className="shrink-0 whitespace-nowrap text-[12px] leading-6 tabular-nums text-[var(--text-secondary)]"
                  >
                    {relativeTime(a.created_at)}
                  </time>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {nextBefore ? (
        <div className="px-2">
          <Button variant="subtle" size="sm" loading={loading} onClick={showOlder}>
            Show older updates
          </Button>
        </div>
      ) : null}
    </div>
  );
}
