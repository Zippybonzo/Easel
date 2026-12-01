"use client";

import { cn } from "@/lib/cn";
import { textColorVar } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { blocksPlainText, isEmptyBlocks } from "@/lib/mail/html";
import type {
  AccountDTO,
  DraftDTO,
  LabelDTO,
  Recipient,
  SendInput,
  SnippetDTO,
} from "@/lib/mail/types";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import {
  ChevronDown,
  Maximize2,
  Minus,
  MoreHorizontal,
  SendHorizontal,
  Trash2,
  X,
} from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ComposeWindow,
  closeCompose,
  minimiseCompose,
  restoreCompose,
  toggleExpandCompose,
} from "./compose-store";
import { MailEditor, type MailEditorHandle } from "./mail-editor";
import { RecipientField } from "./recipient-field";
import { isValidAddress } from "./recipients";
import { deleteDraft, draftFromSend, saveDraft, sendWithUndo } from "./send";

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

const hasContent = (s: {
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  blocks: unknown[];
}) =>
  s.to.length > 0 ||
  s.cc.length > 0 ||
  s.bcc.length > 0 ||
  s.subject.trim() !== "" ||
  !isEmptyBlocks(s.blocks);

const withoutIds = (blocks: unknown[]): unknown[] => JSON.parse(JSON.stringify(blocks));

type SaveState = "idle" | "saving" | "saved" | "error";

