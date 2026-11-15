"use client";

import { useAi } from "@/ai/context";
import { workspacePath } from "@/lib/paths";
import { FileText } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AiMark, AiUnavailable } from "..";
import { useWorkspace } from "../../app/providers";
import { EaselAgentFace } from "../agent-avatar";
import { EaselAgentPageCard } from "../agents/agent-page-card";
import { Composer, type ComposerHandle } from "./composer";
import { Conversation, liveConversation, useConversation } from "./conversation-store";
import { ConversationView } from "./conversation-view";
import { WatchingList } from "./hub-watching";
import { ThreadList } from "./thread-list";

/**
 * Conversations started on the hub keep streaming after the page switches to the full-page
 * chat: the hub hands the live conversation over by thread id.
 */
const handoff = new Map<string, Conversation>();
export const takeConversation = (threadId: string): Conversation | null => {
  const found = handoff.get(threadId) ?? null;
  handoff.delete(threadId);
  return found;
};

type Starter = { label: string; prompt: string; send: boolean };

export function AgentHub({
  recent,
  firstName,
}: { recent: { id: string; title: string }[]; firstName: string }) {
  const ai = useAi();
  const router = useRouter();
  const { workspace } = useWorkspace();
  const composer = useRef<ComposerHandle>(null);
  const [conversation] = useState(() => new Conversation());
  const state = useConversation(conversation);

  useEffect(() => {
    conversation.onThreadCreated = (threadId) => {
      handoff.set(threadId, conversation);
      router.replace(workspacePath(workspace.slug, `ai/chat/${threadId}`));
    };
    return () => {
      conversation.onThreadCreated = null;
    };
  }, [conversation, router, workspace.slug]);

  if (!ai.can("agent"))
    return (
      <div className="mx-auto max-w-[760px] px-4 pt-16">
        <AiUnavailable />
      </div>
    );

  const starters: Starter[] = [
    ...(recent[0]
      ? [
          {
            label: `Summarise “${recent[0].title}”`,
            prompt: `Summarise the page “${recent[0].title}” (id ${recent[0].id}) in a few bullet points.`,
            send: true,
          },
        ]
      : []),
    {
      label: "What changed this week?",
      prompt: "What changed in the workspace this week? Group it by project and cite the pages.",
      send: true,
    },
    {
      label: "What needs my attention?",
      prompt:
        "Look through recent pages, comments and task databases and tell me what needs my attention.",
      send: true,
    },
    { label: "Draft a project brief", prompt: "Draft a project brief page for ", send: false },
    ...(ai.can("research")
      ? [{ label: "Research a topic", prompt: "Research ", send: false }]
      : []),
  ].slice(0, 5);

  if (state.messages.length)
    return (
      <div className="flex h-[calc(100dvh-var(--topbar-height)-120px)] flex-col">
        <ConversationView
          conversation={conversation}
          variant="page"
          onNavigate={(url) => router.push(url)}
        />
      </div>
    );

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col px-4 pb-16 pt-10 sm:px-6 sm:pt-16">
      <div className="easel-arrive flex flex-col items-center gap-3 text-center">
        <EaselAgentFace size={56} className="text-[var(--text-secondary)]" />
        <h1 className="text-[26px] font-semibold leading-[1.25] tracking-[-0.01em] [text-wrap:balance]">
          {firstName ? `How can I help, ${firstName}?` : "How can I help?"}
        </h1>
      </div>
      <div className="mt-6">
        <Composer
          ref={composer}
          onSend={(input) => void conversation.send(input)}
          onStop={() => conversation.stop()}
          working={state.status === "streaming"}
          minRows={2}
          autoFocus
        />
      </div>
      <div className="mt-3 flex flex-wrap justify-center gap-1.5">
        {starters.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() =>
              composer.current?.fill(s.prompt, {
                send: s.send,
                mode: s.label === "Research a topic" ? "research" : undefined,
              })
            }
            className="easel-hover easel-press flex h-8 max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] px-3 text-[13px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
          >
            {s.label.startsWith("Summarise") ? (
              <FileText size={14} className="shrink-0" />
            ) : (
              <AiMark size={13} tone="current" />
            )}
            <span className="truncate">{s.label}</span>
          </button>
        ))}
      </div>
      <section className="mt-12">
        <h2 className="mb-2 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
          Conversations
        </h2>
        <ThreadList
          limit={20}
          emptyHint="Your conversations with Easel Agent will appear here."
          onOpen={(thread) => router.push(workspacePath(workspace.slug, `ai/chat/${thread.id}`))}
        />
      </section>
      <EaselAgentPageCard />
      <WatchingList />
    </div>
  );
}

export function AgentChatPage({ threadId }: { threadId: string }) {
  const router = useRouter();
  const [conversation] = useState(
    () => takeConversation(threadId) ?? liveConversation(threadId) ?? new Conversation(),
  );
  const state = useConversation(conversation);
  useEffect(() => {
    void conversation.load(threadId);
  }, [conversation, threadId]);
  useEffect(() => {
    if (state.title) document.title = `${state.title} · Easel Agent`;
  }, [state.title]);
  return (
    <div className="flex h-[calc(100dvh-var(--topbar-height)-var(--easel-banner-height,0px))] flex-col">
      <ConversationView
        conversation={conversation}
        variant="page"
        onNavigate={(url) => router.push(url)}
        autoFocus
      />
    </div>
  );
}
