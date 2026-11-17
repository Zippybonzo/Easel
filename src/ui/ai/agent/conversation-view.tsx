"use client";

import { useAi } from "@/ai/context";
import { insertIntoPage, useCanInsertInto } from "@/ai/page-insert";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { scrollBehavior, usePresence } from "@/lib/motion";
import { workspacePath } from "@/lib/paths";
import { ArrowDown } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import {
  type ReactNode,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AiMark, AiUnavailable } from "..";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar } from "../agent-avatar";
import { ChatHeader } from "./chat-header";
import { Composer, type ComposerHandle } from "./composer";
import {
  type AgentInfo,
  type ChatMessage,
  type Conversation,
  useConversation,
} from "./conversation-store";
import { draftKey } from "./drafts";
import { QuietRuns, RunSection } from "./run-section";
import { conversationRows } from "./runs";
import { distanceFromEnd, readScroll, shouldSnapToEnd } from "./scroll";
import { AgentMessage, ArrivalProvider, UserMessage } from "./turn-view";

/**
 * A conversation with the prompt under it, used by the agent panel and the full-page chat.
 * While a reply streams the view stays pinned to the bottom, unless the person scrolls up to
 * read; then a "Jump to latest" button waits until they want it.
 */

export const ConversationView = forwardRef<
  ComposerHandle,
  {
    conversation: Conversation;
    page?: { id: string; title: string } | null;
    /** What an empty conversation shows above the prompt. */
    empty?: ReactNode;
    onNavigate: (url: string) => void;
    variant?: "panel" | "page";
    autoFocus?: boolean;
    onEscape?: () => void;
    /** Full page only: start over in place (the hub, before a thread exists to navigate from). */
    onNewChat?: () => void;
  }
