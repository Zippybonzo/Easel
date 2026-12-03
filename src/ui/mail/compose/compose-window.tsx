"use client";

import { cn } from "@/lib/cn";
import { textColorVar } from "@/lib/colors";
import { ApiError, apiGet } from "@/lib/fetcher";
import { blocksPlainText, isEmptyBlocks } from "@/lib/mail/html";
import type {
  AccountDTO,
  LabelDTO,
  MailAttachmentRef,
  QuoteDTO,
  Recipient,
  SendInput,
  SnippetDTO,
} from "@/lib/mail/types";
import { useConfirm } from "@/ui/confirm";
import { Calendar, useCalendarMonth } from "@/ui/date-picker";
import {
  AlertCircle,
  CalendarClock,
  ChevronDown,
  Clock,
  CornerUpRight,
  Maximize2,
  Minus,
  Paperclip,
  Reply,
  Scissors,
  SendHorizontal,
  Trash2,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ComposeAiMenu } from "./ai-menu";
import { AttachmentStrip, useComposeAttachments } from "./attachments";
import {
  type ComposeInit,
  type ComposeWindow,
  closeCompose,
  getWindows,
  minimiseCompose,
  restoreCompose,
  toggleExpandCompose,
  undockCompose,
} from "./compose-store";
import { MailEditor, type MailEditorHandle } from "./mail-editor";
import { namePasted, routeFiles, transferFiles } from "./paste";
import { RecipientField } from "./recipient-field";
import { isValidAddress } from "./recipients";
import { formatSendAt, mentionsMissingAttachment, parseClock, schedulePresets } from "./schedule";
import {
  deleteDraft,
  draftFromSend,
  saveDraft,
  scheduleWithUndo,
  sendWithUndo,
  unschedule,
} from "./send";
import "./compose.css";

const FROM_KEY = "easel:mail:from";
const AUTOSAVE_MS = 800;

const readLastFrom = (): string | null => {
  try {
    return localStorage.getItem(FROM_KEY);
  } catch {
    return null;
  }
};
const writeLastFrom = (id: string) => {
  try {
    localStorage.setItem(FROM_KEY, id);
  } catch {}
};

type Snapshot = {
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  blocks: unknown[];
  attachments?: MailAttachmentRef[];
};

const hasContent = (s: Snapshot) =>
  s.to.length > 0 ||
  s.cc.length > 0 ||
  s.bcc.length > 0 ||
  s.subject.trim() !== "" ||
  !isEmptyBlocks(s.blocks) ||
  (s.attachments?.length ?? 0) > 0;

const withoutIds = (blocks: unknown[]): unknown[] => JSON.parse(JSON.stringify(blocks));

type SaveState = "idle" | "saving" | "saved" | "error";

const isMac = () => typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

