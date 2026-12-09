"use client";

import { apiDelete, apiPost } from "@/lib/fetcher";
import { pageTitleText } from "@/lib/page-title";
import { relativeTime } from "@/lib/time";
import { RotateCcw, Search, Trash2 } from "@/ui/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Button } from "../button";
import { useConfirm } from "../confirm";
import { EmptyState } from "../empty-state";
import { Input, Select } from "../inputs";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon } from "../page-icon";
import { PageTitle } from "../page-title";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { markLanded } from "./landed";
import { announceNavigation } from "./nav-intent";
import {
  NO_TRASH_FILTERS,
  type TrashFilters,
  matchesTrashFilters,
  trashFilterOptions,
} from "./trash-filter";

const parseIcon = (json: string | null) => {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

/**
 * Each row opens its page (read-only, with Restore at the top) so you can check it's the one
 * before bringing it back, and says where it was.
 */
export function TrashList({
  pages,
  autoFocus,
  onOpenPage,
}: {
  pages: any[];
  autoFocus?: boolean;
  /** After a row's page starts opening, e.g. to close the popover it sits in. */
  onOpenPage?: () => void;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState(pages);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<TrashFilters>(NO_TRASH_FILTERS);
  const router = useRouter();
  const listRef = useRef<HTMLDivElement | null>(null);
  // A page being restored or deleted ignores a second click until the first finishes.
  const busy = useRef(new Set<string>());

  const needle = query.trim().toLowerCase();
  const options = useMemo(() => trashFilterOptions(items), [items]);
  // A filter whose choice just left Trash (its last page was restored) stops applying.
  const active: TrashFilters = {
    by: options.by.some((o) => o.value === filters.by) ? filters.by : "",
    place: options.place.some((o) => o.value === filters.place) ? filters.place : "",
  };
  const filtered = items.filter(
    (p) =>
      matchesTrashFilters(p, active) &&
      (pageTitleText(p.title, p.first_line).toLowerCase().includes(needle) ||
        (p.location ?? "").toLowerCase().includes(needle)),
  );
  const narrowed = !!(active.by || active.place);

  // The row's own buttons disappear with it, so keyboard focus moves to the next row's
  // Restore (or the previous one, or the search field) instead of falling to the page.
  const removeRow = (id: string) => {
    const index = filtered.findIndex((p) => p.id === id);
    setItems((prev) => prev.filter((p) => p.id !== id));
    requestAnimationFrame(() => {
      const root = listRef.current;
      const buttons = root?.querySelectorAll<HTMLElement>("[data-restore]");
      const next = buttons?.[Math.min(index, (buttons?.length ?? 1) - 1)];
      (next ?? root?.querySelector<HTMLElement>("input"))?.focus({ preventScroll: true });
    });
  };

  const restore = async (page: any) => {
    if (busy.current.has(page.id)) return;
    busy.current.add(page.id);
    // It leaves Trash on the click; if the server says no, it comes back where it was.
    const at = items.findIndex((p) => p.id === page.id);
    removeRow(page.id);
    try {
      await apiPost(`/api/pages/${page.id}/restore`);
    } catch {
      busy.current.delete(page.id);
      setItems((prev) =>
        prev.some((p) => p.id === page.id)
          ? prev
          : [...prev.slice(0, Math.max(at, 0)), page, ...prev.slice(Math.max(at, 0))],
      );
      toast("Couldn’t restore the page", { tone: "error" });
      return;
    }
    // Back in the sidebar, it slides into its place with a moment's glow.
    markLanded(page.id, "restored");
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    toast("Page restored", {
      action: { label: "Open", onClick: () => router.push(`/${page.id}`) },
    });
  };

  const purge = async (page: any) => {
    const ok = await confirm({
      title: `Delete “${page.title || "Untitled"}” permanently?`,
      description: "This cannot be undone.",
      confirmLabel: "Delete permanently",
      destructive: true,
    });
    if (!ok || busy.current.has(page.id)) return;
    busy.current.add(page.id);
    try {
      await apiDelete(`/api/trash/${page.id}`);
    } catch {
      busy.current.delete(page.id);
      toast("Couldn’t delete the page", { tone: "error" });
      return;
    }
    removeRow(page.id);
    toast("Page deleted permanently");
  };

  return (
    <div ref={listRef} className="flex flex-col">
      {items.length ? (
        <div className="relative mb-3">
          <Search
            size={14}
            aria-hidden
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
          <Input
            className="pl-7"
            placeholder="Search pages in Trash"
            aria-label="Search pages in Trash"
            autoFocus={autoFocus}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      ) : null}
      {options.by.length || options.place.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {options.by.length ? (
            <Select
              className="border border-[var(--border-strong)] data-[placeholder]:text-[var(--text-secondary)]"
              aria-label="Deleted by"
              value={active.by}
              onValueChange={(by) => setFilters({ ...active, by })}
              placeholder="Deleted by"
              options={[{ value: "", label: "Anyone" }, ...options.by]}
            />
          ) : null}
          {options.place.length ? (
            <Select
              className="border border-[var(--border-strong)] data-[placeholder]:text-[var(--text-secondary)]"
              aria-label="Teamspace"
              value={active.place}
              onValueChange={(place) => setFilters({ ...active, place })}
              placeholder="In teamspace"
              options={[{ value: "", label: "Everywhere" }, ...options.place]}
            />
          ) : null}
        </div>
      ) : null}

      {filtered.length ? (
        filtered.map((page) => (
          <EntriesContextMenu
            key={page.id}
            entries={[
              {
                type: "item",
                label: "Restore",
                icon: <RotateCcw size={15} />,
                onSelect: () => void restore(page),
              },
              { type: "separator" },
              {
                type: "item",
                label: "Delete permanently",
                icon: <Trash2 size={15} />,
                danger: true,
                onSelect: () => void purge(page),
              },
            ]}
          >
            <div className="easel-hover group flex min-h-9 items-center gap-1 rounded-[6px] pr-2 [@media(pointer:coarse)]:min-h-[52px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]">
              <Link
                href={`/${page.id}`}
                prefetch={false}
                onNavigate={() => {
                  announceNavigation({
                    id: page.id,
                    title: page.title ?? "",
                    icon: parseIcon(page.icon_json),
                    kind: page.kind,
                  });
                  onOpenPage?.();
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch rounded-[6px] py-1.5 pl-2 focus-visible:outline-offset-[-2px]"
              >
                <PageIcon icon={parseIcon(page.icon_json)} size={18} kind={page.kind} />
                <span className="min-w-0 flex-1">
                  <PageTitle
                    title={page.title}
                    firstLine={page.first_line}
                    className="block truncate text-[14px]"
                  />
                  {page.location ? (
                    <span className="block truncate text-[12px] leading-4 text-[var(--text-secondary)]">
                      {page.location}
                    </span>
                  ) : null}
                </span>
                {page.archived_at ? (
                  <span
                    className="shrink-0 text-[12px] text-[var(--text-secondary)]"
                    suppressHydrationWarning
                  >
                    Deleted {relativeTime(page.archived_at)}
                  </span>
                ) : null}
              </Link>
              <Tooltip label="Restore">
                <Button
                  size="iconSm"
                  variant="subtle"
                  className="easel-hover-reveal [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                  data-restore
                  aria-label={`Restore ${pageTitleText(page.title, page.first_line)}`}
                  onClick={() => void restore(page)}
                >
                  <RotateCcw size={14} />
                </Button>
              </Tooltip>
              <Tooltip label="Delete permanently">
                <Button
                  size="iconSm"
                  variant="danger"
                  className="easel-hover-reveal [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                  aria-label={`Delete ${pageTitleText(page.title, page.first_line)} permanently`}
                  onClick={() => void purge(page)}
                >
                  <Trash2 size={14} />
                </Button>
              </Tooltip>
            </div>
          </EntriesContextMenu>
        ))
      ) : (
        // Compact: in the Trash popover, restoring the last page shouldn't balloon the popover
        // to twice the height of the list it replaces.
        <EmptyState
          compact
          icon={<Trash2 size={16} />}
          title={
            query.trim()
              ? `Nothing in Trash matches “${query}”`
              : narrowed
                ? "Nothing in Trash matches these filters"
                : "Trash is empty"
          }
          description={
            query.trim() || narrowed
              ? undefined
              : "When you delete a page it waits here, in case you change your mind."
          }
          action={
            narrowed ? (
              <Button variant="outline" size="sm" onClick={() => setFilters(NO_TRASH_FILTERS)}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}
