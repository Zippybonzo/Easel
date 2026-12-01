"use client";

import { cn } from "@/lib/cn";
import type { LabelDTO, MailBootstrap, MailFolder, ViewDTO } from "@/lib/mail/types";
import { FOLDER_LABELS } from "@/lib/mail/types";
import { MORE_FOLDERS, type MailLocation, PRIMARY_FOLDERS, sameLocation } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Inbox,
  Layers,
  Loader2,
  Mail,
  MoreHorizontal,
  PenLine,
  Plus,
  SendHorizontal,
  Settings2,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { type ReactNode, useState } from "react";
import { ColorDot } from "./bits";
import { openCompose } from "./compose/compose-store";

const FOLDER_ICONS: Record<MailFolder, ReactNode> = {
  inbox: <Inbox size={16} />,
  starred: <Star size={16} />,
  sent: <SendHorizontal size={16} />,
  drafts: <PenLine size={16} />,
  archive: <Archive size={16} />,
  spam: <ShieldAlert size={16} />,
  trash: <Trash2 size={16} />,
  all: <Layers size={16} />,
};

function Row({
  icon,
  label,
  active,
  count,
  onClick,
  trailing,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  count?: number;
  onClick: () => void;
  trailing?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "group flex h-[30px] items-center rounded-[6px] pr-1 transition-colors duration-(--dur-fade)",
        active ? "bg-[var(--bg-active)] font-medium" : "hover:bg-[var(--bg-hover)]",
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2 text-left text-[14px]"
      >
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </button>
      {trailing}
      {count ? (
        <span className="ml-1 shrink-0 pr-1 text-[12px] tabular-nums text-[var(--text-secondary)]">
          {count}
        </span>
      ) : null}
    </div>
  );
}

function Section({
  title,
  action,
  children,
  defaultOpen = true,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mt-4">
      <div className="group/s flex h-6 items-center px-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex items-center gap-0.5 text-[12px] font-medium text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {title}
        </button>
        <span className="ml-auto opacity-0 transition-opacity group-hover/s:opacity-100 focus-within:opacity-100">
          {action}
        </span>
      </div>
      {open ? <div className="mt-0.5 space-y-px">{children}</div> : null}
    </div>
  );
}

