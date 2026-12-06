"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { Clock, FileText, ListChecks, PenLine, Search } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AiUnavailable } from "..";
import { useWorkspace } from "../../app/providers";
import { EaselAgentFace } from "../agent-avatar";
import { EaselAgentPageCard } from "../agents/agent-page-card";
import { HubList, HubRow, HubSection } from "../hub/kit";
import { AiHubScreen } from "../hub/screen";
import { Composer, type ComposerHandle } from "./composer";
import { Conversation, liveConversation, useConversation } from "./conversation-store";
import { ConversationView } from "./conversation-view";
import { greeting, useLocalHour } from "./greeting";
import { WatchingSummary } from "./hub-watching";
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

type Starter = {
  label: string;
  prompt: string;
  send: boolean;
  icon: ReactNode;
  mode?: "research";
  /** A page the prompt is about, sent as an @mention chip rather than spelled out. */
  mention?: { id: string; title: string };
};

/**
 * The full-page conversation's frame, shared by the hub (once a chat has started there) and the
 * chat route, so handing over from one to the other changes nothing on screen: same height,
 * same header, same column.
 */
function ChatShell({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex h-[calc(100dvh-var(--topbar-height)-var(--easel-banner-height,0px))] flex-col",
        className,
      )}
    >
      {children}
    </div>
  );
}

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
  const hour = useLocalHour();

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
      <AiHubScreen width="narrow">
        <div className="pt-16">
          <AiUnavailable />
        </div>
      </AiHubScreen>
    );

  if (state.messages.length)
    return (
      // The greeting gives way to the conversation with the hub's short fade, not a cut. (The
      // chat route it then hands over to draws the same frame, so that step shows nothing.)
      <ChatShell className="ai-hub-enter">
        <ConversationView
          conversation={conversation}
          variant="page"
          onNavigate={(url) => router.push(url)}
          onNewChat={() => conversation.reset()}
        />
      </ChatShell>
    );

  const starters: Starter[] = [
    ...(recent[0]
      ? [
          {
            label: `Summarise “${recent[0].title}”`,
            prompt: "Summarise this page in a few bullet points.",
            mention: recent[0],
            send: true,
            icon: <FileText size={18} />,
          },
        ]
      : []),
    {
      label: "What changed this week?",
      prompt: "What changed in the workspace this week? Group it by project and cite the pages.",
      send: true,
      icon: <Clock size={18} />,
    },
    {
      label: "What needs my attention?",
      prompt:
        "Look through recent pages, comments and task databases and tell me what needs my attention.",
      send: true,
      icon: <ListChecks size={18} />,
    },
    {
      label: "Draft a project brief",
      prompt: "Draft a project brief page for ",
      send: false,
      icon: <PenLine size={18} />,
    },
    ...(ai.can("research")
      ? [
          {
            label: "Research a topic",
            prompt: "Research ",
            send: false,
            icon: <Search size={18} />,
            mode: "research" as const,
          },
        ]
      : []),
  ].slice(0, 4);

  const hello = hour === null ? "Hello" : greeting(hour);

  // These are direct children of the page column, so they arrive one after another.
  return (
    <AiHubScreen width="narrow">
      <div className="flex flex-col items-start gap-4 pt-[clamp(32px,10vh,104px)]">
        <EaselAgentFace size={44} className="text-[var(--text-secondary)]" />
        <h1 className="text-[clamp(28px,5vw,36px)] font-semibold leading-[1.15] tracking-[-0.015em] [text-wrap:balance]">
          <span
            className={cn(
              "transition-opacity duration-[var(--dur-fade)] ease-[var(--ease-out)]",
              hour === null ? "opacity-0" : "opacity-100",
            )}
          >
            {firstName ? `${hello}, ${firstName}` : hello}
          </span>
        </h1>
      </div>
      <div className="mt-6">
        <Composer
          ref={composer}
          onSend={(input) => void conversation.send(input)}
          onStop={() => conversation.stop()}
          working={state.status === "streaming"}
          minRows={3}
          autoFocus
        />
      </div>
      <HubSection className="mt-5">
        <HubList>
          {starters.map((s) => (
            <HubRow
              key={s.label}
              icon={s.icon}
              title={<span className="font-normal">{s.label}</span>}
              onClick={() =>
                composer.current?.fill(s.prompt, {
                  send: s.send,
                  mode: s.mode,
                  mentions: s.mention ? [s.mention] : undefined,
                })
              }
            />
          ))}
        </HubList>
      </HubSection>
      <ThreadList
        layout="page"
        limit={20}
        emptyHint="Your conversations with Easel Agent will appear here."
        onOpen={(thread) => router.push(workspacePath(workspace.slug, `ai/chat/${thread.id}`))}
      />
      <WatchingSummary />
      <HubSection>
        <EaselAgentPageCard />
      </HubSection>
    </AiHubScreen>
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
    <ChatShell>
      <ConversationView
        conversation={conversation}
        variant="page"
        onNavigate={(url) => router.push(url)}
        autoFocus
      />
    </ChatShell>
  );
}
