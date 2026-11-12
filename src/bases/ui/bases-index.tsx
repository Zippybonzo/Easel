"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { announceNavigation } from "@/ui/app/nav-intent";
import { Screen, ScreenHeader } from "@/ui/app/screen";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { Check, Plus, Search, Table2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { BaseAccess, BaseSummary } from "../types";
import { BaseBadge } from "./base-badge";

type Row = BaseSummary & { access: BaseAccess };

const STARTERS = [
  { id: "blank", name: "Blank", description: "One empty table to start from" },
  { id: "tasks", name: "Tasks", description: "Status, priority, due dates and a board" },
  { id: "crm", name: "CRM", description: "Companies and deals, linked, with a pipeline" },
  { id: "inventory", name: "Inventory", description: "Products, stock levels and prices" },
] as const;

export function IndexSkeleton() {
  return (
    <Screen width="wide">
      {/* The same boxes as ScreenHeader: a 28px title line, then one 20px line of description. */}
      <div className="mb-6" aria-hidden>
        <div className="flex h-[34px] items-center">
          <Skeleton className="h-[26px] w-[96px]" />
        </div>
        <div className="mt-1 flex h-5 items-center">
          <Skeleton className="h-[13px] w-[320px] max-w-full" />
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3" aria-hidden>
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[112px] w-full" radius={12} />
        ))}
      </div>
    </Screen>
  );
}

export function BasesIndex({ canCreate }: { canCreate: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [bases, setBases] = useState<Row[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [starter, setStarter] = useState<(typeof STARTERS)[number]["id"]>("blank");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  // Worth a filter only once the list is long enough to lose a base in.
  const searchable = (bases?.length ?? 0) > 6;
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? (bases ?? []).filter((b) => (b.name || "Untitled base").toLowerCase().includes(needle))
    : (bases ?? []);
  const load = useCallback(() => {
    setFailed(false);
    apiGet<{ bases: Row[] }>("/api/bases")
      .then((r) => setBases(r.bases))
      .catch(() => {
        setBases([]);
        setFailed(true);
      });
  }, []);
  useEffect(load, [load]);
  const announce = (b: Pick<Row, "id" | "name" | "pageIcon">) =>
    announceNavigation({ id: b.id, title: b.name, icon: b.pageIcon, kind: "base" });
  const open = (b: Pick<Row, "id" | "name" | "pageIcon">) => {
    announce(b);
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    router.push(`/${b.id}`);
  };
  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ base: BaseSummary }>("/api/bases", {
        name: name.trim() || "Untitled base",
        starter,
      });
      open(res.base);
    } catch (e) {
      toast((e as Error).message || "Could not create the base", { tone: "error" });
      setBusy(false);
    }
  };
  return (
    <RevealOnReady ready={bases !== null} skeleton={<IndexSkeleton />}>
      <Screen width="wide">
        <ScreenHeader
          title="Bases"
          description="Every base in this workspace you can open. New bases start in Private; move them anywhere in the sidebar like any page."
          // With nothing here yet the empty state carries the one call to action.
          actions={
            bases?.length ? (
              <>
                {searchable ? (
                  <div className="flex h-8 w-[200px] items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] px-2 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)] max-sm:w-[140px]">
                    <Search
                      size={14}
                      aria-hidden
                      className="shrink-0 text-[var(--text-tertiary)]"
                    />
                    <input
                      data-bare
                      value={query}
                      aria-label="Filter bases"
                      placeholder="Filter bases"
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setQuery("")}
                      className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
                    />
                  </div>
                ) : null}
                {canCreate ? (
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Plus size={14} aria-hidden /> New base
                  </Button>
                ) : null}
              </>
            ) : undefined
          }
        />
        {bases?.length && !shown.length ? (
          <EmptyState
            compact
            icon={<Search size={16} />}
            title={`No bases match “${query.trim()}”`}
            action={
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                Clear filter
              </Button>
            }
          />
        ) : bases?.length ? (
          <div
            className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3"
            data-settled="true"
          >
            {shown.map((b) => (
              <Link
                key={b.id}
                href={`/${b.id}`}
                onClick={() => announce(b)}
                className="easel-row-in flex h-[112px] min-w-0 flex-col justify-between rounded-[12px] bg-[var(--bg-primary)] p-4 shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-card-hover)]"
              >
                {b.pageIcon ? (
                  <PageIcon icon={b.pageIcon as never} kind="base" size={28} />
                ) : (
                  <BaseBadge base={b} size={28} />
                )}
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium leading-5" title={b.name}>
                    {b.name || "Untitled base"}
                  </div>
                  <div className="truncate text-[12px] leading-4 text-[var(--text-secondary)]">
                    Edited {relativeTime(b.updatedAt)}
                    {b.access === "read" ? " · View only" : ""}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        ) : failed ? (
          <EmptyState
            icon={<Table2 size={16} />}
            title="Bases could not be loaded"
            description="Check your connection and try again."
            action={
              <Button variant="outline" size="sm" onClick={load}>
                Try again
              </Button>
            }
          />
        ) : bases ? (
          <EmptyState
            icon={<Table2 size={16} />}
            title="No bases yet"
            description={
              canCreate
                ? "A base holds tables of records with real field types, links between tables, and views for each way you work."
                : "Bases shared with you will appear here."
            }
            action={
              canCreate ? (
                <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                  <Plus size={14} aria-hidden /> Create a base
                </Button>
              ) : null
            }
          />
        ) : null}
      </Screen>
      <Dialog open={creating} onOpenChange={(o) => !busy && setCreating(o)}>
        <DialogContent maxWidth={520}>
          <DialogHeader title="New base" />
          <DialogBody>
            <Input
              autoFocus
              value={name}
              aria-label="Base name"
              placeholder="Untitled base"
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void create()}
            />
            <div
              id="base-starter-label"
              className="mb-1.5 mt-4 text-[12px] font-medium text-[var(--text-tertiary)]"
            >
              Start from
            </div>
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              role="group"
              aria-labelledby="base-starter-label"
            >
              {STARTERS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={starter === s.id}
                  onClick={() => setStarter(s.id)}
                  className={cn(
                    "easel-hover flex items-start gap-2 rounded-[8px] p-3 text-left hover:bg-[var(--bg-hover)]",
                    starter === s.id
                      ? "bg-[var(--accent-bg)] shadow-[inset_0_0_0_1.5px_var(--accent)] hover:bg-[var(--accent-bg)]"
                      : "shadow-[inset_0_0_0_1px_var(--border)]",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium leading-5">{s.name}</span>
                    <span className="mt-0.5 block text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
                      {s.description}
                    </span>
                  </span>
                  <Check
                    size={14}
                    aria-hidden
                    className={cn(
                      "mt-[3px] shrink-0 text-[var(--accent)]",
                      starter !== s.id && "invisible",
                    )}
                  />
                </button>
              ))}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="subtle" disabled={busy} onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              Create base
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </RevealOnReady>
  );
}
