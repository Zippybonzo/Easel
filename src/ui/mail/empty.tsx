"use client";

import type { AccountDTO, MailBootstrap, MailFolder } from "@/lib/mail/types";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Inbox, Mail, PenLine, Search, Star, Trash2 } from "@/ui/icons";
import { Archive } from "@/ui/icons";
import { openCompose } from "./compose/compose-store";
import { AddressCard, GmailCard } from "./connect";

/** First run: nothing is connected, so the whole screen is an invitation. */
export function Onboarding({
  boot,
  onAdded,
}: { boot: MailBootstrap; onAdded: (account: AccountDTO) => void }) {
  return (
    <div className="easel-fade mx-auto flex h-full w-full max-w-[760px] flex-col justify-center px-6 py-10">
      <span className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--accent-bg)] text-[var(--accent-text)]">
        <Mail size={24} />
      </span>
      <h1 className="mt-5 text-[30px] font-bold leading-tight tracking-tight [text-wrap:balance]">
        An inbox that thinks like you.
      </h1>
      <p className="mt-2 max-w-[520px] text-[15px] leading-relaxed text-[var(--text-secondary)]">
        Connect an inbox and Mail sorts itself: Auto labels file what matters, Views split your day
        into focus areas, and every conversation is a row you can filter, group and shape.
      </p>
      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        <GmailCard boot={boot} hasAccounts={false} />
        <AddressCard boot={boot} onAdded={onAdded} />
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
