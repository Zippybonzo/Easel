"use client";

import { DatabaseContext } from "@/database/ui/context";
import { cn } from "@/lib/cn";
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
  Reply,
  ReplyAll,
  Sparkles,
  Star,
  Trash2,
} from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useRouter } from "next/navigation";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ColorDot, SenderAvatar } from "./bits";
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

/** A quiet square icon button, the kind Notion puts along a page's top edge. */
function Action({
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

/**
 * The email on its page in the Mail database: who it's from and to, the message itself (sanitised,
 * sandboxed), its attachments, what you can do with it, and the conversation it belongs to. The
 * page's properties sit below it as on any database page, and anything typed in the page body
 * is the member's own notes about the email.
 */
export function EmailPanel({ pageId }: { pageId: string }) {
  const [detail, setDetail] = useState<MailRowDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => {
    apiGet<MailRowDetail>(`/api/mail/rows/${pageId}`)
      .then((d) => {
        setDetail(d);
        setFailed(null);
      })
      .catch((e) => setFailed(e instanceof ApiError ? e.message : "This email couldn’t be loaded"));
  }, [pageId]);

  useEffect(() => {
    setDetail(null);
    load();
    const again = () => load();
    window.addEventListener("easel:mail-changed", again);
    return () => window.removeEventListener("easel:mail-changed", again);
  }, [load]);

  if (failed)
    return (
      <div className="mt-4 rounded-[10px] border border-[var(--border)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
        {failed}
      </div>
    );
  if (!detail)
    return (
      <div className="mt-4 h-[180px] animate-pulse rounded-[10px] border border-[var(--border)] bg-[var(--bg-secondary)]" />
    );
  if (detail.kind === "draft") return <DraftCard detail={detail} />;
  return <MessagePanel detail={detail} onChanged={load} />;
}

function DraftCard({ detail }: { detail: Extract<MailRowDetail, { kind: "draft" }> }) {
  const d = detail.draft;
  const scheduled = d.sendAt && d.sendState === "scheduled";
  const failed = d.sendState === "failed";
  return (
    <section className="mt-4 overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)]">
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-secondary)]">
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
        <Button size="sm" onClick={() => openCompose(initFromDraft(d))}>
          {scheduled ? "Edit" : "Continue writing"}
        </Button>
      </div>
    </section>
  );
}

