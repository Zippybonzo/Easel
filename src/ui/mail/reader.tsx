"use client";

import { cn } from "@/lib/cn";
import type {
  AccountDTO,
  LabelDTO,
  MessageDTO,
  Recipient,
  ThreadPatch,
  ThreadRow,
} from "@/lib/mail/types";
import { longDate, shortDate } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  CornerUpRight,
  MailOpen,
  MoreHorizontal,
  Paperclip,
  Plus,
  ShieldAlert,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Users,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useMemo, useState } from "react";
import { LabelChip, SenderAvatar } from "./bits";
import { LabelPicker } from "./label-picker";
import { MessageBody } from "./message-body";
import { type ThreadDetail, cachedThread, fetchThread } from "./use-mail";

export type ReplyMode = "reply" | "replyAll" | "forward";

const sizeText = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const who = (r: Recipient) => r.name?.trim() || r.address;

function IconButton({
  label,
  shortcut,
  onClick,
  active,
  children,
}: {
  label: string;
  shortcut?: string;
  onClick?: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label} shortcut={shortcut}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        className={cn(
          "easel-hover easel-press flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
          active && "text-[#dfab01]",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function MessageCard({
  message,
  me,
  expanded,
  onToggle,
  onReply,
  dark,
  last,
}: {
  message: MessageDTO;
  me: Set<string>;
  expanded: boolean;
  onToggle: () => void;
  onReply: (mode: ReplyMode, message: MessageDTO) => void;
  dark: boolean;
  last: boolean;
}) {
  const [details, setDetails] = useState(false);
  const from = message.from;
  const recipients = [...message.to, ...message.cc];
  const toLine = recipients.length
    ? recipients
        .slice(0, 2)
        .map((r) => (me.has(r.address.toLowerCase()) ? "me" : who(r)))
        .join(", ") + (recipients.length > 2 ? ` +${recipients.length - 2}` : "")
    : "nobody";
  return (
    <section
      className={cn(
        "rounded-[10px] border border-[var(--border)] transition-colors duration-(--dur-fade)",
        expanded ? "bg-[var(--bg-primary)]" : "bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)]",
      )}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className="flex cursor-pointer items-start gap-3 px-4 py-3"
      >
        <SenderAvatar name={from.name ?? ""} address={from.address} size={32} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span
              className={cn(
                "truncate text-[14px]",
                message.unread ? "font-semibold" : "font-medium",
              )}
            >
              {me.has(from.address.toLowerCase()) ? "Me" : who(from)}
            </span>
            {expanded ? (
              <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] sm:inline">
                {from.address}
              </span>
            ) : null}
            <span className="ml-auto shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {expanded ? longDate(message.sentAt) : shortDate(message.sentAt)}
            </span>
          </div>
          {expanded ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDetails((v) => !v);
              }}
              className="mt-0.5 inline-flex items-center gap-0.5 text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            >
              to {toLine}
              <ChevronDown
                size={11}
                className={cn("transition-transform", details && "rotate-180")}
              />
            </button>
          ) : (
            <p className="truncate text-[13px] text-[var(--text-tertiary)]">{message.snippet}</p>
          )}
          {expanded && details ? (
            <dl className="mt-2 grid grid-cols-[48px_1fr] gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-secondary)]">
              <dt className="text-[var(--text-tertiary)]">From</dt>
              <dd className="break-all">
                {from.name ? `${from.name} <${from.address}>` : from.address}
              </dd>
              <dt className="text-[var(--text-tertiary)]">To</dt>
              <dd className="break-all">{message.to.map((r) => r.address).join(", ") || "—"}</dd>
              {message.cc.length ? (
                <>
                  <dt className="text-[var(--text-tertiary)]">Cc</dt>
                  <dd className="break-all">{message.cc.map((r) => r.address).join(", ")}</dd>
                </>
              ) : null}
              <dt className="text-[var(--text-tertiary)]">Date</dt>
              <dd>{longDate(message.sentAt)}</dd>
            </dl>
          ) : null}
        </div>
        {expanded ? (
          <div className="-mr-1 flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
            <IconButton label="Reply" onClick={() => onReply("reply", message)}>
              <ArrowLeft size={15} />
            </IconButton>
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
              <MenuContent align="end">
                <MenuItem icon={<ArrowLeft size={15} />} onSelect={() => onReply("reply", message)}>
                  Reply
                </MenuItem>
                <MenuItem icon={<Users size={15} />} onSelect={() => onReply("replyAll", message)}>
                  Reply all
                </MenuItem>
                <MenuItem
                  icon={<ArrowRight size={15} />}
                  onSelect={() => onReply("forward", message)}
                >
                  Forward
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        ) : null}
      </div>
      {expanded ? (
        <div className="px-4 pb-4 pl-[60px]">
          <MessageBody message={message} dark={dark} />
          {message.attachments.filter((a) => !a.inline).length ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {message.attachments
                .filter((a) => !a.inline)
                .map((a) => (
                  <li key={a.index}>
                    <a
                      href={`/api/mail/attachments/${message.id}/${a.index}`}
                      download={a.filename}
                      className="easel-hover flex max-w-[260px] items-center gap-2 rounded-[8px] border border-[var(--border)] px-2.5 py-1.5 text-[13px] hover:bg-[var(--bg-hover)]"
                    >
                      <Paperclip size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                      <span className="truncate">{a.filename}</span>
                      <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                        {sizeText(a.size)}
                      </span>
                    </a>
                  </li>
                ))}
            </ul>
          ) : null}
          {last ? null : <div className="h-0" />}
        </div>
      ) : null}
    </section>
  );
}

