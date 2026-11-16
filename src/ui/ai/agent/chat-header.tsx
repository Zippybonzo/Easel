"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { apiPatch } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { Button } from "@/ui/button";
import { ChevronLeft, SquarePen } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useState } from "react";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar } from "../agent-avatar";
import { announceThreadsChanged, rememberedModel } from "./conversation-store";

/**
 * The slim header of a full-page conversation: a way back to the hub, the title (click it to
 * rename), who or what is answering, and New chat. It sits above the scrolling messages, so it
 * stays put, and it lines up with the 720px reading column under it.
 *
 * Out on the hub, before a conversation has a thread to open, `onNewChat` stands in for the
 * links: the page is already the hub, so going back means starting over.
 */
export function ChatHeader({
  threadId,
  title,
  agent,
  onNewChat,
}: {
  threadId: string | null;
  title: string;
  agent: { id: string; name: string; icon: string | null; oneConversation?: boolean } | null;
  onNewChat?: () => void;
}) {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const { toast } = useToast();
  const hub = workspacePath(workspace.slug, "ai");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [renamed, setRenamed] = useState<{ threadId: string; title: string } | null>(null);

  // An agent that keeps one conversation per person is the chat itself, like messaging
  // someone: its name heads it, and there is no other conversation to start.
  const single = !!agent?.oneConversation;
  const shown = single
    ? (agent?.name ?? "")
    : (renamed && renamed.threadId === threadId ? renamed.title : title) ||
      (agent ? `Messages from ${agent.name}` : "New chat");

  const commit = async () => {
    const next = draft.trim();
    setEditing(false);
    if (!threadId || !next || next === shown) return;
    const before = renamed;
    setRenamed({ threadId, title: next });
    try {
      await apiPatch(`/api/ai/threads/${threadId}`, { title: next });
      announceThreadsChanged();
    } catch {
      setRenamed(before);
      toast("Couldn’t rename that conversation", { tone: "error" });
    }
  };

  const model = agent
    ? null
    : (ai.models.agent.find(
        (m) => m.id === (rememberedModel(workspace.id) ?? ai.models.defaultAgent),
      )?.name ?? null);

  const quiet =
    "easel-hover easel-press easel-tap-target flex h-8 shrink-0 items-center gap-1 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]";

  return (
    <header className="shrink-0 px-2 sm:px-6">
      <div className="mx-auto flex h-11 max-w-[720px] items-center gap-1">
        {onNewChat ? (
          <button
            type="button"
            onClick={onNewChat}
            aria-label="Back to Easel Agent"
            className={quiet}
          >
            <ChevronLeft size={16} />
            <span className="hidden sm:inline">Easel Agent</span>
          </button>
        ) : (
          <Link href={hub} aria-label="Back to Easel Agent" className={quiet}>
            <ChevronLeft size={16} />
            <span className="hidden sm:inline">Easel Agent</span>
          </Link>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
          {editing ? (
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => void commit()}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commit();
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setEditing(false);
                }
              }}
              aria-label="Conversation title"
              className="h-8 min-w-0 flex-1 rounded-[8px] bg-[var(--bg-primary)] px-2 text-[14px] font-medium outline-none shadow-[var(--shadow-focus)] [@media(pointer:coarse)]:text-[16px]"
            />
          ) : single && agent ? (
            <span className="flex min-w-0 items-center gap-2 px-2 text-[14px] font-medium">
              <AgentAvatar icon={agent.icon} seed={agent.id} size={18} />
              <span className="truncate">{agent.name}</span>
            </span>
          ) : threadId ? (
            <button
              type="button"
              onClick={() => {
                setDraft(shown);
                setEditing(true);
              }}
              title="Rename"
              className="easel-hover min-w-0 truncate rounded-[8px] px-2 py-1 text-left text-[14px] font-medium outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              {shown}
            </button>
          ) : (
            <span className="min-w-0 truncate px-2 text-[14px] font-medium">{shown}</span>
          )}
          {agent && !single ? (
            <span className="hidden shrink-0 items-center gap-1.5 text-[13px] text-[var(--text-tertiary)] sm:flex">
              <AgentAvatar icon={agent.icon} seed={agent.id} size={16} />
              {agent.name}
            </span>
          ) : model ? (
            <span
              className={cn(
                "hidden max-w-[40%] shrink-0 truncate text-[13px] sm:block",
                "text-[var(--text-tertiary)]",
              )}
            >
              {model}
            </span>
          ) : null}
        </div>
        {single ? null : onNewChat ? (
          <Button variant="subtle" className="easel-tap-target shrink-0" onClick={onNewChat}>
            <SquarePen size={15} />
            <span className="hidden sm:inline">New chat</span>
            <span className="sr-only sm:hidden">New chat</span>
          </Button>
        ) : (
          <Button variant="subtle" className="easel-tap-target shrink-0" asChild>
            <Link href={hub}>
              <SquarePen size={15} />
              <span className="hidden sm:inline">New chat</span>
              <span className="sr-only sm:hidden">New chat</span>
            </Link>
          </Button>
        )}
      </div>
    </header>
  );
}