>(function ConversationView(
  { conversation, page, empty, onNavigate, variant = "panel", autoFocus, onEscape, onNewChat },
  ref,
) {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const skillsHref = workspacePath(workspace.slug, "ai/skills");
  const state = useConversation(conversation);
  const { toast } = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  const [online, setOnline] = useState(true);
  const working = state.status === "streaming";
  const loading = state.status === "loading";
  const rowKey = useRowKeys(state.messages);

  // A conversation that opens, or loads, appears in place; only what arrives once it has
  // settled plays its entrance (`useArrival` in turn-view.tsx).
  const settled = useRef(false);
  useEffect(() => {
    if (loading) {
      settled.current = false;
      return;
    }
    const timer = setTimeout(() => {
      settled.current = true;
    }, 400);
    return () => clearTimeout(timer);
  }, [loading]);

  const jump = usePresence(away, 100);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const toBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? scrollBehavior() : "auto" });
  }, []);

  // Keep up with the reply as it grows, if the person hasn't scrolled away from the bottom.
  useLayoutEffect(() => {
    if (pinned.current) toBottom();
  }, [state.messages, toBottom]);

  // Their own message, or another conversation, always brings the view down. A reply starting
  // or a message slipping in above it does not pull someone away from what they scrolled up to.
  const seen = useRef({ threadId: state.threadId, messages: state.messages });
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { threadId: state.threadId, messages: state.messages };
    if (!shouldSnapToEnd(before, seen.current)) return;
    pinned.current = true;
    setAway(false);
    toBottom();
  }, [state.messages, state.threadId, toBottom]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const next = readScroll(distanceFromEnd(el));
    pinned.current = next.pinned;
    setAway((was) => (was === next.away ? was : next.away));
  };

  // Content that grows without a message arriving (a tool step opening, markdown settling)
  // keeps the end in view while following, and never otherwise. Growing under someone who has
  // scrolled up can carry the end out of reach, so the way back is offered then too.
  useEffect(() => {
    const el = scroller.current?.firstElementChild;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) return toBottom();
      const view = scroller.current;
      if (!view) return;
      const next = readScroll(distanceFromEnd(view)).away;
      setAway((was) => (was === next ? was : next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [toBottom]);

  const retry = useCallback(() => conversation.retry(), [conversation]);
  // Rows are memoised: a handler that changed identity on every token would redraw them all.
  const navigateRef = useRef(onNavigate);
  navigateRef.current = onNavigate;
  const navigate = useCallback((url: string) => navigateRef.current(url), []);
  const threadIdRef = useRef(state.threadId);
  threadIdRef.current = state.threadId;
  const saveAsPage = useCallback(
    async (messageId: string) => {
      const threadId = threadIdRef.current;
      if (!threadId) return;
      try {
        const page = await apiPost<{ id: string; title: string }>(
          `/api/ai/threads/${threadId}/save`,
          { messageId },
        );
        window.dispatchEvent(new Event("easel:sidebar-refresh"));
        toast(`Saved as “${page.title}”`, {
          tone: "success",
          action: { label: "Open", onClick: () => navigate(`/${page.id}`) },
        });
      } catch (error) {
        toast(
          error instanceof ApiError ? error.message : "Couldn’t save that as a page. Try again.",
          {
            tone: "error",
          },
        );
      }
    },
    [toast, navigate],
  );

  // "Add to page": the page beside the conversation, when it is open here and editable.
  const canInsert = useCanInsertInto(page?.id);
  const pageRef = useRef(page);
  pageRef.current = page;
  const addToPage = useCallback(
    (markdown: string) => {
      const target = pageRef.current;
      if (!target) return;
      const result = insertIntoPage(target.id, markdown);
      if (!result) {
        toast("Couldn’t add that to the page. Is it still open?", { tone: "error" });
        return;
      }
      toast(`Added to “${target.title || "Untitled"}”`, {
        tone: "success",
        action: {
          label: "Undo",
          onClick: () => {
            if (!result.undo()) toast("It has been edited since, so it was left in place.");
          },
        },
      });
    },
    [toast],
  );
  const edit = useCallback((text: string) => conversation.editLast(text), [conversation]);
  // Only the person's own last message can be edited: never a background run's question, and
  // never once a run has written after it.
  let lastUser = -1;
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const message = state.messages[i];
    if (message?.role !== "user") continue;
    if (!message.turn.run) lastUser = i;
    break;
  }
  const rows = conversationRows(state.messages);
  const lastRow = rows[rows.length - 1];
  const runWorking = state.following && !working && lastRow?.kind === "run";

  // "Show earlier": older messages arrive above, and the view stays on what the person was
  // reading instead of jumping by the height of what was added.
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const showEarlier = () => {
    const el = scroller.current;
    if (el) anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    void conversation.loadEarlier();
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    const at = anchor.current;
    if (!el || !at || state.loadingEarlier) return;
    anchor.current = null;
    el.scrollTop = at.top + (el.scrollHeight - at.height);
  }, [state.messages, state.loadingEarlier]);

  const blocked = !ai.enabled && ai.reason !== "over_budget";
  const overBudget = ai.reason === "over_budget";

  return (
    <ArrivalProvider value={settled}>
      <div className="flex min-h-0 flex-1 flex-col">
        {variant === "page" ? (
          <ChatHeader
            threadId={state.threadId}
            title={state.title}
            agent={state.agent}
            onNewChat={onNewChat}
          />
        ) : null}
        <div
          ref={scroller}
          onScroll={onScroll}
          className={cn(
            "ai-scroll-fade easel-scroll easel-touch-scroll relative min-h-0 flex-1 overflow-y-auto overscroll-contain",
            variant === "panel" ? "px-4" : "px-4 sm:px-6",
          )}
        >
          <div
            className={cn(
              "mx-auto flex flex-col gap-5 pb-6 pt-4",
              variant === "page" && "max-w-[720px] pb-10 pt-4",
            )}
            aria-live="polite"
            aria-relevant="additions"
          >
            {loading ? (
              <div className="flex flex-col gap-3 pt-2" aria-hidden>
                <Skeleton className="ml-auto h-9 w-2/3" radius={12} />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-4/5" />
              </div>
            ) : null}
            {state.loadError ? (
              <p className="pt-6 text-center text-[14px] text-[var(--text-secondary)]">
                {state.loadError}
              </p>
            ) : null}
            {state.hasEarlier ? (
              <button
                type="button"
                onClick={showEarlier}
                disabled={state.loadingEarlier}
                className="easel-hover mx-auto flex h-7 items-center rounded-[6px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-60"
              >
                {state.loadingEarlier ? "Loading…" : "Show earlier messages"}
              </button>
            ) : null}
            {state.agent && state.threadId && !state.hasEarlier ? (
              <AgentThreadBar agent={state.agent} />
            ) : null}
            {!state.messages.length && state.status !== "loading" && !state.loadError
              ? empty
              : null}
            {rows.map((row, rowIndex) => {
              const isLastRow = rowIndex === rows.length - 1;
              if (row.kind === "quiet")
                return (
                  <QuietRuns key={row.entries[0]!.id} entries={row.entries} onNavigate={navigate} />
                );
              if (row.kind === "run")
                return (
                  <RunSection
                    key={row.entry.id}
                    entry={row.entry}
                    working={isLastRow && !!runWorking && !row.entry.reply?.turn.finish}
                    last={isLastRow}
                    onNavigate={navigate}
                    onAddToPage={canInsert && !working ? addToPage : undefined}
                  />
                );
              const { message, index } = row;
              const isLast = index === state.messages.length - 1;
              return (
                <MessageRow
                  key={rowKey(message.id)}
                  message={message}
                  last={isLast}
                  canRetry={isLast && !working && index > 0 && conversation.canResend}
                  canEdit={index === lastUser && !working && !blocked && conversation.canResend}
                  onEdit={edit}
                  onAddToPage={canInsert && !working ? addToPage : undefined}
                  canSaveSkill={!!state.threadId && !state.agent && index >= 3}
                  agent={state.agent}
                  threadId={state.threadId}
                  skillsHref={skillsHref}
                  onNavigate={navigate}
                  onRetry={retry}
                  onSaveAsPage={saveAsPage}
                />
              );
            })}
            {state.following && !working && !runWorking ? (
              // A run nobody here is streaming (a schedule, an agent another agent asked) is still
              // writing this conversation; what it has done so far is above, and fills in.
              <p
                role="status"
                className="ai-rise mt-2 flex items-center gap-2 px-1 text-[13px] text-[var(--text-secondary)]"
              >
                <AiMark size={13} working tone="violet" />
                <span className="ai-shimmer">
                  {state.agent?.name ?? "The agent"} is still working on this…
                </span>
              </p>
            ) : null}
            {state.agentsOut?.length && !working && !state.following ? (
              // Agents a reply here started without waiting: their answers come back on their own.
              <p
                role="status"
                className="ai-rise mt-2 flex items-center gap-2 px-1 text-[13px] text-[var(--text-tertiary)]"
              >
                <AiMark size={13} working tone="violet" />
                <span className="min-w-0 truncate">
                  {listNames(state.agentsOut)} {state.agentsOut.length === 1 ? "is" : "are"} still
                  working on what {state.agentsOut.length === 1 ? "it was" : "they were"} handed.
                  The answer comes back here.
                </span>
              </p>
            ) : null}
          </div>
        </div>
        <div
          className={cn("relative shrink-0 pb-3", variant === "panel" ? "px-3" : "px-4 sm:px-6")}
        >
          {variant === "page" ? (
            // Messages fade out behind the prompt rather than ending on a hard edge.
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-gradient-to-t from-[var(--bg-primary)] to-transparent"
            />
          ) : null}
          {jump.mounted ? (
            <button
              type="button"
              onClick={() => {
                pinned.current = true;
                setAway(false);
                toBottom(true);
              }}
              data-state={jump.state}
              tabIndex={away ? undefined : -1}
              className="ai-jump easel-press absolute -top-11 left-1/2 z-10 flex h-8 -translate-x-1/2 items-center gap-1 rounded-[6px] bg-[var(--bg-primary)] px-3 text-[12px] font-medium text-[var(--text-secondary)] outline-none shadow-[var(--shadow-popover)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus),var(--shadow-popover)]"
            >
              <ArrowDown size={14} />
              {working ? "Jump to latest" : "Back to the end"}
            </button>
          ) : null}
          <div className={cn(variant === "page" && "mx-auto max-w-[720px]")}>
            {state.reconnecting || (!online && working) ? (
              <p
                className="ai-rise mb-2 px-1 text-[12px] text-[var(--text-secondary)]"
                role="status"
              >
                {online
                  ? "Connection lost. Picking the reply back up…"
                  : "You’re offline. The reply carries on and will catch up when you’re back."}
              </p>
            ) : null}
            {blocked ? (
              <AiUnavailable className="py-4" />
            ) : (
              <>
                {overBudget ? (
                  <p className="mb-2 px-1 text-[12px] text-[var(--text-secondary)]">
                    This month’s AI budget is used up. It resets on the 1st.
                  </p>
                ) : null}
                <Composer
                  ref={ref}
                  onSend={(input) => void conversation.send(input)}
                  onStop={() => conversation.stop()}
                  working={working}
                  page={page}
                  agentName={state.agent?.name ?? null}
                  autoFocus={autoFocus}
                  disabled={overBudget || !online}
                  disabledReason={
                    overBudget
                      ? "This month’s AI budget is used up"
                      : "You’re offline. Your message is kept."
                  }
                  draftKey={draftKey(state.threadId, state.agent?.id ?? null)}
                  onEscape={onEscape}
                  flat={variant === "panel"}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </ArrivalProvider>
  );
});

