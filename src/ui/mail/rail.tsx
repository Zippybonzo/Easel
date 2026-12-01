"use client";

import type { ViewDTO } from "@/database/types";
import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import type { AccountDTO, LabelDTO, MailBootstrap } from "@/lib/mail/types";
import { Button } from "@/ui/button";
import {
  ChevronRight,
  Database,
  Hourglass,
  Keyboard,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  SquarePen,
} from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import { useState } from "react";
import { ColorDot, Kbd } from "./bits";

/**
 * The left edge of Mail. It reads like the app's own sidebar on purpose: the same rows, the same
 * section headers. Views are the Mail database's views; Sources and Labels narrow whichever view
 * is open (a quick filter on Source / Labels, shown and cleared in the database's own toolbar).
 */

const row =
  "easel-hover relative flex h-[30px] w-full min-w-0 select-none items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]";
const activeRow = "bg-[var(--sidebar-hover)] font-medium text-[var(--text-primary)]";

function SectionHeader({
  title,
  open,
  onToggle,
  onAdd,
  addLabel,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  addLabel?: string;
}) {
  return (
    <div className="group/section mt-4 flex h-[26px] items-center px-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex flex-1 items-center gap-1 rounded-[4px] text-left text-[12px] font-medium text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
      >
        {title}
        <ChevronRight
          size={11}
          className={cn(
            "opacity-0 transition-transform duration-(--dur-fade) group-hover/section:opacity-100",
            open && "rotate-90",
          )}
        />
      </button>
      {onAdd ? (
        <Tooltip label={addLabel ?? "Add"}>
          <button
            type="button"
            aria-label={addLabel ?? "Add"}
            onClick={onAdd}
            className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/section:opacity-100"
          >
            <Plus size={13} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

function Count({ n, strong }: { n: number; strong?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={cn(
        "ml-auto shrink-0 text-[12px] tabular-nums",
        strong ? "font-semibold text-[var(--accent-text)]" : "text-[var(--text-tertiary)]",
      )}
    >
      {n > 999 ? "999+" : n}
    </span>
  );
}

const viewIcon = (v: ViewDTO) =>
  typeof v.icon === "string" && v.icon ? (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[14px] leading-none">
      {v.icon}
    </span>
  ) : (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
      <Database size={14} />
    </span>
  );

export type RailProps = {
  boot: MailBootstrap;
  views: ViewDTO[];
  activeViewId: string | null;
  activeSource: string | null;
  activeLabel: string | null;
  syncing: boolean;
  onCompose: () => void;
  onView: (id: string) => void;
  onSource: (accountId: string | null) => void;
  onLabel: (labelId: string | null) => void;
  onAddView: () => void;
  onNewLabel: () => void;
  onEditLabel: (label: LabelDTO) => void;
  onAccounts: () => void;
  onSync: () => void;
  onShortcuts: () => void;
  databaseHref: string | null;
};

export function MailRail(props: RailProps) {
  const { boot, views } = props;
  const [open, setOpen] = useState({ views: true, sources: true, labels: true });
  const toggle = (k: keyof typeof open) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const unreadInbox = boot.folders.inbox.unread;

  return (
    <nav
      aria-label="Mail"
      className="flex h-full w-[240px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar-bg,var(--bg-secondary))] px-2 pb-2 pt-3 max-md:hidden"
    >
      <div className="flex items-center gap-1 px-1">
        <Button
          variant="primary"
          size="sm"
          className="h-8 flex-1 justify-start gap-2 px-2.5"
          onClick={props.onCompose}
        >
          <SquarePen size={15} />
          New email
          <span className="ml-auto text-[11px] font-normal opacity-70">C</span>
        </Button>
        <Tooltip label={props.syncing ? "Syncing…" : "Check for new mail"}>
          <button
            type="button"
            aria-label="Check for new mail"
            onClick={props.onSync}
            className="flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]"
          >
            <RefreshCw size={14} className={cn(props.syncing && "easel-spin")} />
          </button>
        </Tooltip>
      </div>

      <div className="-mx-2 mt-1 min-h-0 flex-1 overflow-y-auto px-2">
        <SectionHeader
          title="Views"
          open={open.views}
          onToggle={() => toggle("views")}
          onAdd={props.onAddView}
          addLabel="Add a view"
        />
        {open.views ? (
          <ul>
            {views.map((v) => {
              const active =
                v.id === props.activeViewId && !props.activeSource && !props.activeLabel;
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    onClick={() => props.onView(v.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(row, active && activeRow)}
                  >
                    {viewIcon(v)}
                    <span className="min-w-0 flex-1 truncate">{v.name}</span>
                    {/^inbox$/i.test(v.name) ? <Count n={unreadInbox} strong /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        <SectionHeader
          title="Sources"
          open={open.sources}
          onToggle={() => toggle("sources")}
          onAdd={props.onAccounts}
          addLabel="Add an account"
        />
        {open.sources ? (
          <ul>
            {boot.accounts.map((a) => (
              <SourceRow
                key={a.id}
                account={a}
                active={props.activeSource === a.id}
                onClick={() => props.onSource(props.activeSource === a.id ? null : a.id)}
              />
            ))}
            {boot.accounts.length === 0 ? (
              <li>
                <button
                  type="button"
                  onClick={props.onAccounts}
                  className={cn(row, "text-[var(--text-tertiary)]")}
                >
                  <Plus size={14} className="shrink-0" />
                  Connect an account
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}

        <SectionHeader
          title="Labels"
          open={open.labels}
          onToggle={() => toggle("labels")}
          onAdd={props.onNewLabel}
          addLabel="New label"
        />
        {open.labels ? (
          <ul>
            {boot.labels.map((l) => (
              <li key={l.id} className="group/label relative">
                <button
                  type="button"
                  onClick={() => props.onLabel(props.activeLabel === l.id ? null : l.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    props.onEditLabel(l);
                  }}
                  aria-current={props.activeLabel === l.id ? "true" : undefined}
                  className={cn(row, props.activeLabel === l.id && activeRow)}
                >
                  <span
                    className="inline-flex h-[18px] min-w-0 max-w-[150px] items-center gap-1 truncate rounded-[4px] px-1.5 text-[12.5px] leading-none"
                    style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
                  >
                    {l.auto ? <Sparkles size={10} className="shrink-0 opacity-75" /> : null}
                    <span className="truncate">{l.name}</span>
                  </span>
                  <Count n={l.count} />
                </button>
                <button
                  type="button"
                  aria-label={`Edit ${l.name}`}
                  onClick={() => props.onEditLabel(l)}
                  className="absolute right-1 top-1/2 hidden h-5 w-5 -translate-y-1/2 items-center justify-center rounded-[4px] bg-[var(--bg-secondary)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] group-hover/label:flex"
                >
                  <Settings size={12} />
                </button>
              </li>
            ))}
            {boot.labels.length === 0 ? (
              <li>
                <button
                  type="button"
                  onClick={props.onNewLabel}
                  className={cn(row, "text-[var(--text-tertiary)]")}
                >
                  <Plus size={14} className="shrink-0" />
                  {boot.ai ? "Make an Auto label" : "Make a label"}
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>

      <div className="mt-2 border-t border-[var(--border)] pt-2">
        {props.databaseHref ? (
          <a href={props.databaseHref} className={row}>
            <Database size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            Open as a database
          </a>
        ) : null}
        <button type="button" onClick={props.onAccounts} className={row}>
          <Settings size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          Accounts
        </button>
        <button type="button" onClick={props.onShortcuts} className={row}>
          <Keyboard size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          Shortcuts
          <span className="ml-auto">
            <Kbd>?</Kbd>
          </span>
        </button>
      </div>
    </nav>
  );
}

function SourceRow({
  account,
  active,
  onClick,
}: {
  account: AccountDTO;
  active: boolean;
  onClick: () => void;
}) {
  const pending = account.status === "pending";
  const broken = account.syncState === "needs_reauth" || account.syncState === "error";
  return (
    <li>
      <Tooltip
        label={
          pending
            ? "Waiting for a platform admin to approve this address"
            : broken
              ? (account.syncError ?? "This account needs attention")
              : account.name
        }
        side="right"
      >
        <button
          type="button"
          onClick={onClick}
          disabled={pending}
          aria-current={active ? "true" : undefined}
          className={cn(
            row,
            active && activeRow,
            pending && "cursor-default opacity-60 hover:bg-transparent",
          )}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            {pending ? (
              <Hourglass size={13} className="text-[var(--text-tertiary)]" />
            ) : (
              <ColorDot color={account.color} size={8} />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{account.address}</span>
          {broken ? (
            <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-text-red,#e03e3e)]" />
          ) : (
            <Count n={account.unread} />
          )}
        </button>
      </Tooltip>
    </li>
  );
}