function MessagePanel({
  detail,
  onChanged,
}: {
  detail: Extract<MailRowDetail, { kind: "message" }>;
  onChanged: () => void;
}) {
  const { message, thread, account, chain } = detail;
  const { toast } = useToast();
  const router = useRouter();
  const database = useContext(DatabaseContext);
  const [summary, setSummary] = useState(thread.summary);
  const [summarising, setSummarising] = useState(false);
  const boot = mailBootstrapSnapshot();
  const accounts: AccountDTO[] = boot?.accounts ?? (account ? [account] : []);
  const me = useMemo(() => new Set(accounts.map((a) => a.address.toLowerCase())), [accounts]);
  const dark =
    typeof document !== "undefined" && document.documentElement.dataset.theme !== "light";
  const from = message.from;
  const recipients = [...message.to, ...message.cc];

  const act = async (patch: ThreadPatch, done: string, undo?: ThreadPatch) => {
    try {
      await apiPatch(`/api/mail/threads/${thread.id}`, patch);
      window.dispatchEvent(new CustomEvent("easel:mail-changed"));
      onChanged();
      toast(
        done,
        undo ? { action: { label: "Undo", onClick: () => void act(undo, "Undone") } } : {},
      );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "That didn’t go through", { tone: "error" });
    }
  };

  const reply = (mode: ReplyMode) => {
    if (!accounts.length) {
      toast("Connect an account to reply", { tone: "error" });
      return;
    }
    openCompose(buildReply(mode, message, thread as ThreadRow, accounts));
  };

  const summarise = async () => {
    setSummarising(true);
    try {
      const res = await apiPost<{ summary: string }>(`/api/mail/threads/${thread.id}/summarize`);
      setSummary(res.summary);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t summarise this", { tone: "error" });
    } finally {
      setSummarising(false);
    }
  };

  const openRow = (rowId: string) => {
    if (database?.openRow) database.openRow(rowId);
    else router.push(`/${rowId}`);
  };

  // Keys while this email is open, as the tooltips promise. Never while typing.
  const keys = useRef({ act, reply, thread });
  keys.current = { act, reply, thread };
  useEffect(() => {
    // "g" then a letter is Mail's go-to; that letter isn't an action here.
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
      if (document.querySelector("[data-compose-host] :focus")) return;
      const { act: run, reply: answer, thread: th } = keys.current;
      const handled = (() => {
        switch (e.key) {
          case "r":
            answer("reply");
            return true;
          case "a":
            answer("replyAll");
            return true;
          case "f":
            answer("forward");
            return true;
          case "e":
            if (th.inInbox) void run({ inInbox: false }, "Archived", { inInbox: true });
            return true;
          case "#":
            void run({ trashed: true }, "Deleted", { trashed: false });
            return true;
          case "s":
            void run({ starred: !th.starred }, th.starred ? "Unstarred" : "Starred");
            return true;
          case "U":
            void run({ unread: true }, "Marked as unread", { unread: false });
            return true;
          default:
            return false;
        }
      })();
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const position = chain.findIndex((c) => c.messageId === message.id);

  return (
    <section
      aria-label="Email"
      className="mt-4 overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_1px_2px_rgba(15,15,15,0.04)]"
    >
      {/* Who, when, and the things you can do */}
      <header className="flex items-start gap-3 border-b border-[var(--border)] px-4 py-3">
        <SenderAvatar name={from.name ?? ""} address={from.address} size={34} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-[14px] font-semibold">
              {me.has(from.address.toLowerCase()) ? "Me" : who(from)}
            </span>
            <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] sm:inline">
              {from.address}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[12px] text-[var(--text-tertiary)]">
            to{" "}
            {recipients.length
              ? recipients.map((r) => (me.has(r.address.toLowerCase()) ? "me" : who(r))).join(", ")
              : "nobody"}
            {" · "}
            <time dateTime={message.sentAt} title={longDate(message.sentAt)}>
              {longDate(message.sentAt)}
            </time>
          </p>
          {account ? (
            <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
              <ColorDot color={account.color} size={7} />
              {account.address}
            </p>
          ) : null}
        </div>
        <div className="-mr-1 flex shrink-0 items-center gap-0.5">
          <Action label="Reply" shortcut="R" onClick={() => reply("reply")}>
            <Reply size={15} />
          </Action>
          <Action label="Reply all" shortcut="A" onClick={() => reply("replyAll")}>
            <ReplyAll size={15} />
          </Action>
          <Action label="Forward" shortcut="F" onClick={() => reply("forward")}>
            <CornerUpRight size={15} />
          </Action>
          <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden />
          {thread.inInbox && !thread.trashed ? (
            <Action
              label="Archive"
              shortcut="E"
              onClick={() => void act({ inInbox: false }, "Archived", { inInbox: true })}
            >
              <Archive size={15} />
            </Action>
          ) : (
            <Action
              label="Move to Inbox"
              onClick={() =>
                void act({ inInbox: true, trashed: false }, "Moved to Inbox", { inInbox: false })
              }
            >
              <Inbox size={15} />
            </Action>
          )}
          <Action
            label={thread.trashed ? "Restore" : "Delete"}
            shortcut="#"
            onClick={() =>
              void act({ trashed: !thread.trashed }, thread.trashed ? "Restored" : "Deleted", {
                trashed: thread.trashed,
              })
            }
          >
            <Trash2 size={15} />
          </Action>
          <Action
            label={thread.starred ? "Unstar" : "Star"}
            shortcut="S"
            active={thread.starred}
            onClick={() =>
              void act({ starred: !thread.starred }, thread.starred ? "Unstarred" : "Starred")
            }
          >
            <Star size={15} />
          </Action>
          <Action
            label="Mark as unread"
            shortcut="⇧U"
            onClick={() => void act({ unread: true }, "Marked as unread", { unread: false })}
          >
            {message.unread ? <MailOpen size={15} /> : <Mail size={15} />}
          </Action>
        </div>
      </header>

      {/* The AI's one line, when there is one or when asked */}
      {summary || boot?.ai ? (
        <div className="flex items-start gap-2 border-b border-[var(--border)] bg-[var(--bg-secondary)] px-4 py-2 text-[13px]">
          <Sparkles
            size={14}
            className="mt-[3px] shrink-0 text-[var(--color-text-purple,#9065b0)]"
          />
          {summary ? (
            <p className="min-w-0 flex-1 text-[var(--text-secondary)]">{summary}</p>
          ) : (
            <button
              type="button"
              onClick={() => void summarise()}
              disabled={summarising}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-60"
            >
              {summarising ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 size={12} className="easel-spin" /> Reading the conversation…
                </span>
              ) : (
                "Summarise this conversation"
              )}
            </button>
          )}
        </div>
      ) : null}

      {/* The message */}
      <div className="px-4 py-4">
        <MessageBody message={message} dark={dark} />
        <Attachments message={message} />
      </div>

      {/* The reply chain */}
      {chain.length > 1 ? (
        <footer className="border-t border-[var(--border)] bg-[var(--bg-secondary)] px-2 py-2">
          <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
            Conversation · {position + 1} of {chain.length}
          </p>
          <ol className="flex flex-col">
            {chain.map((c) => {
              const current = c.messageId === message.id;
              return (
                <li key={c.messageId}>
                  <button
                    type="button"
                    disabled={current || !c.rowId}
                    onClick={() => c.rowId && openRow(c.rowId)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-[6px] px-2 py-1 text-left text-[13px]",
                      current
                        ? "bg-[var(--bg-hover)] font-medium"
                        : "easel-hover hover:bg-[var(--bg-hover)] disabled:opacity-60",
                    )}
                  >
                    <SenderAvatar name={c.from.name ?? ""} address={c.from.address} size={18} />
                    <span className="w-[110px] shrink-0 truncate">
                      {c.outgoing ? "Me" : who(c.from)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[var(--text-tertiary)]">
                      {c.snippet}
                    </span>
                    <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
                      {shortDate(c.sentAt)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </footer>
      ) : null}
    </section>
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
