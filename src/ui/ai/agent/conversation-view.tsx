"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { ArrowDown } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import {
  type ReactNode,
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AiUnavailable } from "..";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar } from "../agent-avatar";
import { Composer, type ComposerHandle } from "./composer";
import { type Conversation, useConversation } from "./conversation-store";
import { AgentMessage, UserMessage } from "./turn-view";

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
  }
>(function ConversationView(
  { conversation, page, empty, onNavigate, variant = "panel", autoFocus, onEscape },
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
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // Keep up with the reply as it grows, if the person hasn't scrolled away from the bottom.
  useLayoutEffect(() => {
    if (pinned.current) toBottom();
  }, [state.messages, toBottom]);

  // A new message from the person always brings the view down.
  const count = state.messages.length;
  useLayoutEffect(() => {
    pinned.current = true;
    setAway(false);
    toBottom();
  }, [count, state.threadId, toBottom]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinned.current = distance < 48;
    setAway(distance > 160);
  };

  const saveAsPage = async (messageId: string) => {
    if (!state.threadId) return;
    try {
      const page = await apiPost<{ id: string; title: string }>(
        `/api/ai/threads/${state.threadId}/save`,
        { messageId },
      );
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(`Saved as “${page.title}”`, {
        tone: "success",
        action: { label: "Open", onClick: () => onNavigate(`/${page.id}`) },
      });
    } catch (error) {
      toast(
        error instanceof ApiError ? error.message : "Couldn’t save that as a page. Try again.",
        {
          tone: "error",
        },
      );
    }
  };

  const blocked = !ai.enabled && ai.reason !== "over_budget";
  const overBudget = ai.reason === "over_budget";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        onScroll={onScroll}
        className={cn(
          "easel-scroll easel-touch-scroll relative min-h-0 flex-1 overflow-y-auto overscroll-contain",
          variant === "panel" ? "px-4" : "px-4 sm:px-6",
        )}
      >
        <div
          className={cn(
            "mx-auto flex flex-col gap-5 pb-6 pt-4",
            variant === "page" && "max-w-[720px] pt-8",
          )}
          aria-live="polite"
          aria-relevant="additions"
        >
          {state.status === "loading" ? (
            <div className="flex flex-col gap-3 pt-2" aria-hidden>
              <div className="ml-auto h-9 w-2/3 animate-pulse rounded-[14px] bg-[var(--bg-hover)]" />
              <div className="h-4 w-11/12 animate-pulse rounded bg-[var(--bg-hover)]" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-[var(--bg-hover)]" />
            </div>
          ) : null}
          {state.loadError ? (
            <p className="pt-6 text-center text-[14px] text-[var(--text-secondary)]">
              {state.loadError}
            </p>
          ) : null}
          {state.agent && state.threadId ? <AgentThreadBar agent={state.agent} /> : null}
          {!state.messages.length && state.status !== "loading" && !state.loadError ? empty : null}
          {state.messages.map((message, index) =>
            message.role === "user" ? (
              <UserMessage key={message.id} turn={message.turn} />
            ) : (
              <AgentMessage
                key={message.id}
                turn={message.turn}
                streaming={!!message.streaming}
                last={index === state.messages.length - 1}
                agent={state.agent}
                onNavigate={onNavigate}
                onRetry={
                  index === state.messages.length - 1 && !working && index > 0
                    ? () => conversation.retry()
                    : undefined
                }
                onSaveAsSkill={
                  state.threadId && !state.agent && index >= 3
                    ? () => onNavigate(`${skillsHref}?fromThread=${state.threadId}`)
                    : undefined
                }
                onSaveAsPage={
                  state.threadId && !message.id.startsWith("a-")
                    ? () => void saveAsPage(message.id)
                    : undefined
                }
              />
            ),
          )}
        </div>
      </div>
      <div className={cn("relative shrink-0 pb-3", variant === "panel" ? "px-3" : "px-4 sm:px-6")}>
        {away ? (
          <button
            type="button"
            onClick={() => {
              pinned.current = true;
              setAway(false);
              toBottom(true);
            }}
            className="easel-press ai-rise absolute -top-11 left-1/2 z-10 flex h-8 -translate-x-1/2 items-center gap-1 rounded-full bg-[var(--bg-primary)] px-3 text-[12px] font-medium text-[var(--text-secondary)] outline-none hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
            style={{ boxShadow: "var(--shadow-popover)" }}
          >
            <ArrowDown size={14} />
            {working ? "Jump to latest" : "Back to the end"}
          </button>
        ) : null}
        <div className={cn(variant === "page" && "mx-auto max-w-[720px]")}>
          {blocked ? (
            <AiUnavailable className="py-4" />
          ) : (
            <>
              {overBudget ? (
                <p className="mb-2 px-1 text-[12px] text-[var(--text-secondary)]">
                  This month’s AI budget is used up. It resets on the 1st.
                </p>
              ) : !online ? (
                <p className="mb-2 px-1 text-[12px] text-[var(--text-secondary)]">
                  You’re offline. Messages will send once you’re back.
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
                onEscape={onEscape}
                flat={variant === "panel"}
              />
            </>
          )}
        </div>
      </div>
    </div>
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
    <div className="flex items-center gap-2 rounded-[10px] bg-[var(--bg-hover)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
      <AgentAvatar icon={agent.icon} seed={agent.id} size={20} />
      <span className="min-w-0 flex-1 truncate">
        {muted ? `${agent.name} is muted` : `${agent.name} can message you here`}
      </span>
      {muted === null ? null : (
        <button
          type="button"
          onClick={() => void toggle()}
          className="easel-hover h-6 shrink-0 rounded-[6px] px-1.5 font-medium text-[var(--text-primary)] outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          {muted ? "Unmute" : "Mute"}
        </button>
      )}
    </div>
  );
}
