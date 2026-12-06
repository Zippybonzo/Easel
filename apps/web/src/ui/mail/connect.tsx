"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import type { AccountDTO, MailBootstrap } from "@/lib/mail/types";
import { cleanLocalPart } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import { AtSign, Mail } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";

/** The two ways mail gets in: a Gmail inbox you already have, or an address Easel receives for. */
export function GmailCard({ boot, hasAccounts }: { boot: MailBootstrap; hasAccounts: boolean }) {
  return (
    <div className="flex flex-col rounded-[12px] border border-[var(--border)] p-5">
      <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[var(--bg-hover)]">
        <Mail size={18} />
      </span>
      <h3 className="mt-3 text-[15px] font-semibold">
        {hasAccounts ? "Connect another Gmail" : "Connect Gmail"}
      </h3>
      <p className="mt-1 flex-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
        Bring your inbox here as it is. Connect as many accounts as you like and read them together.
      </p>
      {boot.googleConfigured ? (
        <Button asChild variant="primary" className="mt-4 self-start">
          <a href="/api/mail/google/connect">Connect with Google</a>
        </Button>
      ) : (
        <>
          <Button variant="primary" className="mt-4 self-start" disabled>
            Connect with Google
          </Button>
          <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
            Google sign-in isn’t set up for this deployment yet. Mail settings → Connecting Google
            walks through it.
          </p>
        </>
      )}
    </div>
  );
}

export function AddressCard({
  boot,
  onAdded,
}: { boot: MailBootstrap; onAdded: (account: AccountDTO) => void }) {
  const domains = boot.mailDomains;
  const [local, setLocal] = useState("");
  const [domain, setDomain] = useState(domains[0] ?? "");
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const ready = domains.length > 0;

  const add = async () => {
    const localPart = cleanLocalPart(local);
    if (!localPart || !domain || busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ account: AccountDTO }>("/api/mail/accounts", {
        kind: "worker",
        localPart,
        domain,
      });
      setLocal("");
      onAdded(res.account);
      toast(
        `Requested ${res.account.address}. It’s yours as soon as a platform admin approves it.`,
        {
          tone: "success",
        },
      );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t request that address", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col rounded-[12px] border border-[var(--border)] p-5">
      <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[var(--bg-hover)]">
        <AtSign size={18} />
      </span>
      <h3 className="mt-3 text-[15px] font-semibold">
        {ready ? `Get an address @${domains[0]}` : "Get your own address"}
      </h3>
      <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
        Mail sent to it arrives here, and you can write from it. Addresses are approved by a
        platform admin and stay yours for good.
      </p>
      {ready ? (
        <form
          className="mt-4 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <Input
              value={local}
              onChange={(e) => setLocal(cleanLocalPart(e.target.value))}
              placeholder="you"
              aria-label="Address"
              className="min-w-[90px]"
            />
            <span className="text-[var(--text-tertiary)]">@</span>
            {domains.length > 1 ? (
              <Select
                value={domain}
                onValueChange={setDomain}
                options={domains.map((d) => ({ value: d, label: d }))}
                aria-label="Domain"
              />
            ) : (
              <span className="text-[14px]">{domains[0]}</span>
            )}
          </div>
          <Button type="submit" variant="primary" disabled={!local} loading={busy}>
            Request
          </Button>
        </form>
      ) : (
        <p className="mt-3 text-[12px] text-[var(--text-tertiary)]">
          No mail domain is set up for this deployment yet. Mail settings → Domains & sending shows
          what to add, and docs/mail.md how to route a domain into the Worker.
        </p>
      )}
      {ready && !boot.workerSending ? (
        <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
          You’ll receive mail right away. Sending from it needs the email binding enabled.
        </p>
      ) : null}
    </div>
  );
}
