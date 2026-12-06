"use client";

import { ApiError, apiDelete, apiPost } from "@/lib/fetcher";
import type { AccountDTO, MailBootstrap } from "@/lib/mail/types";
import { shortDate } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Loader2, Lock, RefreshCw } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { ColorDot } from "./bits";
import { AddressCard, GmailCard } from "./connect";
import { ConnectOutlookButton, ImapAccountForm } from "./connect-providers";

const KIND_LABEL: Record<AccountDTO["kind"], string> = {
  gmail: "Gmail",
  outlook: "Outlook",
  imap: "IMAP",
  worker: "Easel address",
  retired: "Handed over",
};

function statusText(a: AccountDTO): string {
  if (a.status === "pending") return "Waiting for a platform admin to approve it";
  if (a.kind === "retired") return "Now someone else’s. Old mail stays here, read-only.";
  if (a.syncState === "syncing") return "Syncing…";
  if (a.syncState === "needs_reauth") return "Needs to be reconnected";
  if (a.syncState === "error") return a.syncError ?? "Couldn’t sync";
  if (a.kind === "worker") return "Receiving mail as it arrives";
  if (a.backfill?.state === "running")
    return `Importing your whole mailbox… ${a.backfill.imported.toLocaleString()} conversations so far`;
  if (a.backfill?.state === "error")
    return `Import paused: ${a.backfill.error ?? "something went wrong"}`;
  return a.lastSyncedAt ? `Synced ${shortDate(a.lastSyncedAt)}` : "Not synced yet";
}

/** Every inbox you read and send from, and the ways to add one (Mail settings → Inboxes). */
export function AccountsPanel({
  boot,
  onChanged,
}: {
  boot: MailBootstrap;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [imapOpen, setImapOpen] = useState(false);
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

  const backfill = async (a: AccountDTO) => {
    try {
      await apiPost(`/api/mail/accounts/${a.id}/backfill`);
      toast("Importing the whole mailbox in the background. Older mail fills in as it arrives.");
      onChanged();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t start the import", { tone: "error" });
    }
  };

  const disconnect = async (a: AccountDTO) => {
    const pending = a.status === "pending";
    const ok = await confirm({
      title: pending ? `Withdraw ${a.address}?` : `Disconnect ${a.address}?`,
      description: pending
        ? "The request is cancelled. You can ask for it again later, if nobody else has."
        : a.kind === "worker"
          ? "The address is released for good: mail sent to it stops arriving, what’s here is deleted, and someone else can claim it."
          : `Its mail is removed from Easel. Nothing changes in ${KIND_LABEL[a.kind]} itself.`,
      confirmLabel: pending ? "Withdraw" : a.kind === "worker" ? "Release address" : "Disconnect",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/mail/accounts/${a.id}`);
      onChanged();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t disconnect that account", {
        tone: "error",
      });
    }
  };

  return (
    <div className="space-y-6">
      {boot.accounts.length ? (
        <ul className="flex flex-col">
          {boot.accounts.map((a) => (
            <li
              key={a.id}
              className="flex items-center gap-3 rounded-[8px] px-2 py-2.5 hover:bg-[var(--bg-hover)]"
            >
              <ColorDot color={a.color} size={10} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium">
                  {a.address}
                  <span className="ml-2 rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-px text-[11px] font-normal text-[var(--text-secondary)]">
                    {KIND_LABEL[a.kind]}
                  </span>
                </p>
                <p className="truncate text-[12px] text-[var(--text-tertiary)]">{statusText(a)}</p>
              </div>
              {a.kind === "gmail" &&
              a.status === "active" &&
              a.syncState !== "needs_reauth" &&
              a.backfill?.state !== "running" ? (
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => void backfill(a)}
                  title="Bring in everything in this mailbox, not just recent mail"
                >
                  {a.backfill?.state === "done" ? "Import again" : "Import everything"}
                </Button>
              ) : null}
              {a.syncState === "needs_reauth" ? (
                <Button asChild size="sm" variant="softPrimary">
                  <a href={`/api/mail/${a.kind === "outlook" ? "outlook" : "google"}/connect`}>
                    Reconnect
                  </a>
                </Button>
              ) : a.kind !== "worker" && a.kind !== "retired" && a.status === "active" ? (
                <Button size="sm" variant="subtle" onClick={() => sync(a)} disabled={busy === a.id}>
                  {busy === a.id || a.syncState === "syncing" ? (
                    <Loader2 size={13} className="easel-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  Sync now
                </Button>
              ) : null}
              {a.kind === "worker" && a.status === "active" && !boot.manageAddresses ? (
                <span
                  className="inline-flex items-center gap-1 text-[12px] text-[var(--text-tertiary)]"
                  title="Addresses are permanent. A platform admin can release one."
                >
                  <Lock size={12} /> Permanent
                </span>
              ) : a.kind === "retired" ? null : (
                <Button size="sm" variant="danger" onClick={() => disconnect(a)}>
                  {a.status === "pending"
                    ? "Withdraw"
                    : a.kind === "worker"
                      ? "Release"
                      : "Disconnect"}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <GmailCard boot={boot} hasAccounts={boot.accounts.length > 0} />
        <AddressCard boot={boot} onAdded={onChanged} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ConnectOutlookButton configured={boot.outlookConfigured} />
        <Button size="sm" variant="outline" onClick={() => setImapOpen((v) => !v)}>
          {imapOpen ? "Hide IMAP" : "Other mailbox (IMAP)…"}
        </Button>
      </div>
      {imapOpen ? (
        <div className="rounded-[12px] border border-[var(--border)] p-5">
          <ImapAccountForm
            onAdded={() => {
              setImapOpen(false);
              onChanged();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
