"use client";

import { ApiError, apiDelete, apiPost } from "@/lib/fetcher";
import type { AccountDTO, MailBootstrap } from "@/lib/mail/types";
import { shortDate } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";
import { Loader2, RefreshCw } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { ColorDot } from "./bits";
import { AddressCard, GmailCard } from "./connect";

function statusText(a: AccountDTO): string {
  if (a.syncState === "syncing") return "Syncing…";
  if (a.syncState === "needs_reauth") return "Needs to be reconnected";
  if (a.syncState === "error") return a.syncError ?? "Couldn’t sync";
  if (a.kind === "worker") return "Receiving mail as it arrives";
  return a.lastSyncedAt ? `Synced ${shortDate(a.lastSyncedAt)}` : "Not synced yet";
}

export function AccountsDialog({
  open,
  boot,
  onClose,
  onChanged,
}: {
  open: boolean;
  boot: MailBootstrap;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const { toast } = useToast();
  const confirm = useConfirm();

  const sync = async (a: AccountDTO) => {
    setBusy(a.id);
    try {
      await apiPost(`/api/mail/accounts/${a.id}/sync`);
      onChanged();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t sync", { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (a: AccountDTO) => {
    const ok = await confirm({
      title: `Disconnect ${a.address}?`,
      description:
        a.kind === "gmail"
          ? "Its mail is removed from Easel. Nothing changes in Gmail itself."
          : "Mail sent to this address stops arriving, and what’s already here is removed.",
      confirmLabel: "Disconnect",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/mail/accounts/${a.id}`);
      onChanged();
    } catch {
      toast("Couldn’t disconnect that account", { tone: "error" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={720}>
        <DialogHeader
          title="Accounts"
          description="Everything you read and send from, in one place."
        />
        <DialogBody className="space-y-6">
          {boot.accounts.length ? (
            <ul className="divide-y divide-[var(--border)] rounded-[10px] border border-[var(--border)]">
              {boot.accounts.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                  <ColorDot color={a.color} size={10} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium">
                      {a.address}
                      <span className="ml-2 rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-px text-[11px] font-normal text-[var(--text-secondary)]">
                        {a.kind === "gmail" ? "Gmail" : "Inbound"}
                      </span>
                    </p>
                    <p className="truncate text-[12px] text-[var(--text-tertiary)]">
                      {statusText(a)}
                    </p>
                  </div>
                  {a.syncState === "needs_reauth" ? (
                    <Button asChild size="sm" variant="softPrimary">
                      <a href="/api/mail/google/connect">Reconnect</a>
                    </Button>
                  ) : a.kind === "gmail" ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      onClick={() => sync(a)}
                      disabled={busy === a.id}
                    >
                      {busy === a.id || a.syncState === "syncing" ? (
                        <Loader2 size={13} className="easel-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      Sync now
                    </Button>
                  ) : null}
                  <Button size="sm" variant="danger" onClick={() => disconnect(a)}>
                    Disconnect
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <GmailCard boot={boot} hasAccounts={boot.accounts.length > 0} />
            <AddressCard boot={boot} onAdded={onChanged} />
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
