"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Check, Plus, Search } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useEffect, useState } from "react";

export type TeamspaceLite = { id: string; name: string; icon: string | null };
export type PageLite = {
  id: string;
  title: string;
  icon: PageIconValue;
  kind: "page" | "database" | "base";
};

let teamspacesPromise: Promise<TeamspaceLite[]> | null = null;
/** The teamspaces this person can see, fetched once per page load. */
export function useTeamspaces(): TeamspaceLite[] | null {
  const [list, setList] = useState<TeamspaceLite[] | null>(null);
  useEffect(() => {
    teamspacesPromise ??= apiGet<{ teamspaces: TeamspaceLite[] }>("/api/teamspaces")
      .then((r) => r.teamspaces.map((t) => ({ id: t.id, name: t.name, icon: t.icon ?? null })))
      .catch(() => {
        teamspacesPromise = null;
        return [];
      });
    let live = true;
    void teamspacesPromise.then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

/** A chip with a remove button, for chosen pages and teamspaces: a soft fill, no outline. */
export function Pill({
  children,
  onRemove,
  label,
}: { children: ReactNode; onRemove?: () => void; label?: string }) {
  return (
    <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-[8px] bg-[var(--bg-hover)] pl-2 pr-1 text-[13px]">
      <span className="flex min-w-0 items-center gap-1.5 truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={label ?? "Remove"}
          onClick={onRemove}
          className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}

/** Finds pages (or databases) by title and hands back the one picked. */
export function PagePicker({
  kinds = ["page", "database"],
  onPick,
  label,
  exclude = [],
  trigger,
}: {
  kinds?: ("page" | "database")[];
  onPick: (page: PageLite) => void;
  label: string;
  exclude?: string[];
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PageLite[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setBusy(true);
    const timer = setTimeout(
      async () => {
        try {
          const res = await apiGet<{
            hits: {
              pageId: string;
              title: string;
              icon: any;
              kind: PageLite["kind"];
              row: boolean;
            }[];
          }>(
            `/api/search?q=${encodeURIComponent(q)}&types=${kinds.join(",")}&titleOnly=1&limit=8${q ? "" : "&sort=edited"}`,
          );
          if (live)
            setHits(
              res.hits
                .filter((h) => !h.row)
                .map((h) => ({
                  id: h.pageId,
                  title: h.title || "Untitled",
                  icon: h.icon,
                  kind: h.kind,
                })),
            );
        } catch {
          if (live) setHits([]);
        } finally {
          if (live) setBusy(false);
        }
      },
      q ? 180 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, q, kinds.join(",")]);

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="subtle" className="h-8 sm:h-7">
            <Plus size={14} /> {label}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[320px] p-1.5">
        <div className="relative mb-1">
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
          <Input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by title"
            className="pl-8"
            aria-label={label}
          />
        </div>
        <ul aria-label="Results" className="max-h-[260px] overflow-y-auto">
          {hits
            .filter((h) => !exclude.includes(h.id))
            .map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  className="easel-hover flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:outline-none"
                  onClick={() => {
                    onPick(h);
                    setOpen(false);
                  }}
                >
                  <PageIcon
                    icon={h.icon}
                    size={16}
                    kind={h.kind === "database" ? "database" : "page"}
                  />
                  <span className="truncate">{h.title}</span>
                </button>
              </li>
            ))}
          {!busy && hits.length === 0 ? (
            <li className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">
              {q ? "Nothing matches." : "No pages yet."}
            </li>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Checkable rows: used for connected tools and other agents. */
export function CheckRows<T extends { id: string }>({
  items,
  selected,
  onToggle,
  render,
  empty,
}: {
  items: T[];
  selected: string[];
  onToggle: (id: string, next: boolean) => void;
  render: (item: T) => ReactNode;
  empty: ReactNode;
}) {
  if (!items.length)
    return <p className="px-2 py-1 text-[13px] text-[var(--text-tertiary)]">{empty}</p>;
  return (
    <ul className="flex flex-col">
      {items.map((item) => {
        const on = selected.includes(item.id);
        return (
          <li key={item.id}>
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => onToggle(item.id, !on)}
              className="easel-hover flex min-h-9 w-full items-center gap-3 rounded-[8px] px-2 py-1.5 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              <span
                aria-hidden
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
                  on
                    ? "border-[var(--accent-fill)] bg-[var(--accent-fill)] text-white"
                    : "border-[var(--border-strong)]",
                )}
              >
                {on ? <Check size={12} /> : null}
              </span>
              <span className="min-w-0 flex-1">{render(item)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
