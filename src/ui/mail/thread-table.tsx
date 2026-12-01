"use client";

import { cn } from "@/lib/cn";
import type { LabelDTO, TableColumn } from "@/lib/mail/types";
import {
  COLUMN_LABELS,
  type FlatRow,
  gridTemplate,
  mainSender,
  shortDate,
  visibleColumns,
} from "@/lib/mail/ui";
import { AtSign, Clock3, Loader2, Mail, Paperclip, Plus, Tag, Type, User } from "@/ui/icons";
import type { ReactNode } from "react";
import { ColorDot, LabelChip, SenderAvatar } from "./bits";
import { LabelPicker } from "./label-picker";
import {
  type CollectionProps,
  GroupHeader,
  RowActions,
  SelectBox,
  StarButton,
} from "./thread-list";
import { VirtualRows } from "./virtual-rows";

const ROW_HEIGHT = 38;
const GROUP_HEIGHT = 36;
const HEAD_HEIGHT = 34;

/** Each column is a property, with the icon a database would give it. */
const COLUMN_ICONS: Record<TableColumn, ReactNode> = {
  from: <User size={13} />,
  subject: <Type size={13} />,
  labels: <Tag size={13} />,
  account: <AtSign size={13} />,
  received: <Clock3 size={13} />,
  status: <Mail size={13} />,
};

function Head({ columns }: { columns: TableColumn[] }) {
  return (
    <div
      role="row"
      className="sticky top-0 z-10 grid items-center border-b border-[var(--border)] bg-[var(--bg-primary)] text-[12px] text-[var(--text-secondary)]"
      style={{ gridTemplateColumns: gridTemplate(columns), height: HEAD_HEIGHT }}
    >
      <span />
      {columns.map((c) => (
        <span
          key={c}
          role="columnheader"
          className="flex h-full items-center gap-1.5 border-l border-[var(--border)] px-2.5 first:border-l-0"
        >
          <span className="text-[var(--text-tertiary)]">{COLUMN_ICONS[c]}</span>
          {COLUMN_LABELS[c]}
        </span>
      ))}
    </div>
  );
}

function Cell({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div
      role="cell"
      className={cn("flex h-full min-w-0 items-center overflow-hidden px-2.5", className)}
    >
      {children}
    </div>
  );
}

function TableRow({
  row,
  columns,
  p,
}: { row: Extract<FlatRow, { kind: "thread" }>; columns: TableColumn[]; p: CollectionProps }) {
  const t = row.thread;
  const active = p.activeId === t.id;
  const selected = p.selected.has(t.id);
  const focused = p.focusId === t.id;
  const labels = t.labelIds
    .map((id) => p.labels.find((l) => l.id === id))
    .filter((l): l is LabelDTO => !!l);
  const account = p.accounts.find((a) => a.id === t.accountId);
  const sender = mainSender(t);

  const cells: Record<TableColumn, ReactNode> = {
    from: (
      <Cell className="gap-2">
        <SenderAvatar name={sender.name} address={sender.address} size={18} />
        <span className={cn("truncate", t.unread && "font-semibold")}>{sender.name}</span>
      </Cell>
    ),
    subject: (
      <Cell className="gap-1.5">
        {t.hasAttachment ? (
          <Paperclip size={12} className="shrink-0 text-[var(--text-tertiary)]" />
        ) : null}
        <span className={cn("truncate", t.unread ? "font-semibold" : "text-[var(--text-primary)]")}>
          {t.subject || "(no subject)"}
        </span>
        {t.messageCount > 1 ? (
          <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">{t.messageCount}</span>
        ) : null}
      </Cell>
    ),
    labels: (
      <Cell>
        <LabelPicker
          labels={p.labels}
          threads={[t]}
          onToggle={(labelId, add) => p.onToggleLabel([t.id], labelId, add)}
          onCreate={p.onCreateLabel}
        >
          <button
            type="button"
            aria-label="Edit labels"
            onClick={(e) => e.stopPropagation()}
            className="group/cell flex h-[26px] w-full min-w-0 items-center gap-1 overflow-hidden rounded-[4px] text-left hover:bg-[var(--bg-active)]"
          >
            {labels.length ? (
              labels.map((l) => (
                <LabelChip key={l.id} label={l} auto={t.autoLabelIds.includes(l.id)} />
              ))
            ) : (
              <span className="flex items-center gap-1 px-1 text-[13px] text-transparent group-hover/cell:text-[var(--text-tertiary)]">
                <Plus size={12} /> Add
              </span>
            )}
          </button>
        </LabelPicker>
      </Cell>
    ),
    account: (
      <Cell className="gap-1.5 text-[var(--text-secondary)]">
        {account ? <ColorDot color={account.color} /> : null}
        <span className="truncate">{account?.address ?? ""}</span>
      </Cell>
    ),
    received: <Cell className="text-[var(--text-secondary)]">{shortDate(t.lastMessageAt)}</Cell>,
    status: (
      <Cell className="gap-1">
        {t.unread ? (
          <span className="rounded-[4px] bg-[var(--accent-bg)] px-1.5 text-[12px] leading-[20px] text-[var(--accent-text)]">
            Unread
          </span>
        ) : (
          <span className="text-[12px] text-[var(--text-tertiary)]">Read</span>
        )}
      </Cell>
    ),
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the table is driven from the keyboard by the screen
    <div
      role="row"
      aria-selected={active}
      data-thread={t.id}
      onClick={() => p.onOpen(t.id)}
      onMouseEnter={() => p.onHover(t)}
      className={cn(
        "group relative grid h-full cursor-pointer items-center border-b border-[var(--border)] text-[14px]",
        "transition-colors duration-(--dur-fade)",
        active || selected ? "bg-[var(--accent-bg)]" : "hover:bg-[var(--bg-hover)]",
      )}
      style={{ gridTemplateColumns: gridTemplate(columns) }}
    >
      {focused ? (
        <span
          className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-[var(--accent)]"
          aria-hidden
        />
      ) : null}
      <div className="flex items-center justify-center">
        <SelectBox
          thread={t}
          selected={selected}
          anySelected={p.selected.size > 0}
          onToggle={p.onToggleSelect}
          size={22}
        />
      </div>
      {columns.map((c) => (
        <div key={c} className="h-full min-w-0 border-l border-transparent">
          {cells[c]}
        </div>
      ))}
      <div className="absolute right-2 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-[8px] bg-[var(--bg-primary)] p-0.5 shadow-[var(--shadow-popover)] group-hover:flex">
        <StarButton thread={t} onAct={p.onAct} className="opacity-100" />
        <RowActions thread={t} onAct={p.onAct} />
      </div>
    </div>
  );
}

export function ThreadTable(p: CollectionProps & { columns: TableColumn[] }) {
  const columns = visibleColumns(p.columns);
  return (
    <VirtualRows
      items={p.rows}
      size={(r) => (r.kind === "group" ? GROUP_HEIGHT : ROW_HEIGHT)}
      focusKey={p.focusId}
      onNearEnd={p.onNearEnd}
      header={<Head columns={columns} />}
      minWidth={420 + columns.length * 90}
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
          <TableRow row={row} columns={columns} p={p} />
        )
      }
    </VirtualRows>
  );
}
