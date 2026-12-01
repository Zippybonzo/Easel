"use client";

import { apiDelete, apiGet } from "@/lib/fetcher";
import type { AccountDTO, DraftDTO } from "@/lib/mail/types";
import { shortDate } from "@/lib/mail/ui";
import { EmptyState } from "@/ui/empty-state";
import { PenLine, Trash2 } from "@/ui/icons";
import { ListSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useState } from "react";
import { openCompose } from "./compose/compose-store";

/** Drafts aren't conversations yet, so they have a list of their own. Click one to keep writing. */
export function DraftsList({
  accounts,
  refreshKey,
  onChanged,
}: { accounts: AccountDTO[]; refreshKey: number; onChanged: () => void }) {
  const [drafts, setDrafts] = useState<DraftDTO[] | null>(null);
  const { toast } = useToast();

  const load = useCallback(async () => {
    try {
      const res = await apiGet<{ drafts: DraftDTO[] }>("/api/mail/drafts");
      setDrafts(res.drafts);
    } catch {
      setDrafts([]);
      toast("Couldn’t load your drafts", { tone: "error" });
    }
  }, [toast]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is the reload signal
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!drafts) return <ListSkeleton rows={5} />;
  if (!drafts.length)
    return (
      <EmptyState
        icon={<PenLine size={18} />}
        title="No drafts"
        description="Anything you start writing and leave is kept here, so you can pick it back up."
      />
    );

  const remove = async (id: string) => {
    setDrafts((d) => d?.filter((x) => x.id !== id) ?? d);
    try {
      await apiDelete(`/api/mail/drafts/${id}`);
      onChanged();
    } catch {
      toast("Couldn’t discard that draft", { tone: "error" });
      void load();
    }
  };

  return (
    <div className="easel-scroll min-h-0 flex-1 overflow-y-auto">
      {drafts.map((d) => {
        const to = d.to.map((r) => r.name || r.address).join(", ");
        const account = accounts.find((a) => a.id === d.accountId);
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: each row has real buttons inside
          <div
            key={d.id}
            onClick={() =>
              openCompose({
                accountId: d.accountId ?? undefined,
                to: d.to,
                cc: d.cc,
                bcc: d.bcc,
                subject: d.subject,
                blocks: d.blocks,
                threadId: d.threadId,
                replyToMessageId: d.replyToMessageId,
                draftId: d.id,
              })
            }
            className="group flex h-[60px] cursor-pointer items-center gap-3 border-b border-[var(--border)] px-4 hover:bg-[var(--bg-hover)]"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14px] font-medium">
                  <span className="text-[#d44c47]">Draft</span>
                  {to ? ` · ${to}` : ""}
                </span>
                <span className="ml-auto shrink-0 text-[12px] text-[var(--text-tertiary)] group-hover:hidden">
                  {shortDate(d.updatedAt)}
                </span>
              </div>
              <p className="truncate text-[13px] text-[var(--text-secondary)]">
                {d.subject || "(no subject)"}
                {account ? <span className="text-[var(--text-tertiary)]"> — from {account.address}</span> : null}
              </p>
            </div>
            <button
              type="button"
              aria-label="Discard draft"
              onClick={(e) => {
                e.stopPropagation();
                void remove(d.id);
              }}
              className="easel-hover hidden h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] group-hover:flex"
            >
              <Trash2 size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
