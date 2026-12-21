"use client";

import type { AccountDTO, MailBootstrap, MailFolder } from "@/lib/mail/types";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Archive, ArrowLeft, Inbox, Mail, PenLine, Search, Star, Trash2 } from "@/ui/icons";
import { openCompose } from "./compose/compose-store";
import { AddressCard, GmailCard } from "./connect";
import { ConnectOutlookButton, ImapAccountForm } from "./connect-providers";

/** First run: nothing is connected, so the whole screen is an invitation. */
export function Onboarding({ boot, onAdded }: { boot: MailBootstrap; onAdded: () => void }) {
  return (
    // min-h, not h: a centred column taller than a phone would otherwise lose its top.
    <div className="easel-fade mx-auto flex min-h-full w-full max-w-[760px] flex-col justify-center px-6 py-10">
      {/* The sidebar is hidden on a phone, so the way out has to be here. */}
      <a
        href="/"
        className="mb-6 flex items-center gap-1.5 self-start text-[13px] text-[var(--text-secondary)] md:hidden"
      >
        <ArrowLeft size={15} /> Back to Easel
      </a>
      <span className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--accent-bg)] text-[var(--accent-text)]">
        <Mail size={24} />
      </span>
      <h1 className="mt-5 text-[30px] font-bold leading-tight tracking-tight [text-wrap:balance]">
        An inbox that thinks like you.
      </h1>
      <p className="mt-2 max-w-[520px] text-[15px] leading-relaxed text-[var(--text-secondary)]">
        Connect an inbox and Mail sorts itself: Auto labels file what matters, Views split your day
        into focus areas, and every email is a page in your own Mail database: filter it, group it,
        colour it, relate it to anything else in Easel.
      </p>
      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        <GmailCard boot={boot} hasAccounts={false} />
        <AddressCard boot={boot} onAdded={() => onAdded()} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-secondary)]">
        <span>Or connect</span>
        <ConnectOutlookButton configured={boot.outlookConfigured} />
        <details className="group">
          <summary className="cursor-pointer select-none text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--text-primary)]">
            any other mailbox (IMAP)
          </summary>
          <div className="mt-3 rounded-[12px] border border-[var(--border)] p-5">
            <ImapAccountForm onAdded={onAdded} />
          </div>
        </details>
      </div>
    </div>
  );
}

const ZERO: Record<string, { icon: React.ReactNode; title: string; body: string }> = {
  inbox: {
    icon: <Inbox size={18} />,
    title: "Inbox zero",
    body: "Nothing needs you right now. Go and do something good.",
  },
  starred: {
    icon: <Star size={18} />,
    title: "Nothing starred",
    body: "Star a conversation to keep it close.",
  },
  sent: {
    icon: <Mail size={18} />,
    title: "Nothing sent yet",
    body: "Mail you send shows up here.",
  },
  archive: {
    icon: <Archive size={18} />,
    title: "Nothing archived",
    body: "Archive what’s done and it waits here.",
  },
  spam: { icon: <Mail size={18} />, title: "No spam", body: "Lucky you." },
  trash: {
    icon: <Trash2 size={18} />,
    title: "Trash is empty",
    body: "Deleted mail waits here before it’s gone.",
  },
  all: {
    icon: <Mail size={18} />,
    title: "No mail yet",
    body: "Once mail arrives, it’s all here.",
  },
};

export function NothingHere({
  folder,
  filtered,
  searching,
  onClear,
}: {
  folder: MailFolder | "other";
  filtered: boolean;
  searching: boolean;
  onClear: () => void;
}) {
  if (filtered || searching)
    return (
      <EmptyState
        icon={<Search size={18} />}
        title={searching ? "Nothing matches that search" : "Nothing matches these filters"}
        description="Try loosening them."
        action={
          <Button variant="outline" onClick={onClear}>
            Clear {searching ? "search" : "filters"}
          </Button>
        }
      />
    );
  const z = ZERO[folder] ?? {
    icon: <Mail size={18} />,
    title: "Nothing here",
    body: "Mail that fits this view will appear as it arrives.",
  };
  return (
    <EmptyState
      icon={z.icon}
      title={z.title}
      description={z.body}
      action={
        folder === "inbox" ? (
          <Button variant="outline" onClick={() => openCompose()}>
            <PenLine size={14} /> Write something
          </Button>
        ) : null
      }
    />
  );
}