/**
 * One message. Memoised on what it shows, so a long conversation does not redraw every turn on
 * every token of the reply that is still arriving: only the last one changes.
 */
const MessageRow = memo(function MessageRow({
  message,
  last,
  canRetry,
  canEdit,
  onEdit,
  onAddToPage,
  canSaveSkill,
  agent,
  threadId,
  skillsHref,
  onNavigate,
  onRetry,
  onSaveAsPage,
}: {
  message: ChatMessage;
  last: boolean;
  canRetry: boolean;
  canEdit: boolean;
  onEdit: (text: string) => void;
  onAddToPage?: (markdown: string) => void;
  canSaveSkill: boolean;
  agent: AgentInfo | null;
  threadId: string | null;
  skillsHref: string;
  onNavigate: (url: string) => void;
  onRetry: () => void;
  onSaveAsPage: (messageId: string) => Promise<void>;
}) {
  if (message.role === "user")
    return <UserMessage turn={message.turn} onEdit={canEdit ? onEdit : undefined} />;
  const saveable = !!threadId && !message.id.startsWith("a-");
  return (
    <AgentMessage
      turn={message.turn}
      streaming={!!message.streaming}
      last={last}
      agent={agent}
      onNavigate={onNavigate}
      onRetry={canRetry ? onRetry : undefined}
      onSaveAsSkill={
        canSaveSkill ? () => onNavigate(`${skillsHref}?fromThread=${threadId}`) : undefined
      }
      onSaveAsPage={saveable ? () => void onSaveAsPage(message.id) : undefined}
      onAddToPage={onAddToPage}
    />
  );
});