export function ComposeWindowView({
  win,
  accounts,
  snippets,
  onSent,
  onDraftsChanged,
  mobile,
  position,
  variant = "floating",
}: {
  win: ComposeWindow;
  accounts: AccountDTO[];
  snippets: SnippetDTO[];
  labels?: LabelDTO[];
  onSent?: () => void;
  onDraftsChanged?: () => void;
  mobile: boolean;
  /** 0 is the corner; minimised windows count outwards from it. */
  position: number;
  /** In the corner (the host), or docked under the conversation in the open email. */
  variant?: "floating" | "inline";
}) {
  const inline = variant === "inline";
  const { init } = win;
  const { toast, dismiss } = useToast();
  const confirm = useConfirm();

  const resumed = Boolean(init.draftId);
  // Only addresses that can send are offered: a request still waiting for approval can't.
  const senders = useMemo(
    () => accounts.filter((a) => a.status !== "pending" && a.kind !== "retired"),
    [accounts],
  );
  const firstAccount = useMemo(() => {
    const wanted = init.accountId ?? readLastFrom()?.split("|")[0];
    return senders.find((a) => a.id === wanted) ?? senders[0] ?? null;
  }, [senders, init.accountId]);

  const [accountId, setAccountId] = useState<string | null>(firstAccount?.id ?? null);
  // Sending as one of the account's "send mail as" aliases (Gmail), rather than its own address.
  const [fromAlias, setFromAlias] = useState<string | null>(() => {
    const last = readLastFrom();
    const alias = last?.includes("|") ? last.split("|")[1]! : null;
    return alias && firstAccount?.aliases?.some((a) => a.address === alias) ? alias : null;
  });
  const [to, setTo] = useState<Recipient[]>(init.to ?? []);
  const [cc, setCc] = useState<Recipient[]>(init.cc ?? []);
  const [bcc, setBcc] = useState<Recipient[]>(init.bcc ?? []);
  const [showCc, setShowCc] = useState((init.cc?.length ?? 0) > 0);
  const [showBcc, setShowBcc] = useState((init.bcc?.length ?? 0) > 0);
  const [subject, setSubject] = useState(init.subject ?? "");
  const [save, setSave] = useState<SaveState>("idle");
  const [schedule, setSchedule] = useState({
    at: init.sendState === "scheduled" ? (init.sendAt ?? null) : null,
    failed: init.sendState === "failed" ? (init.sendError ?? "It couldn’t be sent") : null,
  });
  const [dragging, setDragging] = useState(false);
  const [picking, setPicking] = useState(false);
  const blocksRef = useRef<unknown[]>(init.blocks ?? []);
  const editorRef = useRef<MailEditorHandle | null>(null);
  const toRef = useRef<HTMLInputElement | null>(null);
  const subjectRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const account = senders.find((a) => a.id === accountId) ?? null;

  // A signature is part of the body, so it can be edited, moved or deleted like any text. New
  // mail and replies start with the account's; a resumed draft keeps whatever it had.
  const initialBlocks = useMemo(() => {
    const body = init.blocks ?? [];
    if (resumed || !firstAccount?.signature?.length) return body;
    return [
      ...(body.length ? body : [{ type: "paragraph" }]),
      { type: "paragraph" },
      ...firstAccount.signature,
    ];
  }, []);
  const signatureOf = useRef<unknown[] | null>(!resumed ? (firstAccount?.signature ?? null) : null);
  // Whether the person has changed anything yet: a reply that was only opened is no draft.
  const edited = useRef(false);
  const bodyEdited = useRef(false);

  // ── Draft autosave ──
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saved = useRef(resumed);
  const inFlight = useRef<Promise<void>>(Promise.resolve());
  const dead = useRef(false);
  const attachmentsRef = useRef<MailAttachmentRef[]>(init.attachments ?? []);

  const touchRef = useRef<() => void>(() => {});
  const attachments = useComposeAttachments(
    init.attachments,
    (list) => {
      attachmentsRef.current = list;
      touchRef.current();
    },
    (message) => toast(message, { tone: "error" }),
  );

  const stateRef = useRef({ to, cc, bcc, subject, accountId, fromAlias });
  stateRef.current = { to, cc, bcc, subject, accountId, fromAlias };

  const snapshot = useCallback(() => {
    const s = stateRef.current;
    return {
      accountId: s.accountId,
      threadId: init.threadId ?? null,
      replyToMessageId: init.replyToMessageId ?? null,
      to: s.to,
      cc: s.cc,
      bcc: s.bcc,
      subject: s.subject,
      blocks: blocksRef.current,
      attachments: attachmentsRef.current,
    };
  }, [init.threadId, init.replyToMessageId]);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (dead.current) return;
    const draft = snapshot();
    if (!hasContent(draft)) {
      if (saved.current) {
        saved.current = false;
        await deleteDraft(win.id);
        onDraftsChanged?.();
      }
      setSave("idle");
      return;
    }
    setSave("saving");
    inFlight.current = inFlight.current.then(async () => {
      try {
        await saveDraft(win.id, draft);
        saved.current = true;
        if (!dead.current) setSave("saved");
        onDraftsChanged?.();
      } catch {
        if (!dead.current) setSave("error");
      }
    });
    await inFlight.current;
  }, [snapshot, win.id, onDraftsChanged]);

  const touch = useCallback(() => {
    edited.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  }, [flush]);
  touchRef.current = touch;

  const mounted = useRef(false);
  // Anything the person changes (recipients, subject, sender) schedules a save.
  useEffect(() => {
    if (mounted.current) touch();
    else mounted.current = true;
  }, [to, cc, bcc, subject, accountId]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /** What was written, as what reopening it needs (a draft of this window's id). */
  const asInit = (): ComposeInit => {
    const s = stateRef.current;
    return {
      ...init,
      accountId: s.accountId ?? undefined,
      to: s.to,
      cc: s.cc,
      bcc: s.bcc,
      subject: s.subject,
      // Untouched, the editor still holds what it started with (the signature included).
      blocks: bodyEdited.current ? blocksRef.current : initialBlocks,
      attachments: attachmentsRef.current,
      draftId: win.id,
    };
  };
  const asInitRef = useRef(asInit);
  asInitRef.current = asInit;
  const handedOff = useRef(false);

  // A docked reply whose email closed (or gave way to the next one, or to another reply)
  // moves to the corner with what was written; one that was only opened just goes. Decided a
  // tick later, so a remount (React's strict mode) doesn't count as leaving.
  const alive = useRef(false);
  useEffect(() => {
    if (!inline) return;
    alive.current = true;
    return () => {
      alive.current = false;
      setTimeout(() => {
        if (alive.current || handedOff.current || dead.current) return;
        if (!getWindows().some((w) => w.id === win.id)) return;
        handedOff.current = true;
        if (edited.current && hasContent(snapshot())) {
          void flush();
          undockCompose(win.id, asInitRef.current(), true);
          return;
        }
        dead.current = true;
        if (timer.current) clearTimeout(timer.current);
        closeCompose(win.id);
        if (saved.current) void deleteDraft(win.id).then(() => onDraftsChanged?.());
      }, 0);
    };
  }, []);

  /** Docked → the corner, in front, to keep writing with every field. */
  const popOut = () => {
    handedOff.current = true;
    if (edited.current) void flush();
    undockCompose(win.id, asInit(), false);
  };

  // ── Focus: To for new mail, the body for replies; the body when brought back from the stack ──
  const shownBefore = useRef(false);
  useEffect(() => {
    if (win.minimised) return;
    const again = shownBefore.current;
    shownBefore.current = true;
    const body = again || win.reply || (to.length > 0 && subject);
    if (inline) sectionRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    // The editor mounts its view a frame or two after the window: keep trying for a moment
    // until the caret is really in it, so the first keys typed land in the message.
    let tries = 0;
    let id = 0;
    const attempt = () => {
      if (body) editorRef.current?.focus("end");
      else toRef.current?.focus();
      const landed = !!sectionRef.current?.contains(document.activeElement);
      if (!landed && ++tries < 20) id = requestAnimationFrame(attempt);
    };
    id = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(id);
  }, [win.minimised]);

  // ── Actions ──
  const changeAccount = (next: AccountDTO, alias: string | null = null) => {
    setFromAlias(alias);
    writeLastFrom(alias ? `${next.id}|${alias}` : next.id);
    if (next.id === accountId) return;
    editorRef.current?.swapSignature(signatureOf.current, next.signature ?? null);
    signatureOf.current = next.signature ?? null;
    setAccountId(next.id);
  };

  const close = async () => {
    // A docked reply that was only opened closes without leaving a draft behind.
    if (inline && !edited.current) return void discard();
    const draft = snapshot();
    if (hasContent(draft)) {
      await flush();
      if (!schedule.at) toast("Draft saved", { duration: 1800 });
    } else if (saved.current) {
      await deleteDraft(win.id);
      onDraftsChanged?.();
    }
    dead.current = true;
    closeCompose(win.id);
  };

  const discard = async () => {
    if (schedule.at) {
      const ok = await confirm({
        title: "Discard this scheduled message?",
        description: `It was going out ${formatSendAt(schedule.at)}. It won’t be sent.`,
        confirmLabel: "Discard",
        destructive: true,
      });
      if (!ok) return;
    }
    dead.current = true;
    if (timer.current) clearTimeout(timer.current);
    await inFlight.current;
    if (saved.current) {
      await deleteDraft(win.id);
      onDraftsChanged?.();
    }
    closeCompose(win.id);
  };

  /** Checks the message can go; returns what to send, or null (and says why). */
  const prepare = async (): Promise<SendInput | null> => {
    const s = stateRef.current;
    const everyone = [...s.to, ...s.cc, ...s.bcc];
    const blocks = withoutIds(blocksRef.current);
    if (!s.accountId) {
      toast("Connect an account to send from.", { tone: "error" });
      return null;
    }
    if (!everyone.length) {
      toRef.current?.focus();
      toast("Add someone to send this to.", { tone: "error" });
      return null;
    }
    const bad = everyone.find((r) => !isValidAddress(r.address));
    if (bad) {
      toast(`“${bad.address}” isn’t a valid email address.`, { tone: "error" });
      return null;
    }
    if (attachments.uploading || editorRef.current?.uploading()) {
      toast("Hang on, an attachment is still uploading.", { tone: "error" });
      return null;
    }
    if (attachments.items.some((a) => a.error)) {
      toast("Remove the attachment that didn’t upload, or attach it again.", { tone: "error" });
      return null;
    }
    const files = attachments.ready;
    if (isEmptyBlocks(blocks) && !s.subject.trim() && !files.length) {
      toast("There’s nothing to send yet.", { tone: "error" });
      return null;
    }
    if (!s.subject.trim()) {
      const ok = await confirm({
        title: "Send without a subject?",
        description: "This message has no subject line.",
        confirmLabel: "Send anyway",
        destructive: false,
      });
      if (!ok) {
        subjectRef.current?.focus();
        return null;
      }
    }
    if (mentionsMissingAttachment(s.subject, blocksPlainText(blocks), files.length)) {
      const ok = await confirm({
        title: "Did you mean to attach something?",
        description: "Your message mentions an attachment, but nothing is attached.",
        confirmLabel: "Send anyway",
        cancelLabel: "Go back",
        destructive: false,
      });
      if (!ok) return null;
    }
    return {
      draftId: win.id,
      accountId: s.accountId,
      fromAddress: s.fromAlias,
      to: s.to,
      cc: s.cc,
      bcc: s.bcc,
      subject: s.subject.trim(),
      blocks,
      attachments: files,
      threadId: init.threadId ?? null,
      replyToMessageId: init.replyToMessageId ?? null,
    };
  };

  /** The window goes; the server keeps the draft until the mail is out. */
  const leave = () => {
    if (timer.current) clearTimeout(timer.current);
    dead.current = true;
    closeCompose(win.id);
  };

  const send = async () => {
    const input = await prepare();
    if (!input) return;
    // A scheduled draft sent now stops being scheduled first, so it can't go twice.
    if (schedule.at) await unschedule(win.id).catch(() => {});
    // Undo and a failed send both need the draft back: make sure it is current.
    await saveDraft(win.id, draftFromSend(input)).catch(() => {});
    leave();
    sendWithUndo(
      input,
      { toast, dismiss },
      {
        onSent: () => {
          onSent?.();
          onDraftsChanged?.();
        },
      },
    );
  };

  const sendLater = async (at: Date) => {
    if (at.getTime() < Date.now() + 60_000)
      return void toast("Pick a time at least a minute from now.", { tone: "error" });
    const input = await prepare();
    if (!input) return;
    setPicking(false);
    leave();
    await scheduleWithUndo(win.id, at, input, { toast, dismiss }, { onScheduled: onDraftsChanged });
  };

  const cancelSchedule = async () => {
    try {
      await unschedule(win.id);
      setSchedule({ at: null, failed: null });
      onDraftsChanged?.();
      toast("It won’t be sent. It’s a draft again.", { duration: 2500 });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t cancel it", { tone: "error" });
    }
  };

  const attach = (files: File[]) => {
    if (files.length) attachments.add(files);
  };

  const forward = !init.replyToMessageId;
  const title = inline
    ? forward
      ? "Forward"
      : to.length
        ? `Reply to ${to.map((r) => r.name?.trim() || r.address).join(", ")}`
        : "Reply"
    : subject.trim() || "New message";
  const hidden = !inline && win.minimised;
  const mod = isMac() ? "⌘" : "Ctrl";

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      if (
        (e.target as HTMLElement).closest?.(
          "[role='listbox'], .bn-suggestion-menu, [data-radix-popper-content-wrapper]",
        )
      )
        return;
      e.preventDefault();
      if (inline) {
        if (!edited.current) void discard();
        return;
      }
      if (win.expanded) toggleExpandCompose(win.id);
      else if (hasContent(snapshot())) minimiseCompose(win.id);
      else void discard();
    } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void send();
    }
  };

  // Pasted and dropped files: images that can travel in the body go there, the rest in the
  // strip (./paste.ts). Handled here, in the capture phase, before the editor or a field sees it.
  const intercept = (e: React.ClipboardEvent | React.DragEvent, data: DataTransfer | null) => {
    const files = transferFiles(data);
    const inBody = !!(e.target as Element | null)?.closest?.(".bn-editor");
    const route = routeFiles({
      files: e.type === "paste" ? namePasted(files) : files,
      html: data?.getData("text/html") ?? "",
      inBody,
      inlineCount: editorRef.current?.imageCount() ?? 0,
    });
    if (route.passThrough) return;
    e.preventDefault();
    e.stopPropagation();
    if (route.inline.length)
      editorRef.current?.insertImages(
        route.inline,
        "clientX" in e ? { x: e.clientX, y: e.clientY } : undefined,
      );
    attach(route.strip);
  };

  const bar = (
    <div
      className="easel-compose-bar pointer-events-auto flex h-[40px] w-[248px] shrink-0 items-center gap-1 rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] pl-3 pr-1.5 text-[13px] max-md:hidden"
      style={{ boxShadow: "var(--shadow-popover)", order: position }}
      data-position={position}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left font-medium text-[var(--text-primary)]"
        onClick={() => restoreCompose(win.id)}
      >
        {schedule.at ? (
          <CalendarClock size={13} className="shrink-0 text-[var(--accent-text)]" />
        ) : null}
        <span className="truncate">{title}</span>
      </button>
      <button
        type="button"
        aria-label="Close"
        className={chromeButton}
        onClick={() => void close()}
      >
        <X size={14} />
      </button>
    </div>
  );

  const presets = schedulePresets();

  return (
    <>
      {hidden ? bar : null}
      {win.expanded && !inline && !mobile && !hidden ? (
        <div
          className="easel-compose-backdrop pointer-events-auto fixed inset-0 z-[-1] bg-[var(--bg-overlay)]"
          aria-hidden
          onClick={() => toggleExpandCompose(win.id)}
        />
      ) : null}
      <section
        ref={sectionRef}
        aria-label={title}
        data-compose-window=""
        data-inline={inline || undefined}
        onKeyDown={onKeyDown}
        onPasteCapture={(e) => intercept(e, e.clipboardData)}
        onDragOver={(e) => {
          if (!Array.from(e.dataTransfer.types).includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDropCapture={(e) => {
          setDragging(false);
          intercept(e, e.dataTransfer);
        }}
        hidden={hidden}
        data-expanded={(!inline && win.expanded) || undefined}
        className={cn(
          "easel-compose pointer-events-auto relative flex flex-col bg-[var(--bg-primary)] [&[hidden]]:hidden",
          // Docked, it grows with what is written and the reader scrolls; nothing clips the
          // recipient suggestions that open under the To field.
          !inline && "overflow-hidden",
          inline
            ? "w-full rounded-[10px] border border-[var(--border)]"
            : mobile
              ? "fixed inset-0 z-[1] rounded-none"
              : win.expanded
                ? "fixed left-1/2 top-1/2 h-[min(820px,calc(100vh-64px))] w-[min(900px,calc(100vw-64px))] -translate-x-1/2 -translate-y-1/2 rounded-[12px]"
                : "h-[min(620px,calc(100vh-88px))] w-[min(600px,calc(100vw-24px))] shrink-0 rounded-[12px]",
        )}
        style={
          inline
            ? undefined
            : {
                boxShadow: mobile ? undefined : "var(--shadow-compose, var(--shadow-popover))",
                order: position,
              }
        }
      >
        <header
          className={cn(
            "flex shrink-0 items-center gap-1 pr-2",
            inline ? "h-[40px] pl-3" : "h-[44px] pl-4",
          )}
        >
          {inline ? (
            forward ? (
              <CornerUpRight size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            ) : (
              <Reply size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            )
          ) : null}
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-semibold text-[var(--text-primary)]",
              inline ? "text-[13px]" : "text-[14px]",
            )}
          >
            {title}
          </span>
          <span
            className="mr-1 shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]"
            aria-live="polite"
          >
            {save === "saving"
              ? "Saving…"
              : save === "saved"
                ? "Saved"
                : save === "error"
                  ? "Couldn’t save"
                  : ""}
          </span>
          {inline && !mobile ? (
            <Tooltip label="Pop out">
              <button type="button" aria-label="Pop out" className={chromeButton} onClick={popOut}>
                <Maximize2 size={13} />
              </button>
            </Tooltip>
          ) : null}
          {!mobile && !inline ? (
            <>
              <Tooltip label="Minimise">
                <button
                  type="button"
                  aria-label="Minimise"
                  className={chromeButton}
                  onClick={() => minimiseCompose(win.id)}
                >
                  <Minus size={15} />
                </button>
              </Tooltip>
              <Tooltip label={win.expanded ? "Exit full screen" : "Full screen"}>
                <button
                  type="button"
                  aria-label={win.expanded ? "Exit full screen" : "Full screen"}
                  className={chromeButton}
                  onClick={() => toggleExpandCompose(win.id)}
                >
                  <Maximize2 size={13} />
                </button>
              </Tooltip>
            </>
          ) : null}
          <Tooltip label={inline && !edited.current ? "Close" : "Save and close"}>
            <button
              type="button"
              aria-label="Close"
              className={chromeButton}
              onClick={() => void close()}
            >
              <X size={15} />
            </button>
          </Tooltip>
        </header>

        {schedule.at || schedule.failed ? (
          <div
            role="status"
            className={cn(
              "mx-3 mb-1 flex shrink-0 items-center gap-2 rounded-[8px] px-3 py-2 text-[13px]",
              schedule.failed
                ? "bg-[var(--danger-bg,rgba(235,87,87,0.1))] text-[var(--danger-text)]"
                : "bg-[var(--accent-bg)] text-[var(--accent-text)]",
            )}
          >
            {schedule.failed ? (
              <AlertCircle size={15} className="shrink-0" />
            ) : (
              <CalendarClock size={15} className="shrink-0" />
            )}
            <span className="min-w-0 flex-1">
              {schedule.failed
                ? `Not sent: ${schedule.failed}`
                : `Scheduled to send ${formatSendAt(schedule.at!)}`}
            </span>
            {schedule.at ? (
              <button
                type="button"
                className="shrink-0 rounded-[4px] px-1.5 font-medium hover:bg-[var(--accent-bg-hover)]"
                onClick={() => void cancelSchedule()}
              >
                Don’t send
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="easel-compose-fields shrink-0 px-1">
          <FieldRow label="From">
            <FromPicker
              accounts={senders}
              value={account}
              alias={fromAlias}
              onChange={changeAccount}
            />
          </FieldRow>
          <RecipientField
            label="To"
            value={to}
            onChange={setTo}
            inputRef={toRef}
            trailing={
              <>
                {!showCc ? <LinkButton onClick={() => setShowCc(true)}>Cc</LinkButton> : null}
                {!showBcc ? <LinkButton onClick={() => setShowBcc(true)}>Bcc</LinkButton> : null}
              </>
            }
          />
          {showCc ? (
            <RecipientField label="Cc" value={cc} onChange={setCc} autoFocus={!cc.length} />
          ) : null}
          {showBcc ? (
            <RecipientField label="Bcc" value={bcc} onChange={setBcc} autoFocus={!bcc.length} />
          ) : null}
          {inline ? null : (
            <FieldRow label="Subject" htmlFor={`${win.id}-subject`}>
              <input
                id={`${win.id}-subject`}
                ref={subjectRef}
                data-bare=""
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="What’s it about?"
                className="h-[34px] min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-[var(--text-primary)] outline-none placeholder:font-normal placeholder:text-[var(--text-quaternary)]"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    editorRef.current?.focus("start");
                  }
                }}
              />
            </FieldRow>
          )}
        </div>

        <div
          className={cn(
            "easel-compose-body pb-3 pt-3",
            inline ? "px-4" : "easel-scroll min-h-0 flex-1 overflow-y-auto px-5",
          )}
          onClick={(e) => {
            if (e.target === e.currentTarget) editorRef.current?.focus("end");
          }}
        >
          <MailEditor
            initialBlocks={initialBlocks}
            snippets={snippets}
            signature={account?.signature ?? null}
            editorRef={editorRef}
            onChange={(blocks) => {
              blocksRef.current = blocks;
              bodyEdited.current = true;
              touch();
            }}
            onSubmit={() => void send()}
            onUploadError={(message) => toast(message, { tone: "error" })}
            className={inline ? "min-h-[110px]" : "min-h-[180px]"}
            onMentionPerson={(person) => {
              const known = [...to, ...cc, ...bcc].some(
                (r) => r.address.toLowerCase() === person.address.toLowerCase(),
              );
              if (known) return;
              setCc((list) => [...list, person]);
              setShowCc(true);
            }}
          />
          {win.reply && init.replyToMessageId ? (
            <QuotePreview messageId={init.replyToMessageId} />
          ) : null}
        </div>

        <AttachmentStrip items={attachments.items} onRemove={attachments.remove} />

        <footer className="flex h-[56px] shrink-0 items-center gap-1 border-t border-[var(--border)] px-3">
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverAnchor asChild>
              <div className="flex h-[32px] items-stretch overflow-hidden rounded-[6px] bg-[var(--accent-fill)] text-white shadow-[inset_0_-1px_0_rgba(0,0,0,0.1)]">
                <Tooltip label="Send" shortcut="mod+Enter" side="top">
                  <button
                    type="button"
                    onClick={() => void send()}
                    className="flex items-center gap-1.5 pl-3 pr-2.5 text-[14px] font-medium hover:bg-[var(--accent-fill-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
                  >
                    <SendHorizontal size={14} />
                    {schedule.at ? "Send now" : "Send"}
                  </button>
                </Tooltip>
                <span aria-hidden className="w-px bg-white/25" />
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Send later"
                      className="flex w-[28px] items-center justify-center hover:bg-[var(--accent-fill-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
                    >
                      <ChevronDown size={13} />
                    </button>
                  </MenuTrigger>
                  <MenuContent side="top" align="start" className="w-[260px]">
                    <MenuItem icon={<SendHorizontal size={15} />} onSelect={() => void send()}>
                      Send now
                    </MenuItem>
                    <MenuSeparator />
                    <MenuLabel>Send later</MenuLabel>
                    {presets.map((p) => (
                      <MenuItem
                        key={p.key}
                        icon={<Clock size={15} />}
                        hint={formatSendAt(p.at)}
                        onSelect={() => void sendLater(p.at)}
                      >
                        {p.label}
                      </MenuItem>
                    ))}
                    <MenuItem
                      icon={<CalendarClock size={15} />}
                      onSelect={() => setTimeout(() => setPicking(true), 0)}
                    >
                      Pick date & time…
                    </MenuItem>
                  </MenuContent>
                </Menu>
              </div>
            </PopoverAnchor>
            <PopoverContent side="top" align="start" className="w-[284px] p-3">
              <SchedulePicker
                initial={schedule.at}
                onPick={(at) => void sendLater(at)}
                onCancel={() => setPicking(false)}
              />
            </PopoverContent>
          </Popover>

          <ComposeAiMenu
            editorRef={editorRef}
            replyToMessageId={init.replyToMessageId ?? null}
            subject={subject}
            className={footerButton}
          />
          <Tooltip label="Attach files" side="top">
            <button
              type="button"
              aria-label="Attach files"
              className={footerButton}
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip size={16} />
            </button>
          </Tooltip>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              attach(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          {snippets.length ? (
            <Menu>
              <Tooltip label="Insert a snippet" side="top">
                <MenuTrigger asChild>
                  <button type="button" aria-label="Insert a snippet" className={footerButton}>
                    <Scissors size={16} />
                  </button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent side="top" align="start" className="w-[240px]">
                <MenuLabel>Snippets</MenuLabel>
                {snippets.map((s) => (
                  <MenuItem
                    key={s.id}
                    onSelect={() => {
                      editorRef.current?.insert(s.blocks);
                      if (s.subject && !stateRef.current.subject.trim()) setSubject(s.subject);
                    }}
                  >
                    {s.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          ) : null}

          <span className="ml-1 hidden select-none text-[12px] text-[var(--text-tertiary)] sm:inline">
            <kbd className="easel-kbd">{mod}</kbd> <kbd className="easel-kbd">↵</kbd> to send ·{" "}
            <kbd className="easel-kbd">/</kbd> for blocks
          </span>
          <div className="flex-1" />
          <Tooltip label="Discard draft" side="top">
            <button
              type="button"
              aria-label="Discard draft"
              className={footerButton}
              onClick={() => void discard()}
            >
              <Trash2 size={16} />
            </button>
          </Tooltip>
        </footer>

        {dragging ? (
          <div className="easel-compose-drop pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-2 rounded-[10px] border-2 border-dashed border-[var(--accent)] bg-[var(--bg-primary)]/90 text-[14px] font-medium text-[var(--accent-text)]">
            <Paperclip size={22} />
            Drop files to attach
            <span className="text-[12px] font-normal text-[var(--text-tertiary)]">
              Images go into the message
            </span>
          </div>
        ) : null}
      </section>
    </>
  );
}

const chromeButton =
  "flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]";

const footerButton =
  "flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]";

/** A borderless field row with a small muted label, like a page's property rows. */
function FieldRow({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="easel-compose-row flex min-h-[38px] items-center gap-2 px-3">
      <label
        htmlFor={htmlFor}
        className="w-[56px] shrink-0 select-none text-[13px] text-[var(--text-tertiary)]"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

function LinkButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-[4px] px-1.5 py-0.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    >
      {children}
    </button>
  );
}

/** The message being replied to, folded behind "•••" until asked for. */
function QuotePreview({ messageId }: { messageId: string }) {
  const [open, setOpen] = useState(false);
  const [quote, setQuote] = useState<QuoteDTO | null | "error">(null);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && quote === null)
      apiGet<QuoteDTO>(`/api/mail/messages/${messageId}/quote`)
        .then(setQuote)
        .catch(() => setQuote("error"));
  };
  return (
    <div className="mt-3">
      <Tooltip label={open ? "Hide the quoted message" : "Show the quoted message"}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? "Hide the quoted message" : "Show the quoted message"}
          onClick={toggle}
          className="inline-flex h-[18px] items-center rounded-[4px] bg-[var(--bg-hover)] px-2 text-[13px] leading-none tracking-[0.2em] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
        >
          •••
        </button>
      </Tooltip>
      {open ? (
        <blockquote className="easel-compose-quote mt-2 border-l-2 border-[var(--border-strong)] pl-3 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
          {quote === null ? (
            <span className="text-[var(--text-tertiary)]">Loading…</span>
          ) : quote === "error" ? (
            <span className="text-[var(--text-tertiary)]">
              The original message couldn’t be loaded. It will still be quoted when you send.
            </span>
          ) : (
            <>
              <div className="mb-1 text-[var(--text-tertiary)]">{quote.attribution}</div>
              <div className="max-h-[240px] overflow-y-auto whitespace-pre-wrap break-words">
                {quote.text || "(no text)"}
              </div>
            </>
          )}
        </blockquote>
      ) : null}
    </div>
  );
}

/** "Pick date & time": a calendar and a time, in the member's own time zone. */
function SchedulePicker({
  initial,
  onPick,
  onCancel,
}: {
  initial: string | null;
  onPick: (at: Date) => void;
  onCancel: () => void;
}) {
  const start = useMemo(() => {
    const d = initial ? new Date(initial) : new Date(Date.now() + 86_400_000);
    if (!initial) d.setHours(8, 0, 0, 0);
    return d;
  }, [initial]);
  const [day, setDay] = useState({
    y: start.getFullYear(),
    m: start.getMonth() + 1,
    d: start.getDate(),
  });
  const [time, setTime] = useState(
    `${start.getHours()}:${String(start.getMinutes()).padStart(2, "0")}`,
  );
  // The calendar reads its dates in UTC; give it the chosen local day as a UTC date.
  const selected = new Date(Date.UTC(day.y, day.m - 1, day.d)).toISOString();
  const [month, setMonth] = useCalendarMonth(selected);
  const clock = parseClock(time);
  const at = clock ? new Date(day.y, day.m - 1, day.d, clock.h, clock.m) : null;
  const past = !!at && at.getTime() < Date.now() + 60_000;
  return (
    <div className="flex flex-col gap-3">
      <div className="text-[12px] font-medium text-[var(--text-secondary)]">Send later</div>
      <Calendar selected={selected} onSelect={setDay} month={month} onMonthChange={setMonth} />
      <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
        <Clock size={14} />
        <span>Time</span>
        <input
          value={time}
          onChange={(e) => setTime(e.target.value)}
          aria-invalid={!clock}
          className={cn(
            "h-[28px] w-[84px] rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] outline-none focus:shadow-[var(--shadow-focus)]",
            !clock && "text-[var(--danger-text)]",
          )}
          onKeyDown={(e) => {
            if (e.key === "Enter" && at && !past) {
              e.preventDefault();
              onPick(at);
            }
          }}
        />
      </label>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-tertiary)]">
          {!at ? "Enter a time like 8:30" : past ? "That’s in the past" : formatSendAt(at)}
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="h-[28px] rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!at || past}
          onClick={() => at && onPick(at)}
          className="h-[28px] rounded-[6px] bg-[var(--accent-fill)] px-3 text-[13px] font-medium text-white hover:bg-[var(--accent-fill-hover)] disabled:opacity-40"
        >
          Schedule
        </button>
      </div>
    </div>
  );
}

function FromPicker({
  accounts,
  value,
  alias,
  onChange,
}: {
  accounts: AccountDTO[];
  value: AccountDTO | null;
  /** One of `value`'s send-as aliases, when sending as that instead. */
  alias: string | null;
  onChange: (a: AccountDTO, alias: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const groups = [
    { title: "Gmail", list: accounts.filter((a) => a.kind === "gmail") },
    { title: "Outlook", list: accounts.filter((a) => a.kind === "outlook") },
    { title: "Other mail", list: accounts.filter((a) => a.kind === "imap") },
    { title: "Your addresses", list: accounts.filter((a) => a.kind === "worker") },
  ].filter((g) => g.list.length);
  if (!value)
    return (
      <span className="text-[14px] text-[var(--text-tertiary)]">No address to send from yet</span>
    );
  const single = accounts.length === 1 && !value.aliases?.length;
  const shownAlias = alias ? value.aliases?.find((x) => x.address === alias) : null;
  const shownName = shownAlias ? shownAlias.name || value.name : value.name;
  const shownAddress = shownAlias?.address ?? value.address;
  const pill = (
    <span className="flex h-[26px] min-w-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-secondary)] pl-2 pr-2 text-[13px] text-[var(--text-primary)]">
      <Dot color={value.color} />
      {shownName && shownName !== shownAddress ? (
        <span className="shrink-0 font-medium">{shownName}</span>
      ) : null}
      <span className="truncate text-[var(--text-secondary)]">{shownAddress}</span>
      {!single ? <ChevronDown size={12} className="shrink-0 text-[var(--text-tertiary)]" /> : null}
    </span>
  );
  if (single) return pill;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`From ${shownAddress}. Change`}
          className="min-w-0 rounded-full focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)] [&>span]:hover:bg-[var(--bg-hover)]"
        >
          {pill}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[320px] p-1">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="flex h-[28px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
              {g.title}
            </div>
            {g.list.map((a) => (
              <button
                key={a.id}
                type="button"
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-[14px] hover:bg-[var(--bg-hover)]",
                  a.id === value.id && !alias ? "bg-[var(--bg-hover)]" : "",
                )}
                onClick={() => {
                  onChange(a, null);
                  setOpen(false);
                }}
              >
                <Dot color={a.color} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[var(--text-primary)]">{a.address}</span>
                  {a.name && a.name !== a.address ? (
                    <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                      {a.name}
                    </span>
                  ) : null}
                </span>
              </button>
            ))}
            {g.list.flatMap((a) =>
              (a.aliases ?? []).map((x) => (
                <button
                  key={`${a.id}|${x.address}`}
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-[6px] py-1.5 pl-6 pr-2 text-left text-[14px] hover:bg-[var(--bg-hover)]",
                    a.id === value.id && alias === x.address ? "bg-[var(--bg-hover)]" : "",
                  )}
                  onClick={() => {
                    onChange(a, x.address);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[var(--text-primary)]">{x.address}</span>
                    <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                      Send as, through {a.address}
                    </span>
                  </span>
                </button>
              )),
            )}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function Dot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: textColorVar(color) }}
    />
  );
}