export function ComposeWindowView({
  win,
  accounts,
  snippets,
  onSent,
  onDraftsChanged,
  mobile,
  position,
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
}) {
  const { init } = win;
  const { toast, dismiss } = useToast();
  const confirm = useConfirm();

  const resumed = Boolean(init.draftId);
  const firstAccount = useMemo(() => {
    const wanted = init.accountId ?? readLastFrom();
    return accounts.find((a) => a.id === wanted) ?? accounts[0] ?? null;
  }, [accounts, init.accountId]);

  const [accountId, setAccountId] = useState<string | null>(firstAccount?.id ?? null);
  const [to, setTo] = useState<Recipient[]>(init.to ?? []);
  const [cc, setCc] = useState<Recipient[]>(init.cc ?? []);
  const [bcc, setBcc] = useState<Recipient[]>(init.bcc ?? []);
  const [showCc, setShowCc] = useState((init.cc?.length ?? 0) > 0);
  const [showBcc, setShowBcc] = useState((init.bcc?.length ?? 0) > 0);
  const [subject, setSubject] = useState(init.subject ?? "");
  const [save, setSave] = useState<SaveState>("idle");
  const blocksRef = useRef<unknown[]>(init.blocks ?? []);
  const editorRef = useRef<MailEditorHandle | null>(null);
  const toRef = useRef<HTMLInputElement | null>(null);
  const subjectRef = useRef<HTMLInputElement | null>(null);
  const account = accounts.find((a) => a.id === accountId) ?? null;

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

  const stateRef = useRef({ to, cc, bcc, subject, accountId });
  stateRef.current = { to, cc, bcc, subject, accountId };

  // ── Draft autosave ──
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saved = useRef(resumed);
  const inFlight = useRef<Promise<void>>(Promise.resolve());
  const dead = useRef(false);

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
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  }, [flush]);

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

  // ── Focus: To for new mail, the body for replies; the body when brought back from the stack ──
  const shownBefore = useRef(false);
  useEffect(() => {
    if (win.minimised) return;
    const again = shownBefore.current;
    shownBefore.current = true;
    const id = requestAnimationFrame(() => {
      if (again || win.reply || (to.length > 0 && subject)) editorRef.current?.focus("end");
      else toRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [win.minimised]);

  // ── Actions ──
  const changeAccount = (next: AccountDTO) => {
    if (next.id === accountId) return;
    editorRef.current?.swapSignature(signatureOf.current, next.signature ?? null);
    signatureOf.current = next.signature ?? null;
    setAccountId(next.id);
    writeLastFrom(next.id);
  };

  const close = async () => {
    const draft = snapshot();
    dead.current = false;
    if (hasContent(draft)) {
      await flush();
      toast("Draft saved", { duration: 1800 });
    } else if (saved.current) {
      await deleteDraft(win.id);
      onDraftsChanged?.();
    }
    dead.current = true;
    closeCompose(win.id);
  };

  const discard = async () => {
    dead.current = true;
    if (timer.current) clearTimeout(timer.current);
    await inFlight.current;
    if (saved.current) {
      await deleteDraft(win.id);
      onDraftsChanged?.();
    }
    closeCompose(win.id);
  };

  const send = async () => {
    const s = stateRef.current;
    const everyone = [...s.to, ...s.cc, ...s.bcc];
    const blocks = withoutIds(blocksRef.current);
    if (!s.accountId) return void toast("Connect an account to send from.", { tone: "error" });
    if (!everyone.length) {
      toRef.current?.focus();
      return void toast("Add someone to send this to.", { tone: "error" });
    }
    const bad = everyone.find((r) => !isValidAddress(r.address));
    if (bad) return void toast(`“${bad.address}” isn’t a valid email address.`, { tone: "error" });
    if (isEmptyBlocks(blocks) && !s.subject.trim())
      return void toast("There’s nothing to send yet.", { tone: "error" });
    if (!s.subject.trim()) {
      const ok = await confirm({
        title: "Send without a subject?",
        description: "This message has no subject line.",
        confirmLabel: "Send anyway",
        destructive: false,
      });
      if (!ok) return void subjectRef.current?.focus();
    }
    const input: SendInput = {
      draftId: saved.current || hasContent(snapshot()) ? win.id : null,
      accountId: s.accountId,
      to: s.to,
      cc: s.cc,
      bcc: s.bcc,
      subject: s.subject.trim(),
      blocks,
      threadId: init.threadId ?? null,
      replyToMessageId: init.replyToMessageId ?? null,
    };
    // The draft is kept on the server until the mail has actually gone: Undo and a failed
    // send both need it back. Make sure it is current, then let the window go.
    if (timer.current) clearTimeout(timer.current);
    await saveDraft(win.id, draftFromSend(input)).catch(() => {});
    dead.current = true;
    closeCompose(win.id);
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

  const title = subject.trim() || "New message";
  const hidden = win.minimised;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      if (
        (e.target as HTMLElement).closest?.(
          "[role='listbox'], .bn-suggestion-menu, [data-radix-popper-content-wrapper]",
        )
      )
        return;
      e.preventDefault();
      if (hasContent(snapshot())) minimiseCompose(win.id);
      else void discard();
    } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void send();
    }
  };

  const bar = (
    <div
      className="easel-compose-bar pointer-events-auto flex h-[38px] w-[240px] shrink-0 items-center gap-1 rounded-t-[10px] border border-b-0 border-[var(--border-default)] bg-[var(--bg-primary)] pl-3 pr-1.5 text-[13px] max-md:hidden"
      style={{ boxShadow: "var(--shadow-popover)", order: position }}
      data-position={position}
    >
      <button
        type="button"
        className="min-w-0 flex-1 truncate text-left font-medium text-[var(--text-primary)]"
        onClick={() => restoreCompose(win.id)}
      >
        {title}
      </button>
      <button
        type="button"
        aria-label="Close"
        className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        onClick={() => void close()}
      >
        <X size={14} />
      </button>
    </div>
  );

  return (
    <>
      {hidden ? bar : null}
      {win.expanded && !mobile && !hidden ? (
        <div
          className="pointer-events-auto fixed inset-0 z-[-1] bg-black/30"
          aria-hidden
          onClick={() => toggleExpandCompose(win.id)}
        />
      ) : null}
      <section
        aria-label={title}
        onKeyDown={onKeyDown}
        hidden={hidden}
        className={cn(
          "easel-compose pointer-events-auto flex flex-col overflow-hidden border border-[var(--border-default)] bg-[var(--bg-primary)] [&[hidden]]:hidden",
          mobile
            ? "fixed inset-0 z-[1] rounded-none border-0"
            : win.expanded
              ? "fixed left-1/2 top-1/2 h-[min(780px,calc(100vh-64px))] w-[min(860px,calc(100vw-64px))] -translate-x-1/2 -translate-y-1/2 rounded-[12px]"
              : "h-[min(560px,calc(100vh-96px))] w-[min(560px,calc(100vw-24px))] shrink-0 rounded-t-[10px]",
        )}
        style={{ boxShadow: "var(--shadow-popover)", order: position }}
      >
        <header className="flex h-[38px] shrink-0 items-center gap-1 border-b border-[var(--border-default)] pl-3 pr-1.5">
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--text-primary)]">
            {title}
          </span>
          <span className="mr-1 text-[12px] text-[var(--text-tertiary)]" aria-live="polite">
            {save === "saving"
              ? "Saving…"
              : save === "saved"
                ? "Saved"
                : save === "error"
                  ? "Couldn’t save"
                  : ""}
          </span>
          {!mobile ? (
            <>
              <Tooltip label="Minimise">
                <button
                  type="button"
                  aria-label="Minimise"
                  className={chromeButton}
                  onClick={() => minimiseCompose(win.id)}
                >
                  <Minus size={14} />
                </button>
              </Tooltip>
              <Tooltip label={win.expanded ? "Shrink" : "Full screen"}>
                <button
                  type="button"
                  aria-label={win.expanded ? "Shrink" : "Full screen"}
                  className={chromeButton}
                  onClick={() => toggleExpandCompose(win.id)}
                >
                  <Maximize2 size={13} />
                </button>
              </Tooltip>
            </>
          ) : null}
          <Tooltip label="Save and close">
            <button
              type="button"
              aria-label="Close"
              className={chromeButton}
              onClick={() => void close()}
            >
              <X size={14} />
            </button>
          </Tooltip>
        </header>

        <div className="shrink-0">
          <div className="flex min-h-[34px] items-center gap-2 border-b border-[var(--border-default)] px-3">
            <span className="w-7 shrink-0 text-[13px] text-[var(--text-tertiary)]">From</span>
            <FromPicker accounts={accounts} value={account} onChange={changeAccount} />
          </div>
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
          <div className="flex min-h-[34px] items-center gap-2 border-b border-[var(--border-default)] px-3">
            <input
              ref={subjectRef}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              aria-label="Subject"
              className="h-[32px] min-w-0 flex-1 bg-transparent text-[15px] font-medium outline-none placeholder:font-normal placeholder:text-[var(--text-tertiary)]"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  editorRef.current?.focus("start");
                }
              }}
            />
          </div>
        </div>

        <div
          className="easel-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-3 pt-2"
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
              touch();
            }}
            onSubmit={() => void send()}
            className="min-h-[160px]"
          />
          {win.reply ? (
            <div
              className="mt-2 inline-flex h-[20px] items-center rounded-[4px] bg-[var(--bg-hover)] px-2 text-[13px] leading-none tracking-widest text-[var(--text-secondary)]"
              title="The message you’re replying to is quoted below your reply"
              aria-label="The original message is quoted below your reply"
            >
              •••
            </div>
          ) : null}
        </div>

        <footer className="flex h-[48px] shrink-0 items-center gap-2 border-t border-[var(--border-default)] px-3">
          <Tooltip label="Send" shortcut="mod+Enter" side="top">
            <Button variant="primary" size="md" onClick={() => void send()} className="pl-3 pr-3.5">
              <SendHorizontal size={14} /> Send
            </Button>
          </Tooltip>
          <span className="hidden text-[12px] text-[var(--text-tertiary)] sm:inline">
            Type <kbd className="easel-kbd">/</kbd> for blocks
          </span>
          <div className="flex-1" />
          <Tooltip label="Discard draft" side="top">
            <button
              type="button"
              aria-label="Discard draft"
              className={chromeButton}
              onClick={() => void discard()}
            >
              <Trash2 size={15} />
            </button>
          </Tooltip>
        </footer>
      </section>
    </>
  );
}

