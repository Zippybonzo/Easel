"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { announceNavigation } from "@/ui/app/nav-intent";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { Plus, Table2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
    <div className="mx-auto w-full max-w-[960px] px-6 py-10 md:px-12" aria-hidden>
      <Skeleton className="mb-2 h-[30px] w-[120px]" />
      <Skeleton className="mb-8 h-[14px] w-[320px]" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[112px] w-full" radius={14} />
        ))}
      </div>
    </div>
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
  useEffect(() => {
    apiGet<{ bases: Row[] }>("/api/bases")
      .then((r) => setBases(r.bases))
      .catch(() => setBases([]));
  }, []);
  const announce = (b: Pick<Row, "id" | "name" | "pageIcon">) =>
    announceNavigation({ id: b.id, title: b.name, icon: b.pageIcon, kind: "base" });
  const open = (b: Pick<Row, "id" | "name" | "pageIcon">) => {
    announce(b);
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    router.push(`/${b.id}`);
  };
  const create = async () => {
    setBusy(true);
    try {
      const res = await apiPost<{ base: BaseSummary }>("/api/bases", {
        name: name.trim() || "Untitled base",
        starter,
      });
      open(res.base);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      setBusy(false);
    }
  };
  return (
    <RevealOnReady ready={bases !== null} skeleton={<IndexSkeleton />}>
      <div className="mx-auto w-full max-w-[960px] px-6 py-10 md:px-12">
        <div className="mb-8 flex items-end gap-4">
          <div>
            <h1 className="text-[30px] font-bold">Bases</h1>
            <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
              Every base in this workspace you can open. New bases start in Private; move them
              anywhere in the sidebar like any page.
            </p>
          </div>
          {canCreate ? (
            <Button variant="primary" className="ml-auto" onClick={() => setCreating(true)}>
              <Plus size={15} /> New base
            </Button>
          ) : null}
        </div>
        {bases?.length ? (
          <div
            className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3"
            data-settled="true"
          >
            {bases.map((b) => (
              <Link
                key={b.id}
                href={`/${b.id}`}
                onClick={() => announce(b)}
                className="easel-row-in group flex h-[112px] flex-col justify-between rounded-[14px] bg-[var(--bg-primary)] p-4 shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-card-hover)]"
              >
                {b.pageIcon ? (
                  <PageIcon icon={b.pageIcon as never} kind="base" size={28} />
                ) : (
                  <BaseBadge base={b} size={30} />
                )}
                <div>
                  <div className="truncate text-[15px] font-medium">{b.name}</div>
                  <div className="text-[12px] text-[var(--text-tertiary)]">
                    Edited {relativeTime(b.updatedAt)}
                    {b.access === "read" ? " · view only" : ""}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        ) : bases ? (
          <EmptyState
            icon={<Table2 size={18} />}
            title="No bases yet"
            description="A base holds tables of records with real field types, links between tables, and views for each way you work."
            action={
              canCreate ? (
                <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                  <Plus size={14} /> Create a base
                </Button>
              ) : null
            }
          />
        ) : null}
      </div>
      <Dialog open={creating} onOpenChange={(o) => !busy && setCreating(o)}>
        <DialogContent maxWidth={520}>
          <DialogHeader title="New base" description={undefined} />
          <DialogBody>
            <Input
              autoFocus
              value={name}
              placeholder="Base name"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void create()}
            />
            <div className="mt-4 grid grid-cols-2 gap-2">
              {STARTERS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStarter(s.id)}
                  className={cn(
                    "easel-hover rounded-[10px] p-3 text-left shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
                    starter === s.id && "shadow-[inset_0_0_0_2px_var(--accent)]",
                  )}
                >
                  <div className="text-[14px] font-medium">{s.name}</div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                    {s.description}
                  </div>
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
