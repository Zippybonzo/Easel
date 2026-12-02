"use client";

import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import type { PeekRenderProps } from "@/database/database-surface";
import type { RowDTO } from "@/database/types";
import { PropertiesStrip } from "@/database/ui/properties-strip";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPut } from "@/lib/fetcher";
import { useIsMobile } from "@/lib/use-media-query";
import { AiMark } from "@/ui/ai";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar, AvatarStack } from "@/ui/avatar";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Link,
  Maximize2,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  UserPlus,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { inlineWindow, useComposeWindows } from "../compose/compose-store";
import {
  DraftCard,
  EmailActions,
  EmailConversation,
  EmailLabels,
  type EmailMirror,
  EmailSummary,
  type MessageDetail,
  useEmailActions,
  useEmailDetail,
  useEmailKeys,
} from "../email-view";
import { mailChanged, useMailApp } from "./context";
import { readLine } from "./model";
import { hideRows, rowValuesAfter, rowsLeavingView, settleHide, unhide } from "./optimistic";

// The editor is heavy: it loads with the first reply, never with the email.
const InlineCompose = dynamic(
  () => import("../compose/inline-compose").then((m) => m.InlineCompose),
  { ssr: false },
);

/**
 * The email, slid over the list. Content first: the subject, the conversation and a way to
 * answer, with replies written right under the conversation. Sharing brings a teammate in to
 * read it. The database's properties are one click away under Details, never in the way.
 */