const chromeButton =
  "flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

function LinkButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-[4px] px-1 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
    >
      {children}
    </button>
  );
}

function FromPicker({
  accounts,
  value,
  onChange,
}: {
  accounts: AccountDTO[];
  value: AccountDTO | null;
  onChange: (a: AccountDTO) => void;
}) {
  const [open, setOpen] = useState(false);
  const groups = [
    { title: "Gmail", list: accounts.filter((a) => a.kind === "gmail") },
    { title: "Addresses", list: accounts.filter((a) => a.kind === "worker") },
  ].filter((g) => g.list.length);
  if (!value)
    return <span className="text-[14px] text-[var(--text-tertiary)]">No account connected</span>;
  const single = accounts.length === 1;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={single}>
        <button
          type="button"
          className="-ml-1 flex h-[26px] min-w-0 items-center gap-1.5 rounded-[6px] px-1.5 text-[14px] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
        >
          <Dot color={value.color} />
          <span className="truncate">{value.address}</span>
          {!single ? (
            <ChevronDown size={12} className="shrink-0 text-[var(--text-tertiary)]" />
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-1">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
              {g.title}
            </div>
            {g.list.map((a) => (
              <button
                key={a.id}
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)]",
                  a.id === value.id ? "bg-[var(--bg-hover)]" : "",
                )}
                onClick={() => {
                  onChange(a);
                  setOpen(false);
                }}
              >
                <Dot color={a.color} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{a.address}</span>
                  {a.name && a.name !== a.address ? (
                    <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                      {a.name}
                    </span>
                  ) : null}
                </span>
              </button>
            ))}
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
