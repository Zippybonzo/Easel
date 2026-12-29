"use client";

import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import { ApiError, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type {
  AccountDTO,
  MailRowDetail,
  MessageDTO,
  ThreadPatch,
  ThreadRow,
} from "@/lib/mail/types";
import { longDate, shortDate } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import {
  Archive,
  Clock,
  CornerUpRight,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  ReplyAll,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from "@/ui/icons";
import { Menu, MenuCheckboxItem, MenuContent, MenuLabel, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SenderAvatar } from "./bits";
import { initFromDraft, openCompose } from "./compose/compose-store";
import { type ReplyMode, buildReply } from "./compose/reply";
import { MessageBody } from "./message-body";
import { mailBootstrapSnapshot } from "./unread";

const who = (r: { name?: string | null; address: string }) => r.name?.trim() || r.address;

const sizeText = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export type MessageDetail = Extract<MailRowDetail, { kind: "message" }>;

// Emails already fetched (or prefetched on hover) paint at once on open; the open itself always
// refetches, so what stays on screen is the server's.
const CACHE_MAX = 40;
const detailCache = new Map<string, MailRowDetail>();
const peeking = new Set<string>();
const remember = (id: string, d: MailRowDetail) => {
  detailCache.delete(id);
  detailCache.set(id, d);
  if (detailCache.size > CACHE_MAX) detailCache.delete(detailCache.keys().next().value!);
};

/** Fetches an email ahead of its opening (hover, focus). Reads nothing. */
export function prefetchMailRow(pageId: string): void {
  if (detailCache.has(pageId) || peeking.has(pageId)) return;
  peeking.add(pageId);
  apiGet<MailRowDetail>(`/api/mail/rows/${pageId}?peek=1`)
    .then((d) => remember(pageId, d))
    .catch(() => {})
    .finally(() => peeking.delete(pageId));
}

/** The email behind a page: loaded, kept fresh as mail changes, with its actions. */
export function useEmailDetail(pageId: string) {
  const [detail, setDetail] = useState<MailRowDetail | null>(() => detailCache.get(pageId) ?? null);
  const [failed, setFailed] = useState<string | null>(null);
  // Only the newest request for the email on screen lands: an answer for the email that was
  // open before (stepping on with J, or after archiving) never paints over the next one.
  const latest = useRef(0);
  const shown = useRef(pageId);
  shown.current = pageId;
  const load = useCallback(() => {
    // A reload asked for by the email that was open before is no longer anyone's business.
    if (pageId !== shown.current) return;
    const ticket = ++latest.current;
    apiGet<MailRowDetail>(`/api/mail/rows/${pageId}`)
      .then((d) => {
        remember(pageId, d);
        if (ticket !== latest.current) return;
        setDetail(d);
        setFailed(null);
      })
      .catch((e) => {
        if (ticket !== latest.current) return;
        setFailed(e instanceof ApiError ? e.message : "This email couldn’t be loaded");
      });
  }, [pageId]);
  useEffect(() => {
    setDetail(detailCache.get(pageId) ?? null);
    setFailed(null);
    load();
    const again = () => load();
    window.addEventListener("easel:mail-changed", again);
    return () => window.removeEventListener("easel:mail-changed", again);
  }, [load]);
  return { detail, failed, reload: load, setDetail };
}

/** How a change shows around the email while it goes through (the Mail app's list). */
export type EmailMirror = {
  /** The change landed. */
  settle: () => void;
  /** It failed, or was undone: put things back. */
  revert: () => void;
};

export type EmailActionOptions = {
  /** Replies open docked under the conversation (the reader) instead of in the corner. */
  inlineReplies?: boolean;
  /** Shows a change on the surrounding list at once (the row leaving, its star…). */
  mirror?: (patch: ThreadPatch, detail: MessageDetail) => EmailMirror | null;
};

const mailChanged = () => window.dispatchEvent(new CustomEvent("easel:mail-changed"));

/** The open email as it will look once a conversation change lands. */
export function detailAfter(detail: MailRowDetail, patch: ThreadPatch): MailRowDetail {
  if (detail.kind !== "message") return detail;
  const t = { ...detail.thread };
  if (patch.starred !== undefined) t.starred = patch.starred;
  if (patch.inInbox !== undefined) t.inInbox = patch.inInbox;
  if (patch.trashed !== undefined) t.trashed = patch.trashed;
  if (patch.spam !== undefined) {
    t.spam = patch.spam;
    if (patch.spam) t.inInbox = false;
  }
  if (patch.unread !== undefined) t.unread = patch.unread;
  if (patch.addLabelIds?.length || patch.removeLabelIds?.length) {
    const removed = new Set(patch.removeLabelIds ?? []);
    const kept = t.labelIds.filter((id) => !removed.has(id));
    t.labelIds = [...kept, ...(patch.addLabelIds ?? []).filter((id) => !kept.includes(id))];
    t.autoLabelIds = t.autoLabelIds.filter((id) => !removed.has(id));
  }
  const message =
    patch.unread !== undefined ? { ...detail.message, unread: patch.unread } : detail.message;
  const messages =
    patch.unread === false
      ? detail.messages?.map((m) => ({ ...m, unread: false }))
      : detail.messages;
  return { ...detail, thread: t, message, messages };
}

const sameThread = (d: MailRowDetail | null, threadId: string) =>
  d?.kind === "message" && d.thread.id === threadId;

/**
 * Archive, delete, star…: applied to the conversation, mirrored to the provider. The email
 * shows the change at once and the toast (with its Undo) comes straight away; a change that
 * doesn't go through is put back, with the reason.
 */
export function useEmailActions(
  detail: MessageDetail | null,
  onChanged: () => void,
  setDetail?: React.Dispatch<React.SetStateAction<MailRowDetail | null>>,
  options: EmailActionOptions = {},
) {
  const { toast, dismiss } = useToast();
  const boot = mailBootstrapSnapshot();
  const accounts: AccountDTO[] = boot?.accounts ?? (detail?.account ? [detail.account] : []);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const act = useCallback(
    async (patch: ThreadPatch, done?: string, undo?: ThreadPatch) => {
      if (!detail) return;
      const threadId = detail.thread.id;
      const before = detail;
      setDetail?.((d) => (d && sameThread(d, threadId) ? detailAfter(d, patch) : d));
      const mirror = optionsRef.current.mirror?.(patch, detail) ?? null;
      const sent = apiPatch(`/api/mail/threads/${threadId}`, patch);
      const takeBack = () => {
        if (!undo) return;
        mirror?.revert();
        setDetail?.((d) => (d && sameThread(d, threadId) ? detailAfter(d, undo) : d));
        // After the change itself, so the two can't land in the wrong order.
        void sent
          .catch(() => {})
          .then(() => apiPatch(`/api/mail/threads/${threadId}`, undo))
          .catch((e) =>
            toast(e instanceof ApiError ? e.message : "Couldn’t undo that", { tone: "error" }),
          )
          .finally(mailChanged);
      };
      const toastId = done
        ? toast(done, undo ? { action: { label: "Undo", onClick: takeBack } } : {})
        : null;
      try {
        await sent;
        mirror?.settle();
        mailChanged();
        onChanged();
      } catch (e) {
        mirror?.revert();
        setDetail?.((d) => (d && sameThread(d, threadId) ? before : d));
        if (toastId) dismiss(toastId);
        toast(e instanceof ApiError ? e.message : "That didn’t go through", { tone: "error" });
      }
    },
    [detail, onChanged, setDetail, toast, dismiss],
  );
  const reply = useCallback(
    (mode: ReplyMode, message?: MessageDTO) => {
      if (!detail) return;
      if (!accounts.length) {
        toast("Connect an account to reply", { tone: "error" });
        return;
      }
      openCompose(
        buildReply(mode, message ?? detail.message, detail.thread as ThreadRow, accounts),
        optionsRef.current.inlineReplies ? { inline: detail.thread.id } : {},
      );
    },
    [detail, accounts, toast],
  );
  return { act, reply };
}

/** The quiet square buttons along the reader's top edge. */
export function ActionButton({
  label,
  shortcut,
  onClick,
  active,
  children,
}: {
  label: string;
  shortcut?: string;
  onClick: () => void;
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
          "easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
          active && "text-[var(--color-text-yellow,#cb912f)]",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** The actions on an open email, for the reader's top bar or a page. */
export function EmailActions({
  detail,
  act,
}: {
  detail: MessageDetail;
  act: ReturnType<typeof useEmailActions>["act"];
}) {
  const { thread, message } = detail;
  return (
    <div className="flex items-center gap-0.5">
      {thread.spam ? (
        <ActionButton
          label="Not spam"
          onClick={() => void act({ spam: false, inInbox: true }, "Moved to Inbox")}
        >
          <Inbox size={16} />
        </ActionButton>
      ) : thread.inInbox && !thread.trashed ? (
        <ActionButton
          label="Archive"
          shortcut="E"
          onClick={() => void act({ inInbox: false }, "Archived", { inInbox: true })}
        >
          <Archive size={16} />
        </ActionButton>
      ) : (
        <ActionButton
          label="Move to Inbox"
          onClick={() =>
            void act({ inInbox: true, trashed: false }, "Moved to Inbox", { inInbox: false })
          }
        >
          <Inbox size={16} />
        </ActionButton>
      )}
      <ActionButton
        label={thread.trashed ? "Restore" : "Move to Trash"}
        shortcut="#"
        onClick={() =>
          void act({ trashed: !thread.trashed }, thread.trashed ? "Restored" : "Moved to Trash", {
            trashed: thread.trashed,
          })
        }
      >
        <Trash2 size={16} />
      </ActionButton>
      <ActionButton
        label={message.unread ? "Mark as read" : "Mark as unread"}
        shortcut="⇧U"
        onClick={() =>
          void act({ unread: !message.unread }, message.unread ? undefined : "Marked as unread")
        }
      >
        {message.unread ? <MailOpen size={16} /> : <Mail size={16} />}
      </ActionButton>
      <ActionButton
        label={thread.starred ? "Unstar" : "Star"}
        shortcut="S"
        active={thread.starred}
        onClick={() => void act({ starred: !thread.starred })}
      >
        <Star size={16} className={cn(thread.starred && "fill-current")} />
      </ActionButton>
    </div>
  );
}

/** The keys that act on an open email, as the tooltips promise. Never while typing. */
export function useEmailKeys(
  enabled: boolean,
  detail: MessageDetail | null,
  actions: ReturnType<typeof useEmailActions>,
) {
  const ref = useRef({ detail, actions });
  ref.current = { detail, actions };
  useEffect(() => {
    if (!enabled) return;
    let lastG = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "g") {
        lastG = Date.now();
        return;
      }
      if (Date.now() - lastG < 1200) return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))
      )
        return;
      if (
        document.querySelector(
          "[data-compose-host] :focus, [data-compose-window]:focus-within, [role=menu], [role=dialog]:not([data-mail-reader])",
        )
      )
        return;
      const { detail: d, actions: a } = ref.current;
      if (!d || d.shared) return;
      const th = d.thread;
      const handled = (() => {
        switch (e.key) {
          case "r":
            a.reply("reply");
            return true;
          case "a":
            a.reply("replyAll");
            return true;
          case "f":
            a.reply("forward");
            return true;
          case "e":
            if (th.inInbox) void a.act({ inInbox: false }, "Archived", { inInbox: true });
            else void a.act({ inInbox: true }, "Moved to Inbox", { inInbox: false });
            return true;
          case "#":
            void a.act({ trashed: true }, "Moved to Trash", { trashed: false });
            return true;
          case "s":
            void a.act({ starred: !th.starred });
            return true;
          case "U":
            void a.act({ unread: true }, "Marked as unread", { unread: false });
            return true;
          default:
            return false;
        }
      })();
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** The labels on the conversation, with a picker to add or take one off (the owner only). */
export function EmailLabels({
  detail,
  act,
}: {
  detail: MessageDetail;
  act: ReturnType<typeof useEmailActions>["act"];
}) {
  const boot = mailBootstrapSnapshot();
  const labels = boot?.labels ?? [];
  const on = new Set(detail.thread.labelIds);
  const auto = new Set(detail.thread.autoLabelIds);
  const shown = labels.filter((l) => on.has(l.id));
  if (detail.shared) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((l) => (
        <span
          key={l.id}
          className="group/chip inline-flex h-[22px] items-center gap-1 rounded-[4px] pl-1.5 pr-1 text-[13px] leading-none"
          style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
        >
          {auto.has(l.id) ? (
            <Sparkles size={10} className="opacity-70" aria-label="Filed by AI" />
          ) : null}
          {l.name}
          <button
            type="button"
            aria-label={`Remove ${l.name}`}
            onClick={() => void act({ removeLabelIds: [l.id] })}
            className="flex h-4 w-4 items-center justify-center rounded-[3px] opacity-50 hover:bg-black/10 hover:opacity-100"
          >
            <X size={10} />
          </button>
        </span>
      ))}
      {labels.length ? (
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              className="easel-hover inline-flex h-[22px] items-center gap-1 rounded-[4px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              {shown.length ? <Plus size={12} /> : <Tag size={12} />}
              {shown.length ? null : "Add label"}
            </button>
          </MenuTrigger>
          <MenuContent align="start" className="w-[220px]">
            <MenuLabel>Labels</MenuLabel>
            {labels.map((l) => (
              <MenuCheckboxItem
                key={l.id}
                checked={on.has(l.id)}
                onCheckedChange={(checked) =>
                  void act(checked ? { addLabelIds: [l.id] } : { removeLabelIds: [l.id] })
                }
              >
                <span
                  className="inline-flex h-[20px] max-w-[160px] items-center truncate rounded-[4px] px-1.5 text-[13px] leading-none"
                  style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
                >
                  {l.name}
                </span>
              </MenuCheckboxItem>
            ))}
          </MenuContent>
        </Menu>
      ) : null}
    </div>
  );
}

/** The AI's one line about the conversation, or the button that asks for it. */
export function EmailSummary({ detail }: { detail: MessageDetail }) {
  const boot = mailBootstrapSnapshot();
  const { toast } = useToast();
  const [summary, setSummary] = useState(detail.thread.summary);
  const [busy, setBusy] = useState(false);
  useEffect(() => setSummary(detail.thread.summary), [detail.thread.id, detail.thread.summary]);
  if (detail.shared || (!summary && !boot?.ai)) return null;
  const summarise = async () => {
    setBusy(true);
    try {
      const res = await apiPost<{ summary: string }>(
        `/api/mail/threads/${detail.thread.id}/summarize`,
      );
      setSummary(res.summary);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t summarise this", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-start gap-2 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2 text-[14px]">
      <Sparkles size={14} className="mt-[3px] shrink-0 text-[var(--color-text-purple,#9065b0)]" />
      {summary ? (
        <p className="min-w-0 flex-1 leading-relaxed text-[var(--text-secondary)]">{summary}</p>
      ) : (
        <button
          type="button"
          onClick={() => void summarise()}
          disabled={busy}
          className="text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-60"
        >
          {busy ? (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 size={12} className="easel-spin" /> Reading the conversation…
            </span>
          ) : (
            "Summarise this conversation"
          )}
        </button>
      )}
    </div>
  );
}

/**
 * The conversation, Notion Mail style: earlier messages fold to one line each (sender and a
 * snippet), the newest and any unread ones stay open. Content first: no boxes around
 * messages, just a hairline between them.
 */
export function EmailConversation({
  detail,
  onReply,
  replying,
}: {
  detail: MessageDetail;
  onReply?: (mode: ReplyMode, message: MessageDTO) => void;
  /** A reply is open under the conversation: its buttons step aside. */
  replying?: boolean;
}) {
  const messages = detail.messages?.length ? detail.messages : [detail.message];
  const boot = mailBootstrapSnapshot();
  const me = useMemo(
    () => new Set((boot?.accounts ?? []).map((a) => a.address.toLowerCase())),
    [boot?.accounts],
  );
  const dark =
    typeof document !== "undefined" && document.documentElement.dataset.theme !== "light";
  const initial = useMemo(() => {
    const open = new Set<string>([detail.message.id, messages[messages.length - 1]!.id]);
    for (const m of messages) if (m.unread) open.add(m.id);
    return open;
  }, [detail.thread.id, messages.length]);
  const [expanded, setExpanded] = useState(initial);
  useEffect(() => setExpanded(initial), [initial]);
  // With many messages, the middle ones fold into a single "N more" line.
  const [showAll, setShowAll] = useState(false);
  const hidden =
    !showAll && messages.length > 4
      ? messages
          .slice(1, -2)
          .filter((m) => !expanded.has(m.id))
          .map((m) => m.id)
      : [];
  const hiddenSet = new Set(hidden);

  return (
    <div className="flex flex-col">
      {messages.map((m, i) => {
        if (hiddenSet.has(m.id)) {
          if (m.id !== hidden[0]) return null;
          return (
            <button
              key="more"
              type="button"
              onClick={() => setShowAll(true)}
              className="easel-hover my-1 flex h-8 items-center gap-2 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border)] text-[11px] tabular-nums">
                {hidden.length}
              </span>
              {hidden.length === 1 ? "1 more message" : `${hidden.length} more messages`}
            </button>
          );
        }
        const open = expanded.has(m.id);
        const mine = m.outgoing || me.has(m.from.address.toLowerCase());
        const toggle = () =>
          setExpanded((prev) => {
            const next = new Set(prev);
            next.has(m.id) ? next.delete(m.id) : next.add(m.id);
            return next;
          });
        return (
          <article
            key={m.id}
            className={cn("py-3", i > 0 && "border-t border-[var(--divider,var(--border))]")}
            aria-label={`From ${who(m.from)}`}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={toggle}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  toggle();
                }
              }}
              className="group/head flex cursor-pointer items-start gap-3 rounded-[6px]"
            >
              <SenderAvatar name={m.from.name ?? ""} address={m.from.address} size={30} />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span
                    className={cn(
                      "truncate text-[14px]",
                      m.unread ? "font-semibold" : "font-medium",
                    )}
                  >
                    {mine ? "Me" : who(m.from)}
                  </span>
                  {open ? (
                    <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] sm:inline">
                      {m.from.address}
                    </span>
                  ) : null}
                  <time
                    dateTime={m.sentAt}
                    title={longDate(m.sentAt)}
                    className="ml-auto shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]"
                  >
                    {open ? longDate(m.sentAt) : shortDate(m.sentAt)}
                  </time>
                </div>
                {open ? (
                  <p className="mt-0.5 truncate text-[12px] text-[var(--text-tertiary)]">
                    to{" "}
                    {[...m.to, ...m.cc].length
                      ? [...m.to, ...m.cc]
                          .map((r) => (me.has(r.address.toLowerCase()) ? "me" : who(r)))
                          .join(", ")
                      : "undisclosed recipients"}
                  </p>
                ) : (
                  <p className="mt-0.5 truncate text-[13px] text-[var(--text-tertiary)]">
                    {m.snippet}
                  </p>
                )}
              </div>
            </div>
            {open ? (
              <div className="mt-3 pl-[42px]">
                <MessageBody message={m} dark={dark} />
                <Attachments message={m} />
                {onReply && !replying && i === messages.length - 1 ? (
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => onReply("reply", m)}>
                      <Reply size={14} /> Reply
                    </Button>
                    {[...m.to, ...m.cc].length > 1 ? (
                      <Button size="sm" variant="outline" onClick={() => onReply("replyAll", m)}>
                        <ReplyAll size={14} /> Reply all
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => onReply("forward", m)}>
                      <CornerUpRight size={14} /> Forward
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

function Attachments({ message }: { message: MessageDTO }) {
  const files = message.attachments.filter((a) => !a.inline);
  if (!files.length) return null;
  return (
    <ul className="mt-4 flex flex-wrap gap-2">
      {files.map((a) => (
        <li key={a.index}>
          <a
            href={`/api/mail/attachments/${message.id}/${a.index}`}
            download={a.filename}
            className="easel-hover flex max-w-[280px] items-center gap-2 rounded-[8px] border border-[var(--border)] px-2.5 py-1.5 text-[13px] hover:bg-[var(--bg-hover)]"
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
  );
}

export function DraftCard({ detail }: { detail: Extract<MailRowDetail, { kind: "draft" }> }) {
  const d = detail.draft;
  const scheduled = d.sendAt && d.sendState === "scheduled";
  const failed = d.sendState === "failed";
  return (
    <section className="flex items-center gap-3 rounded-[10px] bg-[var(--bg-secondary)] px-4 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-primary)] text-[var(--text-secondary)]">
        {scheduled ? <Clock size={15} /> : <Pencil size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium">
          {failed
            ? "This scheduled email didn’t go out"
            : scheduled
              ? `Scheduled for ${longDate(d.sendAt!)}`
              : "Draft"}
        </p>
        <p className="truncate text-[13px] text-[var(--text-tertiary)]">
          {d.to.length ? `To ${d.to.map(who).join(", ")}` : "No recipients yet"}
          {failed && d.sendError ? ` · ${d.sendError}` : ""}
        </p>
      </div>
      <Button size="sm" variant="primary" onClick={() => openCompose(initFromDraft(d))}>
        {scheduled ? "Edit" : "Continue writing"}
      </Button>
    </section>
  );
}

export function SharedNote({ detail }: { detail: MessageDetail }) {
  if (!detail.shared) return null;
  return (
    <p className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-secondary)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
      <Mail size={14} className="shrink-0 text-[var(--text-tertiary)]" />
      {detail.owner?.name
        ? `${detail.owner.name} shared this email with you.`
        : "This email was shared with you."}
    </p>
  );
}
