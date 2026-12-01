"use client";

import { cn } from "@/lib/cn";
import type { AccountDTO, LabelDTO, ThreadPatch, ThreadRow } from "@/lib/mail/types";
import { type FlatRow, peopleLabel, shortDate } from "@/lib/mail/ui";
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  MailOpen,
  Paperclip,
  Star,
  Trash2,
} from "@/ui/icons";
import { Mail } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import { ColorDot, LabelChip, SenderAvatar } from "./bits";
import { VirtualRows } from "./virtual-rows";

export type CollectionProps = {
  rows: FlatRow[];
  labels: LabelDTO[];
  accounts: AccountDTO[];
  activeId: string | null;
  focusId: string | null;
  selected: ReadonlySet<string>;
  folder: string;
  onOpen: (id: string) => void;
  onToggleSelect: (id: string) => void;
  onAct: (ids: string[], patch: ThreadPatch) => void;
  onHover: (row: ThreadRow) => void;
  onToggleGroup: (key: string) => void;
  onNearEnd: () => void;
  loadingMore: boolean;
  onToggleLabel: (ids: string[], labelId: string, add: boolean) => void;
  onCreateLabel: (name: string) => Promise<LabelDTO | null>;
};

const ROW_HEIGHT = 60;
const GROUP_HEIGHT = 34;

export function GroupHeader({
  row,
  onToggle,
  className,
}: {
  row: Extract<FlatRow, { kind: "group" }>;
  onToggle: (key: string) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onToggle(row.key.slice(2))}
      aria-expanded={!row.collapsed}
      className={cn(
        "easel-hover flex h-full w-full items-end gap-1.5 px-3 pb-1.5 text-left text-[12px] font-medium text-[var(--text-secondary)]",
        className,
      )}
    >
      {row.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
      {row.color ? <ColorDot color={row.color} /> : null}
      <span className="truncate text-[var(--text-primary)]">{row.label}</span>
      <span className="text-[var(--text-tertiary)]">{row.count}</span>
    </button>
  );
}