export function MailReader({ store, pageId, closing, onClose }: PeekRenderProps) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const asideRef = useRef<HTMLElement | null>(null);
  const { boot, info, refreshBoot } = useMailApp();
  const { detail, failed, reload, setDetail } = useEmailDetail(pageId);
  const message = detail?.kind === "message" ? (detail as MessageDetail) : null;
  const storeRef = useRef(store);
  storeRef.current = store;

  /** The rows of the open email's conversation that the view has loaded. */
  const threadRows = useCallback(
    (rowId: string): RowDTO[] => {
      const s = storeRef.current;
      const all = s.groups ? s.groups.flatMap((g) => g.rows ?? []) : s.rows;
      const own = all.find((r) => r.id === rowId);
      if (!own) return [];
      const key = readLine(own, info).thread;
      return key ? all.filter((r) => r.id === rowId || readLine(r, info).thread === key) : [own];
    },
    [info],
  );

  // A change shows on the list at once: the row's state changes in place, and when the change
  // takes the email out of the view it goes now and the reader moves on to the next one.
  const mirror = useCallback(
    (patch: Parameters<typeof rowValuesAfter>[2], d: MessageDetail): EmailMirror | null => {
      const s = storeRef.current;
      const rows = threadRows(pageId);
      if (!rows.length || !s.view) return null;
      const changes = rows.map((row) => ({ row, values: rowValuesAfter(row, info, patch) }));
      const before = changes.map(({ row, values }) => ({
        pageId: row.id,
        values: Object.fromEntries(Object.keys(values).map((k) => [k, row.values[k]])),
      }));
      const leaving = rowsLeavingView(s, changes);
      s.patchRowsLocally(changes.map((c) => ({ pageId: c.row.id, values: c.values })));
      const token = leaving.length ? hideRows(s.view.id, leaving) : null;
      if (token && leaving.includes(pageId) && d.thread.id === message?.thread.id) {
        const leave = { rowId: pageId, rowIds: leaving, handled: false };
        window.dispatchEvent(new CustomEvent("easel:mail-leave", { detail: leave }));
        if (!leave.handled) onClose();
      }
      return {
        settle: () => {
          if (token) settleHide(token);
        },
        revert: () => {
          if (token) unhide(token);
          storeRef.current.patchRowsLocally(before);
        },
      };
    },
    [threadRows, pageId, info, message?.thread.id, onClose],
  );
  const actions = useEmailActions(message, reload, setDetail, {
    inlineReplies: true,
    mirror,
  });
  useEmailKeys(!!message, message, actions);
  const composeWindows = useComposeWindows();
  const replying = !!message && !!inlineWindow(composeWindows, message.thread.id);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const ai = useAi();
  const { toast } = useToast();
  const row: RowDTO | undefined = useMemo(
    () =>
      store.rows.find((r) => r.id === pageId) ??
      store.groups?.flatMap((g) => g.rows ?? []).find((r) => r.id === pageId),
    [store.rows, store.groups, pageId],
  );

  useEffect(() => {
    asideRef.current?.focus({ preventScroll: true });
  }, []);

  // Opening an email reads it (the server marks it when it is fetched): the list catches up in
  // place, its unread dot gone, and the unread counts follow. No reload of the list for it.
  const readOnce = useRef<string | null>(null);
  useEffect(() => {
    if (!message || readOnce.current === pageId) return;
    readOnce.current = pageId;
    if (message.shared) return;
    const unreadState = info.states.Unread;
    const rows = threadRows(pageId).filter(
      (r) =>
        Array.isArray(r.values[info.props.state]) &&
        r.values[info.props.state].includes(unreadState),
    );
    if (!rows.length) return;
    store.patchRowsLocally(
      rows.map((r) => ({ pageId: r.id, values: rowValuesAfter(r, info, { unread: false }) })),
    );
    void refreshBoot();
  }, [message, pageId, store, info, threadRows, refreshBoot]);

  // The list asks the reader to close when the open email left and nothing is left to show.
  useEffect(() => {
    window.addEventListener("easel:mail-reader-close", onClose);
    return () => window.removeEventListener("easel:mail-reader-close", onClose);
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable='true'], [role=menu], [role=dialog]"))
        return;
      if (document.querySelector("[role=menu], [data-radix-popper-content-wrapper]")) return;
      onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || asideRef.current?.contains(t)) return;
      // Clicking another line opens that one instead (the list handles it).
      if (
        t.closest(
          "[data-mail-line], [data-radix-popper-content-wrapper], [data-radix-portal], [role=dialog], [role=menu], [data-sonner-toast], [data-compose-host]",
        )
      )
        return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose]);

  const step = (dir: 1 | -1) =>
    window.dispatchEvent(new CustomEvent("easel:mail-step", { detail: { dir } }));

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/${pageId}`);
      toast("Link copied. Only people it’s shared with can open it.");
    } catch {
      toast("Couldn’t copy the link", { tone: "error" });
    }
  };

  const subject = message?.message.subject || row?.title || "(no subject)";

  const body = (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-0.5 px-2">
        <Tooltip label="Close" shortcut="Escape">
          <button type="button" aria-label="Close" onClick={onClose} className={topButton}>
            <X size={16} />
          </button>
        </Tooltip>
        <Tooltip label="Previous" shortcut="K">
          <button
            type="button"
            aria-label="Previous email"
            onClick={() => step(-1)}
            className={topButton}
          >
            <ChevronUp size={16} />
          </button>
        </Tooltip>
        <Tooltip label="Next" shortcut="J">
          <button
            type="button"
            aria-label="Next email"
            onClick={() => step(1)}
            className={topButton}
          >
            <ChevronDown size={16} />
          </button>
        </Tooltip>
        <div className="ml-auto flex items-center gap-0.5">
          {message && !message.shared ? <EmailActions detail={message} act={actions.act} /> : null}
          <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden />
          {message ? <ShareButton pageId={pageId} /> : null}
          <Menu>
            <Tooltip label="More">
              <MenuTrigger asChild>
                <button type="button" aria-label="More" className={topButton}>
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="end" className="w-[220px]">
              {ai.can("agent") && message && !message.shared ? (
                <MenuItem
                  icon={<AiMark size={15} />}
                  onSelect={() =>
                    openAgent({
                      pageId,
                      fresh: true,
                      prompt: `About the email “${subject}” (thread ${message.thread.id}): `,
                    })
                  }
                >
                  Ask Easel Agent
                </MenuItem>
              ) : null}
              <MenuItem icon={<Link size={15} />} onSelect={() => void copyLink()}>
                Copy link
              </MenuItem>
              <MenuItem icon={<Maximize2 size={15} />} onSelect={() => router.push(`/${pageId}`)}>
                Open as page
              </MenuItem>
              <MenuItem
                icon={<SlidersHorizontal size={15} />}
                onSelect={() => setDetailsOpen((o) => !o)}
              >
                {detailsOpen ? "Hide details" : "Show details"}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>

      <div className="easel-touch-scroll flex-1 overflow-y-auto easel-scroll">
        <div className="mx-auto w-full max-w-[720px] px-5 pb-24 pt-2 sm:px-10">
          {failed ? (
            <p className="mt-10 text-center text-[14px] text-[var(--text-secondary)]">{failed}</p>
          ) : !detail ? (
            <ReaderSkeleton />
          ) : detail.kind === "draft" ? (
            <>
              <h1 className="mb-4 text-[26px] font-bold leading-tight tracking-[-0.01em] [text-wrap:balance]">
                {row?.title || detail.draft.subject || "(no subject)"}
              </h1>
              <DraftCard detail={detail} />
            </>
          ) : (
            <>
              <h1 className="text-[26px] font-bold leading-tight tracking-[-0.01em] [text-wrap:balance]">
                {subject}
              </h1>
              <div className="mt-2 flex min-h-[22px] flex-wrap items-center gap-2">
                <EmailLabels detail={message!} act={actions.act} />
              </div>
              <div className="mt-4 flex flex-col gap-3">
                <EmailSummary detail={message!} />
                <EmailConversation detail={message!} onReply={actions.reply} replying={replying} />
                {replying ? (
                  <InlineCompose
                    anchor={message!.thread.id}
                    accounts={boot.accounts.filter(
                      (a) => a.status === "active" && a.kind !== "retired",
                    )}
                    snippets={boot.snippets}
                    labels={boot.labels}
                    onSent={mailChanged}
                    onDraftsChanged={mailChanged}
                  />
                ) : null}
              </div>
            </>
          )}

          {row ? (
            <section className="mt-8">
              <button
                type="button"
                onClick={() => setDetailsOpen((o) => !o)}
                aria-expanded={detailsOpen}
                className="easel-hover -ml-1.5 flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
              >
                <ChevronRight
                  size={13}
                  className={cn("transition-transform", detailsOpen && "rotate-90")}
                />
                Details
              </button>
              {detailsOpen ? (
                <div className="mt-1">
                  <PropertiesStrip store={store} row={row} showIcons controls />
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );

  return createPortal(
    <aside
      ref={asideRef}
      data-mail-reader
      data-state={closing ? "closed" : "open"}
      aria-label={subject}
      tabIndex={-1}
      className={cn(
        "easel-peek fixed right-0 top-0 z-40 h-dvh border-l border-[var(--border)] bg-[var(--bg-primary)] outline-none",
        isMobile ? "w-full" : "w-[min(780px,calc(100vw-300px))] min-w-[520px]",
      )}
      style={{ boxShadow: "var(--shadow-popover)" }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {body}
    </aside>,
    document.body,
  );
}

const topButton =
  "easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

function ReaderSkeleton() {
  return (
    <div className="mt-2 animate-pulse">
      <div className="h-8 w-[70%] rounded-[6px] bg-[var(--bg-hover)]" />
      <div className="mt-6 flex items-center gap-3">
        <div className="h-8 w-8 rounded-full bg-[var(--bg-hover)]" />
        <div className="h-4 w-40 rounded bg-[var(--bg-hover)]" />
      </div>
      <div className="mt-6 space-y-2">
        {[90, 80, 85, 60].map((w) => (
          <div key={w} className="h-4 rounded bg-[var(--bg-hover)]" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  );
}

type ShareCandidate = {
  id: string;
  name: string;
  avatarUrl: string | null;
  kind: "user" | "teamspace";
};
type ShareRow = {
  subjectType: string;
  subjectId: string;
  role: string;
  name?: string | null;
  avatarUrl?: string | null;
};

/**
 * Share an email with people in the workspace: they get a notification and can read the email
 * (just this one, not the mailbox). Mail stays private otherwise.
 */
function ShareButton({ pageId }: { pageId: string }) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ shares: ShareRow[]; candidates: ShareCandidate[] } | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = () =>
    apiGet<{ shares: ShareRow[]; candidates: ShareCandidate[] }>(`/api/pages/${pageId}/shares`)
      .then(setData)
      .catch(() => setData({ shares: [], candidates: [] }));
  useEffect(() => {
    setData(null);
    void load();
  }, [pageId]);

  const people = (data?.candidates ?? []).filter((c) => c.kind === "user" && c.id !== user.id);
  const sharedIds = new Set(
    (data?.shares ?? []).filter((s) => s.subjectType === "user").map((s) => s.subjectId),
  );
  const shared = people.filter((p) => sharedIds.has(p.id));
  const shown = people.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));

  const toggle = async (person: ShareCandidate) => {
    setBusy(person.id);
    try {
      if (sharedIds.has(person.id))
        await apiDelete(
          `/api/pages/${pageId}/shares?subjectType=user&subjectId=${encodeURIComponent(person.id)}`,
        );
      else {
        await apiPut(`/api/pages/${pageId}/shares`, {
          subjectType: "user",
          subjectId: person.id,
          role: "view",
        });
        toast(`Shared with ${person.name}. They can read it.`);
      }
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t change who can see this", {
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]"
        >
          {shared.length ? (
            <AvatarStack
              users={shared.map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatarUrl }))}
              max={3}
              size={18}
            />
          ) : (
            <UserPlus size={15} />
          )}
          Share
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] p-0">
        <div className="border-b border-[var(--border)] p-2">
          <label className="flex h-8 items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2">
            <Search size={14} className="text-[var(--text-tertiary)]" />
            <input
              autoFocus
              value={query}
              data-bare=""
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Share with a teammate…"
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </label>
        </div>
        <ul className="max-h-[280px] overflow-y-auto p-1 easel-scroll">
          {!data ? (
            <li className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">Loading…</li>
          ) : shown.length ? (
            shown.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={busy === p.id}
                  onClick={() => void toggle(p)}
                  className="easel-hover flex h-9 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] disabled:opacity-60"
                >
                  <Avatar name={p.name} src={p.avatarUrl} userId={p.id} size={22} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {sharedIds.has(p.id) ? (
                    <Check size={14} className="text-[var(--accent-text)]" />
                  ) : null}
                </button>
              </li>
            ))
          ) : (
            <li className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
              {people.length ? "Nobody by that name" : "Nobody else is in this workspace yet"}
            </li>
          )}
        </ul>
        <p className="border-t border-[var(--border)] px-3 py-2 text-[12px] leading-relaxed text-[var(--text-tertiary)]">
          They can read this email. The rest of your mailbox stays private.
        </p>
      </PopoverContent>
    </Popover>
  );
}