/**
 * Above a conversation an agent started: who it is with, and a way to stop it writing to you.
 * Muting is stored by custom agents (`/api/ai/agents/<id>/mute`); the agent checks it before
 * it sends.
 */
function AgentThreadBar({ agent }: { agent: { id: string; name: string; icon: string | null } }) {
  const [muted, setMuted] = useState<boolean | null>(null);
  const { toast } = useToast();
  useEffect(() => {
    let live = true;
    apiGet<{ agent?: { muted?: boolean }; muted?: boolean }>(`/api/ai/agents/${agent.id}`)
      .then((r) => live && setMuted(!!(r.agent?.muted ?? r.muted)))
      .catch(() => live && setMuted(false));
    return () => {
      live = false;
    };
  }, [agent.id]);
  const toggle = async () => {
    const next = !muted;
    setMuted(next);
    try {
      if (next) await apiPost(`/api/ai/agents/${agent.id}/mute`);
      else await apiDelete(`/api/ai/agents/${agent.id}/mute`);
      toast(
        next ? `${agent.name} won’t message you any more` : `${agent.name} can message you again`,
      );
    } catch {
      setMuted(!next);
      toast("Couldn’t change that. Try again.", { tone: "error" });
    }
  };
  return (
    <div className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
      <AgentAvatar icon={agent.icon} seed={agent.id} size={20} />
      <span className="min-w-0 flex-1 truncate">
        {muted ? `${agent.name} is muted` : `${agent.name} can message you here`}
      </span>
      {muted === null ? null : (
        <button
          type="button"
          onClick={() => void toggle()}
          className="easel-hover h-6 shrink-0 rounded-[4px] px-1.5 font-medium text-[var(--text-primary)] outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          {muted ? "Unmute" : "Mute"}
        </button>
      )}
    </div>
  );
}

/** "Ada", "Ada and Kit", "Ada, Kit and Sam". */
function listNames(names: string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * Keys for message rows that outlive a reply's id: a reply is written under a local id (`a-…`)
 * and takes its stored one when saved, which would otherwise remount the row the moment it
 * finishes, playing its arrival again and dropping what was open in it.
 */
function useRowKeys(messages: ChatMessage[]): (id: string) => string {
  const committed = useRef<{ keys: Map<string, string>; messages: ChatMessage[] }>({
    keys: new Map(),
    messages: [],
  });
  const { keys: before, messages: was } = committed.current;
  const present = new Set(messages.map((m) => m.id));
  const keys = new Map<string, string>();
  messages.forEach((message, index) => {
    let key = before.get(message.id);
    const previous = was[index];
    // Only a local id that is gone hands its key on, so two rows never share one.
    if (
      !key &&
      previous &&
      !present.has(previous.id) &&
      previous.role === message.role &&
      /^[ua]-/.test(previous.id)
    )
      key = before.get(previous.id) ?? previous.id;
    keys.set(message.id, key ?? message.id);
  });
  useLayoutEffect(() => {
    committed.current = { keys, messages };
  });
  return (id) => keys.get(id) ?? id;
}