function ReaderSkeleton({ subject }: { subject: string }) {
  return (
    <div className="px-6 py-6">
      <h1 className="text-[22px] font-semibold leading-tight [text-wrap:balance]">{subject}</h1>
      <div className="mt-6 space-y-3">
        <Skeleton className="h-[72px] w-full" />
        <Skeleton className="h-[160px] w-full" />
      </div>
    </div>
  );
}

export function Reader({
  threadId,
  row,
  labels,
  accounts,
  onAct,
  onToggleLabel,
  onCreateLabel,
  onClose,
  onReply,
  onLoaded,
  onNavigate,
  closeIcon,
}: {
  threadId: string;
  row: ThreadRow | null;
  labels: LabelDTO[];
  accounts: AccountDTO[];
  onAct: (ids: string[], patch: ThreadPatch) => void;
  onToggleLabel: (ids: string[], labelId: string, add: boolean) => void;
  onCreateLabel: (name: string) => Promise<LabelDTO | null>;
  onClose: () => void;
  onReply: (mode: ReplyMode, message: MessageDTO, thread: ThreadRow) => void;
  onLoaded: (thread: ThreadRow) => void;
  /** Older / newer conversation; null when there is none. */
  onNavigate: { prev: (() => void) | null; next: (() => void) | null };
  /** "back" on a phone, a cross when the reader is a side panel. */
  closeIcon: "back" | "close";
}) {
  const [detail, setDetail] = useState<ThreadDetail | null>(() => cachedThread(threadId));
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    const hit = cachedThread(threadId);
    setDetail(hit);
    const apply = (d: ThreadDetail) => {
      if (!live) return;
      setDetail(d);
      onLoaded(d.thread);
    };
    // A cached copy shows at once; the fetch keeps it honest (and marks the thread read).
    fetchThread(threadId, !!hit)
      .then(apply)
      .catch(() => live && !hit && setFailed(true));
    return () => {
      live = false;
    };
  }, [threadId]);

  const messages = detail?.messages ?? [];
  useEffect(() => {
    if (!messages.length) return;
    setExpanded(
      new Set(messages.filter((m, i) => i === messages.length - 1 || m.unread).map((m) => m.id)),
    );
    // Only when a different set of messages arrives, not on every re-render.
  }, [threadId, messages.length]);

  const thread = row ?? detail?.thread ?? null;
  const me = useMemo(() => new Set(accounts.map((a) => a.address.toLowerCase())), [accounts]);
  const dark =
    typeof document !== "undefined" && document.documentElement.dataset.theme !== "light";
  const subject = thread?.subject || detail?.thread.subject || "";
  const threadLabels = thread
    ? thread.labelIds.map((id) => labels.find((l) => l.id === id)).filter((l): l is LabelDTO => !!l)
    : [];
  const lastIncoming = [...messages].reverse().find((m) => !m.outgoing) ?? messages.at(-1);
  const last = messages.at(-1);
  const replyTo = (mode: ReplyMode) => {
    const target = mode === "forward" ? last : (lastIncoming ?? last);
    if (target && thread) onReply(mode, target, thread);
  };

  // r / a / f are handled by the screen; it asks the reader for the same thing through this event.
  useEffect(() => {
    const handler = (e: Event) => replyTo((e as CustomEvent<ReplyMode>).detail);
    window.addEventListener("easel:mail-reply", handler);
    return () => window.removeEventListener("easel:mail-reply", handler);
  });

  if (failed)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-[14px] text-[var(--text-secondary)]">That conversation didn’t load.</p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() =>
              fetchThread(threadId, true)
                .then(setDetail)
                .catch(() => undefined)
            }
          >
            Try again
          </Button>
          <Button variant="subtle" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    );

  return (
    <div className="easel-fade flex h-full min-h-0 flex-col bg-[var(--bg-primary)]">
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-[var(--border)] px-2">
        <IconButton
          label={closeIcon === "back" ? "Back to list" : "Close"}
          shortcut="u"
          onClick={onClose}
        >
          {closeIcon === "back" ? <ChevronLeft size={17} /> : <X size={16} />}
        </IconButton>
        <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden />
        {thread ? (
          <>
            <IconButton
              label={thread.inInbox ? "Archive" : "Move to inbox"}
              shortcut="e"
              onClick={() => onAct([thread.id], { inInbox: !thread.inInbox })}
            >
              <Archive size={16} />
            </IconButton>
            <IconButton
              label={thread.trashed ? "Restore" : "Move to trash"}
              shortcut="#"
              onClick={() => onAct([thread.id], { trashed: !thread.trashed })}
            >
              <Trash2 size={16} />
            </IconButton>
            <IconButton
              label={thread.unread ? "Mark as read" : "Mark as unread"}
              shortcut="shift+u"
              onClick={() => {
                onAct([thread.id], { unread: !thread.unread });
              }}
            >
              <MailOpen size={16} />
            </IconButton>
            <IconButton
              label={thread.starred ? "Remove star" : "Star"}
              shortcut="s"
              active={thread.starred}
              onClick={() => onAct([thread.id], { starred: !thread.starred })}
            >
              <Star size={16} fill={thread.starred ? "currentColor" : "none"} />
            </IconButton>
            <LabelPicker
              labels={labels}
              threads={[thread]}
              onToggle={(id, add) => onToggleLabel([thread.id], id, add)}
              onCreate={onCreateLabel}
              open={pickerOpen}
              onOpenChange={setPickerOpen}
            >
              <button
                type="button"
                aria-label="Labels (L)"
                className="easel-hover flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Tag size={16} />
              </button>
            </LabelPicker>
            <Menu>
              <MenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More"
                  className="easel-hover flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
              <MenuContent align="start">
                <MenuItem
                  icon={<ArrowLeft size={15} />}
                  shortcut="r"
                  onSelect={() => replyTo("reply")}
                >
                  Reply
                </MenuItem>
                <MenuItem
                  icon={<Users size={15} />}
                  shortcut="a"
                  onSelect={() => replyTo("replyAll")}
                >
                  Reply all
                </MenuItem>
                <MenuItem
                  icon={<CornerUpRight size={15} />}
                  shortcut="f"
                  onSelect={() => replyTo("forward")}
                >
                  Forward
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon={<ShieldAlert size={15} />}
                  onSelect={() => onAct([thread.id], { spam: !thread.spam })}
                >
                  {thread.spam ? "Not spam" : "Report spam"}
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        ) : null}
        <span className="ml-auto flex items-center">
          <IconButton label="Newer" shortcut="k" onClick={onNavigate.prev ?? undefined}>
            <ChevronDown
              size={16}
              className="rotate-180"
              style={{ opacity: onNavigate.prev ? 1 : 0.3 }}
            />
          </IconButton>
          <IconButton label="Older" shortcut="j" onClick={onNavigate.next ?? undefined}>
            <ChevronDown size={16} style={{ opacity: onNavigate.next ? 1 : 0.3 }} />
          </IconButton>
        </span>
      </div>

      {!detail ? (
        <ReaderSkeleton subject={subject} />
      ) : (
        <div className="easel-scroll easel-touch-scroll min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[820px] px-4 pb-10 pt-6 sm:px-6">
            <h1 className="text-[22px] font-semibold leading-tight [text-wrap:balance]">
              {subject || "(no subject)"}
            </h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {threadLabels.map((l) => (
                <LabelChip
                  key={l.id}
                  label={l}
                  auto={thread?.autoLabelIds.includes(l.id)}
                  onRemove={() => thread && onToggleLabel([thread.id], l.id, false)}
                />
              ))}
              {thread ? (
                <LabelPicker
                  labels={labels}
                  threads={[thread]}
                  onToggle={(id, add) => onToggleLabel([thread.id], id, add)}
                  onCreate={onCreateLabel}
                >
                  <button
                    type="button"
                    className="easel-hover inline-flex h-[20px] items-center gap-1 rounded-[4px] px-1.5 text-[12px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                  >
                    <Plus size={11} />
                    {threadLabels.length ? "" : "Add label"}
                  </button>
                </LabelPicker>
              ) : null}
            </div>
            {thread?.summary ? (
              <p className="mt-3 flex items-start gap-2 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
                <Sparkles size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                {thread.summary}
              </p>
            ) : null}

            <div className="mt-5 space-y-2">
              {messages.map((m, i) => (
                <MessageCard
                  key={m.id}
                  message={m}
                  me={me}
                  dark={dark}
                  last={i === messages.length - 1}
                  expanded={expanded.has(m.id)}
                  onToggle={() =>
                    setExpanded((prev) => {
                      const next = new Set(prev);
                      next.has(m.id) ? next.delete(m.id) : next.add(m.id);
                      return next;
                    })
                  }
                  onReply={(mode, message) => thread && onReply(mode, message, thread)}
                />
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-[10px] border border-[var(--border-strong)] px-3 py-2.5">
              <button
                type="button"
                onClick={() => replyTo("reply")}
                className="min-w-0 flex-1 truncate text-left text-[14px] text-[var(--text-tertiary)]"
              >
                Reply to {lastIncoming ? who(lastIncoming.from) : "this thread"}…
              </button>
              <Button size="sm" variant="outline" onClick={() => replyTo("reply")}>
                <ArrowLeft size={14} /> Reply
              </Button>
              <Button size="sm" variant="subtle" onClick={() => replyTo("replyAll")}>
                <Users size={14} /> All
              </Button>
              <Button size="sm" variant="subtle" onClick={() => replyTo("forward")}>
                <CornerUpRight size={14} /> Forward
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