export function MailRail({
  boot,
  loc,
  account,
  syncing,
  onNavigate,
  onAccount,
  onNewView,
  onEditView,
  onNewLabel,
  onEditLabel,
  onAccounts,
  onShortcuts,
}: {
  boot: MailBootstrap;
  loc: MailLocation;
  account: string | null;
  syncing: boolean;
  onNavigate: (loc: MailLocation) => void;
  onAccount: (id: string | null) => void;
  onNewView: () => void;
  onEditView: (view: ViewDTO) => void;
  onNewLabel: () => void;
  onEditLabel: (label: LabelDTO) => void;
  onAccounts: () => void;
  onShortcuts: () => void;
}) {
  const [more, setMore] = useState(false);
  const folderCount = (f: MailFolder) => {
    if (f === "drafts") return boot.draftCount;
    // A count is for the things to deal with: unread in the inbox, the rest are just there.
    return f === "inbox" || f === "spam" ? (boot.folders[f]?.unread ?? 0) : 0;
  };
  const folderRow = (f: MailFolder) => (
    <Row
      key={f}
      icon={FOLDER_ICONS[f]}
      label={FOLDER_LABELS[f]}
      active={sameLocation(loc, { kind: "folder", folder: f })}
      count={folderCount(f)}
      onClick={() => onNavigate({ kind: "folder", folder: f })}
    />
  );

  return (
    <nav aria-label="Mail" className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <Button
          variant="primary"
          size="md"
          className="flex-1"
          onClick={() => openCompose({ accountId: account ?? undefined })}
        >
          <PenLine size={15} /> Compose
        </Button>
      </div>

      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {boot.accounts.length > 1 ? (
          <div
            className="mb-2 flex flex-wrap gap-1 px-1 pt-1"
            role="radiogroup"
            aria-label="Account"
          >
            <button
              type="button"
              role="radio"
              aria-checked={account === null}
              onClick={() => onAccount(null)}
              className={cn(
                "h-6 rounded-full border px-2.5 text-[12px] transition-colors duration-(--dur-fade)",
                account === null
                  ? "border-transparent bg-[var(--text-primary)] text-[var(--bg-primary)]"
                  : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
              )}
            >
              All
            </button>
            {boot.accounts.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={account === a.id}
                onClick={() => onAccount(account === a.id ? null : a.id)}
                title={a.address}
                className={cn(
                  "flex h-6 max-w-[130px] items-center gap-1.5 rounded-full border px-2 text-[12px] transition-colors duration-(--dur-fade)",
                  account === a.id
                    ? "border-transparent bg-[var(--text-primary)] text-[var(--bg-primary)]"
                    : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                )}
              >
                <ColorDot color={a.color} size={7} />
                <span className="truncate">{a.address.split("@")[0]}</span>
                {a.unread ? <span className="tabular-nums opacity-70">{a.unread}</span> : null}
              </button>
            ))}
          </div>
        ) : null}

        <div className="space-y-px">{PRIMARY_FOLDERS.map(folderRow)}</div>

        <Section
          title="Views"
          action={
            <button
              type="button"
              aria-label="New view"
              onClick={onNewView}
              className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Plus size={13} />
            </button>
          }
        >
          {boot.views.map((v) => (
            <Row
              key={v.id}
              icon={
                v.icon ? (
                  <span className="text-[14px] leading-none">{v.icon}</span>
                ) : (
                  <Layers size={16} />
                )
              }
              label={v.name}
              active={sameLocation(loc, { kind: "view", id: v.id })}
              count={v.unread}
              onClick={() => onNavigate({ kind: "view", id: v.id })}
              trailing={
                <button
                  type="button"
                  aria-label={`Edit ${v.name}`}
                  onClick={() => onEditView(v)}
                  className="hidden h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] group-hover:flex"
                >
                  <MoreHorizontal size={13} />
                </button>
              }
            />
          ))}
          {!boot.views.length ? (
            <button
              type="button"
              onClick={onNewView}
              className="w-full rounded-[6px] px-2 py-1.5 text-left text-[13px] leading-snug text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
            >
              Split your inbox into what matters: recruiting, customers, bugs…
            </button>
          ) : null}
        </Section>

        <Section
          title="Labels"
          action={
            <button
              type="button"
              aria-label="New label"
              onClick={onNewLabel}
              className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Plus size={13} />
            </button>
          }
        >
          {boot.labels.map((l) => (
            <Row
              key={l.id}
              icon={<ColorDot color={l.color} size={9} />}
              label={l.name}
              active={sameLocation(loc, { kind: "label", id: l.id })}
              onClick={() => onNavigate({ kind: "label", id: l.id })}
              trailing={
                <span className="flex items-center">
                  {l.auto ? (
                    <Sparkles
                      size={12}
                      className="mr-1 text-[var(--text-tertiary)]"
                      aria-label="Auto label"
                    />
                  ) : null}
                  <button
                    type="button"
                    aria-label={`Edit ${l.name}`}
                    onClick={() => onEditLabel(l)}
                    className="hidden h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] group-hover:flex"
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </span>
              }
            />
          ))}
          {!boot.labels.length ? (
            <button
              type="button"
              onClick={onNewLabel}
              className="w-full rounded-[6px] px-2 py-1.5 text-left text-[13px] leading-snug text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
            >
              Make an Auto label and the AI files new mail for you.
            </button>
          ) : null}
        </Section>

        <div className="mt-4">
          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            aria-expanded={more}
            className="flex h-6 items-center gap-0.5 px-2 text-[12px] font-medium text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
          >
            {more ? <ChevronDown size={12} /> : <ChevronRight size={12} />}More
          </button>
          {more ? <div className="mt-0.5 space-y-px">{MORE_FOLDERS.map(folderRow)}</div> : null}
        </div>
      </div>

      <div className="flex items-center gap-1 border-t border-[var(--border)] px-2 py-2">
        <button
          type="button"
          onClick={onAccounts}
          className="easel-hover flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          {syncing ? (
            <Loader2 size={14} className="easel-spin shrink-0" />
          ) : (
            <Settings2 size={14} className="shrink-0" />
          )}
          <span className="truncate">{syncing ? "Syncing…" : "Accounts"}</span>
        </button>
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="More"
              className="easel-hover flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <MoreHorizontal size={15} />
            </button>
          </MenuTrigger>
          <MenuContent align="end" side="top">
            <MenuItem shortcut="?" onSelect={onShortcuts}>
              Keyboard shortcuts
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={onAccounts}>Manage accounts</MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </nav>
  );
}