/** The hover buttons on a row. Each is the keyboard shortcut's mouse twin. */
export function RowActions({
  thread,
  onAct,
  className,
}: { thread: ThreadRow; onAct: CollectionProps["onAct"]; className?: string }) {
  const trash = thread.trashed;
  const buttons = [
    thread.inInbox
      ? {
          label: "Archive",
          shortcut: "E",
          icon: <Archive size={15} />,
          run: () => onAct([thread.id], { inInbox: false }),
        }
      : {
          label: "Move to inbox",
          shortcut: "E",
          icon: <Mail size={15} />,
          run: () => onAct([thread.id], { inInbox: true, trashed: false }),
        },
    {
      label: trash ? "Restore" : "Move to trash",
      shortcut: "#",
      icon: <Trash2 size={15} />,
      run: () => onAct([thread.id], { trashed: !trash }),
    },
    {
      label: thread.unread ? "Mark as read" : "Mark as unread",
      shortcut: "⇧U",
      icon: thread.unread ? <MailOpen size={15} /> : <Mail size={15} />,
      run: () => onAct([thread.id], { unread: !thread.unread }),
    },
  ];
  return (
    <div
      className={cn("flex items-center gap-0.5", className)}
      onClick={(e) => e.stopPropagation()}
    >
      {buttons.map((b) => (
        <Tooltip key={b.label} label={b.label} shortcut={b.shortcut} side="top">
          <button
            type="button"
            aria-label={b.label}
            onClick={b.run}
            className="easel-hover easel-press flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            {b.icon}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

export function StarButton({
  thread,
  onAct,
  className,
}: { thread: ThreadRow; onAct: CollectionProps["onAct"]; className?: string }) {
  return (
    <button
      type="button"
      aria-label={thread.starred ? "Remove star" : "Star"}
      aria-pressed={thread.starred}
      onClick={(e) => {
        e.stopPropagation();
        onAct([thread.id], { starred: !thread.starred });
      }}
      className={cn(
        "easel-press flex h-6 w-6 items-center justify-center rounded-[6px]",
        thread.starred
          ? "text-[#dfab01]"
          : "text-[var(--text-quaternary)] opacity-0 hover:text-[var(--text-secondary)] group-hover:opacity-100",
        className,
      )}
    >
      <Star size={14} fill={thread.starred ? "currentColor" : "none"} />
    </button>
  );
}

/** The round box that is the avatar until you reach for it: then it selects the row. */
export function SelectBox({
  thread,
  selected,
  anySelected,
  onToggle,
  size = 30,
}: {
  thread: ThreadRow;
  selected: boolean;
  anySelected: boolean;
  onToggle: (id: string) => void;
  size?: number;
}) {
  const sender = thread.people.find((p) => !p.outgoing) ?? thread.people[0];
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={selected ? "Deselect conversation" : "Select conversation"}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(thread.id);
      }}
      className="group/select relative shrink-0"
      style={{ width: size, height: size }}
    >
      <span
        className={cn(
          "absolute inset-0 transition-opacity duration-(--dur-fade)",
          selected || anySelected
            ? "opacity-0"
            : "opacity-100 group-hover/select:opacity-0 group-hover:opacity-0",
        )}
      >
        <SenderAvatar
          name={sender?.name ?? ""}
          address={sender?.address ?? thread.id}
          size={size}
        />
      </span>
      <span
        className={cn(
          "absolute inset-0 flex items-center justify-center rounded-full border transition-opacity duration-(--dur-fade)",
          selected
            ? "border-transparent bg-[var(--accent-fill)] text-white opacity-100"
            : cn(
                "border-[var(--border-strong)] bg-[var(--bg-primary)] text-transparent",
                anySelected
                  ? "opacity-100"
                  : "opacity-0 group-hover/select:opacity-100 group-hover:opacity-100",
              ),
        )}
      >
        <Check size={14} />
      </span>
    </button>
  );
}

function ListRow({ row, p }: { row: Extract<FlatRow, { kind: "thread" }>; p: CollectionProps }) {
  const t = row.thread;
  const active = p.activeId === t.id;
  const focused = p.focusId === t.id;
  const selected = p.selected.has(t.id);
  const account = p.accounts.length > 1 ? p.accounts.find((a) => a.id === t.accountId) : null;
  const labels = t.labelIds
    .map((id) => p.labels.find((l) => l.id === id))
    .filter((l): l is LabelDTO => !!l);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list is driven from the keyboard by the screen
    <div
      role="row"
      aria-selected={active}
      data-thread={t.id}
      onClick={() => p.onOpen(t.id)}
      onMouseEnter={() => p.onHover(t)}
      className={cn(
        "group relative flex h-full cursor-pointer items-center gap-3 px-3 text-[14px]",
        "border-b border-[var(--border)] transition-colors duration-(--dur-fade)",
        active
          ? "bg-[var(--accent-bg)]"
          : selected
            ? "bg-[var(--accent-bg)]"
            : "hover:bg-[var(--bg-hover)]",
      )}
    >
      {focused ? (
        <span
          className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-[var(--accent)]"
          aria-hidden
        />
      ) : null}
      <SelectBox
        thread={t}
        selected={selected}
        anySelected={p.selected.size > 0}
        onToggle={p.onToggleSelect}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {t.unread ? (
            <span
              className="h-[7px] w-[7px] shrink-0 rounded-full bg-[var(--accent)]"
              aria-label="Unread"
            />
          ) : null}
          <span
            className={cn("truncate", t.unread ? "font-semibold" : "text-[var(--text-secondary)]")}
          >
            {peopleLabel(t.people) || "(no sender)"}
          </span>
          {t.messageCount > 1 ? (
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {t.messageCount}
            </span>
          ) : null}
          {account ? <ColorDot color={account.color} size={6} /> : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
            {t.hasAttachment ? <Paperclip size={12} aria-label="Has attachment" /> : null}
            <span className="group-hover:hidden">{shortDate(t.lastMessageAt)}</span>
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 truncate",
              t.unread ? "font-medium text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
            )}
          >
            {t.subject || "(no subject)"}
            <span className="font-normal text-[var(--text-tertiary)]">
              {t.snippet ? ` — ${t.snippet}` : ""}
            </span>
          </span>
          {labels.length ? (
            <span className="ml-auto flex shrink-0 gap-1">
              {labels.slice(0, 2).map((l) => (
                <LabelChip key={l.id} label={l} auto={t.autoLabelIds.includes(l.id)} />
              ))}
              {labels.length > 2 ? (
                <span className="text-[12px] text-[var(--text-tertiary)]">
                  +{labels.length - 2}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>
      <div className="absolute right-2 top-2 hidden items-center gap-0.5 rounded-[8px] bg-[var(--bg-primary)] p-0.5 shadow-[var(--shadow-popover)] group-hover:flex">
        <StarButton thread={t} onAct={p.onAct} className="opacity-100" />
        <RowActions thread={t} onAct={p.onAct} />
      </div>
    </div>
  );
}

export function ThreadList(p: CollectionProps) {
  return (
    <VirtualRows
      items={p.rows}
      size={(r) => (r.kind === "group" ? GROUP_HEIGHT : ROW_HEIGHT)}
      focusKey={p.focusId}
      onNearEnd={p.onNearEnd}
      footer={
        p.loadingMore ? (
          <div className="flex h-10 items-center justify-center text-[var(--text-tertiary)]">
            <Loader2 size={14} className="easel-spin" />
          </div>
        ) : (
          <div className="h-6" />
        )
      }
    >
      {(row) =>
        row.kind === "group" ? (
          <GroupHeader row={row} onToggle={p.onToggleGroup} />
        ) : (
          <ListRow row={row} p={p} />
        )
      }
    </VirtualRows>
  );
}
