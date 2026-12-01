"use client";

import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import { apiGet, apiPatch } from "@/lib/fetcher";
import type { DomainCheck, DomainHealth, MailBootstrap } from "@/lib/mail/types";
import { Button } from "@/ui/button";
import { Dialog, DialogContent } from "@/ui/dialog";
import {
  AlertTriangle,
  AtSign,
  CheckCircle2,
  CircleHelp,
  Copy,
  Globe,
  Inbox,
  Loader2,
  Mail,
  RefreshCw,
  Settings,
  Sparkles,
  Tag,
  X,
} from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useCallback, useEffect, useState } from "react";
import { AccountsPanel } from "../accounts-panel";
import type { SettingsTab } from "./context";

const TABS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: "general", label: "General", icon: <Settings size={16} /> },
  { id: "accounts", label: "Inboxes", icon: <Inbox size={16} /> },
  { id: "labels", label: "Labels", icon: <Tag size={16} /> },
  { id: "setup", label: "Domains & sending", icon: <Globe size={16} /> },
  { id: "google", label: "Connecting Google", icon: <Mail size={16} /> },
];

/** Mail's own settings, Notion style: a quiet list of sections on the left, the section on the right. */
export function MailSettingsDialog({
  open,
  tab,
  onTab,
  onClose,
  boot,
  onChanged,
  onEditLabel,
}: {
  open: boolean;
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  onClose: () => void;
  boot: MailBootstrap;
  onChanged: () => void;
  onEditLabel: (id: string | null, auto?: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        maxWidth={980}
        hideClose
        className="h-[min(720px,85vh)]"
        aria-describedby={undefined}
      >
        <div className="flex h-full min-h-0">
          <nav className="flex w-[220px] shrink-0 flex-col gap-0.5 bg-[var(--bg-secondary)] p-2 max-sm:hidden">
            <p className="px-2 pb-1 pt-2 text-[12px] font-medium text-[var(--text-tertiary)]">
              Mail
            </p>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={cn(
                  "easel-hover flex h-[30px] items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                  tab === t.id && "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]",
                )}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </nav>
          <div className="relative flex min-w-0 flex-1 flex-col">
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
              >
                <X size={16} />
              </button>
            </DialogPrimitive.Close>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 easel-scroll sm:px-12 sm:py-9">
              <DialogPrimitive.Title className="text-[16px] font-semibold">
                {TABS.find((t) => t.id === tab)?.label}
              </DialogPrimitive.Title>
              <div className="mb-5 mt-3 h-px bg-[var(--border)]" />
              {tab === "general" ? (
                <GeneralPanel boot={boot} onChanged={onChanged} />
              ) : tab === "accounts" ? (
                <AccountsPanel boot={boot} onChanged={onChanged} />
              ) : tab === "labels" ? (
                <LabelsPanel boot={boot} onEdit={onEditLabel} />
              ) : tab === "setup" ? (
                <DomainsPanel boot={boot} />
              ) : (
                <GooglePanel boot={boot} />
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GeneralPanel({ boot, onChanged }: { boot: MailBootstrap; onChanged: () => void }) {
  const { toast } = useToast();
  const [loadImages, setLoadImages] = useState(!!boot.prefs?.loadImages);
  const save = async (next: boolean) => {
    setLoadImages(next);
    try {
      await apiPatch("/api/mail/prefs", { loadImages: next });
      onChanged();
    } catch {
      setLoadImages(!next);
      toast("Couldn’t save that", { tone: "error" });
    }
  };
  return (
    <div className="divide-y divide-[var(--divider,var(--border))]">
      <label className="flex items-start gap-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium">Load images automatically</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-[var(--text-secondary)]">
            Show pictures in every email straight away. Off, they wait for “Load images”: many
            senders use them to see when you open a message.
          </span>
        </span>
        <Switch
          checked={loadImages}
          onCheckedChange={(v) => void save(v)}
          aria-label="Load images automatically"
        />
      </label>
    </div>
  );
}

function LabelsPanel({
  boot,
  onEdit,
}: {
  boot: MailBootstrap;
  onEdit: (id: string | null, auto?: boolean) => void;
}) {
  return (
    <div>
      <p className="text-[14px] text-[var(--text-secondary)]">
        Labels are options of the Mail database’s Labels property. An Auto label carries a
        description, and AI files new mail under it as it arrives.
      </p>
      <ul className="mt-4 flex flex-col">
        {boot.labels.map((l) => (
          <li key={l.id}>
            <button
              type="button"
              onClick={() => onEdit(l.id)}
              className="easel-hover flex w-full items-center gap-3 rounded-[8px] px-2 py-2 text-left hover:bg-[var(--bg-hover)]"
            >
              <span
                className="inline-flex h-[22px] items-center gap-1 rounded-[4px] px-1.5 text-[13px]"
                style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
              >
                {l.auto ? <Sparkles size={11} className="opacity-75" /> : null}
                {l.name}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-tertiary)]">
                {l.description || (l.auto ? "Auto label" : "")}
              </span>
              <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
                {l.count}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="outline" onClick={() => onEdit(null)}>
          <Tag size={14} /> New label
        </Button>
        {boot.ai ? (
          <Button size="sm" variant="outline" onClick={() => onEdit(null, true)}>
            <Sparkles size={14} /> New Auto label
          </Button>
        ) : null}
      </div>
    </div>
  );
}

const STATUS: Record<
  DomainCheck["status"],
  { label: string; className: string; icon: React.ReactNode }
> = {
  ok: {
    label: "OK",
    className: "text-[var(--color-text-green,#448361)]",
    icon: <CheckCircle2 size={15} />,
  },
  warn: {
    label: "Check",
    className: "text-[var(--color-text-orange,#d9730d)]",
    icon: <AlertTriangle size={15} />,
  },
  missing: {
    label: "Missing",
    className: "text-[var(--color-text-red,#d44c47)]",
    icon: <AlertTriangle size={15} />,
  },
  unknown: {
    label: "Couldn’t check",
    className: "text-[var(--text-tertiary)]",
    icon: <CircleHelp size={15} />,
  },
};

function CopyLine({ text }: { text: string }) {
  const { toast } = useToast();
  return (
    <span className="group/copy flex items-start gap-1.5">
      <code className="min-w-0 flex-1 break-all rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[12px]">
        {text}
      </code>
      <button
        type="button"
        aria-label="Copy"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => toast("Copied"),
            () => toast("Couldn’t copy", { tone: "error" }),
          )
        }
        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-hover)] group-hover/copy:opacity-100"
      >
        <Copy size={12} />
      </button>
    </span>
  );
}

/** Whether each mail domain receives and sends properly, with the record to add when not. */
function DomainsPanel({ boot }: { boot: MailBootstrap }) {
  const [domains, setDomains] = useState<DomainHealth[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setBusy(true);
    apiGet<{ domains: DomainHealth[] }>("/api/mail/domains")
      .then((r) => setDomains(r.domains))
      .catch(() => setDomains([]))
      .finally(() => setBusy(false));
  }, []);
  useEffect(load, [load]);
  const gmailAliases = boot.accounts.flatMap((a) =>
    (a.aliases ?? []).map((x) => ({ via: a.address, ...x })),
  );

  return (
    <div className="space-y-8">
      <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
        Mail to your own domain arrives through Cloudflare Email Routing, and mail from it goes out
        through Cloudflare Email Sending. Each needs its own DNS records; this checks them live.
      </p>
      {!boot.mailDomains.length ? (
        <p className="rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
          No mail domain is configured. Set <code>MAIL_DOMAINS</code> in wrangler.jsonc.
        </p>
      ) : null}
      {domains === null ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-tertiary)]">
          <Loader2 size={14} className="easel-spin" /> Looking up DNS…
        </p>
      ) : (
        domains.map((d) => (
          <section key={d.domain}>
            <div className="flex items-center gap-2">
              <AtSign size={16} className="text-[var(--text-tertiary)]" />
              <h3 className="text-[15px] font-semibold">{d.domain}</h3>
              <span
                className={cn(
                  "rounded-[4px] px-1.5 py-0.5 text-[12px]",
                  d.receive
                    ? "bg-[var(--color-bg-green)] text-[var(--color-text-green)]"
                    : "bg-[var(--color-bg-red)] text-[var(--color-text-red)]",
                )}
              >
                {d.receive ? "Receiving" : "Not receiving"}
              </span>
              <span
                className={cn(
                  "rounded-[4px] px-1.5 py-0.5 text-[12px]",
                  d.send
                    ? "bg-[var(--color-bg-green)] text-[var(--color-text-green)]"
                    : "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]",
                )}
              >
                {d.send ? "Sending" : "Sending not set up"}
              </span>
              <Button size="xs" variant="subtle" className="ml-auto" onClick={load} disabled={busy}>
                <RefreshCw size={12} className={cn(busy && "easel-spin")} /> Check again
              </Button>
            </div>
            <ul className="mt-3 flex flex-col">
              {d.checks.map((c) => {
                const s = STATUS[c.status];
                return (
                  <li
                    key={c.id}
                    className="border-t border-[var(--divider,var(--border))] py-3 first:border-t-0"
                  >
                    <div className="flex items-center gap-2">
                      <span className={cn("shrink-0", s.className)}>{s.icon}</span>
                      <span className="min-w-0 flex-1 text-[14px]">{c.label}</span>
                      <span className={cn("text-[12px] font-medium", s.className)}>{s.label}</span>
                    </div>
                    {c.status !== "ok" ? (
                      <div className="mt-2 space-y-1.5 pl-[23px] text-[13px] text-[var(--text-secondary)]">
                        {c.found.length ? (
                          <p>
                            Found:{" "}
                            <span className="break-all font-mono text-[12px]">
                              {c.found.join(" · ")}
                            </span>
                          </p>
                        ) : null}
                        <div className="space-y-1">
                          <p>Expected:</p>
                          {c.expected.map((e) => (
                            <CopyLine key={e} text={e} />
                          ))}
                        </div>
                        <p className="[text-wrap:pretty]">{c.fix}</p>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <section>
        <h3 className="text-[15px] font-semibold">Sending as your domain from Gmail</h3>
        <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          Prefer replying from Gmail’s servers? Add the address in Gmail → Settings → Accounts →
          “Send mail as”, then add <code>include:_spf.google.com</code> to the domain’s SPF record
          alongside Cloudflare’s. Verified aliases show up in the From menu when you write.
        </p>
        {gmailAliases.length ? (
          <ul className="mt-2 text-[13px] text-[var(--text-secondary)]">
            {gmailAliases.map((x) => (
              <li key={`${x.via}|${x.address}`}>
                {x.address} <span className="text-[var(--text-tertiary)]">via {x.via}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

/** How to set up Google sign-in for Gmail, with this deployment's own redirect URI. */
function GooglePanel({ boot }: { boot: MailBootstrap }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const steps: { title: string; body: React.ReactNode }[] = [
    {
      title: "Make a Google Cloud project and turn on the Gmail API",
      body: (
        <>
          console.cloud.google.com → New project → APIs &amp; Services → Library → <b>Gmail API</b>{" "}
          → Enable. If you want push (new mail within seconds), enable <b>Cloud Pub/Sub API</b> too.
        </>
      ),
    },
    {
      title: "Set up the consent screen",
      body: (
        <>
          APIs &amp; Services → OAuth consent screen (Google Auth Platform → Branding / Audience).
          User type <b>External</b>, keep it in <b>Testing</b>, and add every Google account you’ll
          connect under <b>Test users</b> (up to 100). Under Data access add the scope{" "}
          <code>https://www.googleapis.com/auth/gmail.modify</code>, plus <code>openid</code>,{" "}
          <code>email</code> and <code>profile</code>. gmail.modify is a restricted scope: Testing
          works for your own accounts without Google’s verification.
        </>
      ),
    },
    {
      title: "Create the OAuth client",
      body: (
        <div className="space-y-1.5">
          <p>
            Credentials → Create credentials → OAuth client ID → <b>Web application</b>. Authorised
            redirect URI:
          </p>
          <CopyLine text={`${origin}/api/mail/google/callback`} />
          <p>Authorised JavaScript origin:</p>
          <CopyLine text={origin} />
        </div>
      ),
    },
    {
      title: "Give Easel the client’s id and secret",
      body: (
        <div className="space-y-1.5">
          <CopyLine text="npx wrangler secret put GOOGLE_CLIENT_ID" />
          <CopyLine text="npx wrangler secret put GOOGLE_CLIENT_SECRET" />
          <p>Then deploy. The Connect with Google button comes alive.</p>
        </div>
      ),
    },
    {
      title: "Connect each inbox",
      body: (
        <>
          Inboxes → Connect with Google, once per Gmail account. Each one gets its own colour and
          shows in the account menu at the top of the sidebar, where you can read them together or
          one at a time. Testing-mode grants lapse after 7 days; reconnect when Mail says so, or
          publish the app to stop that.
        </>
      ),
    },
    {
      title: "Optional: push instead of polling",
      body: (
        <div className="space-y-1.5">
          <p>
            Pub/Sub → create a topic (e.g. <code>easel-mail</code>), grant{" "}
            <code>gmail-api-push@system.gserviceaccount.com</code> the <b>Pub/Sub Publisher</b> role
            on it, then a <b>push</b> subscription to:
          </p>
          <CopyLine text={`${origin}/api/mail/google/push?token=<a long random secret>`} />
          <CopyLine text="npx wrangler secret put GOOGLE_PUBSUB_TOPIC   # projects/<id>/topics/easel-mail" />
          <CopyLine text="npx wrangler secret put GOOGLE_PUBSUB_TOKEN   # the same secret" />
        </div>
      ),
    },
  ];
  return (
    <div>
      <p
        className={cn(
          "flex items-center gap-2 rounded-[8px] px-3 py-2 text-[13px]",
          boot.googleConfigured
            ? "bg-[var(--color-bg-green)] text-[var(--color-text-green)]"
            : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
        )}
      >
        {boot.googleConfigured ? <CheckCircle2 size={15} /> : <CircleHelp size={15} />}
        {boot.googleConfigured
          ? `Google sign-in is set up${boot.gmailPush ? ", with push" : " (polling every minute; push is optional)"}.`
          : "Google sign-in isn’t set up for this deployment yet. Six steps:"}
      </p>
      <ol className="mt-5 space-y-5">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[12px] font-semibold tabular-nums">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-medium">{s.title}</p>
              <div className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                {s.body}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
