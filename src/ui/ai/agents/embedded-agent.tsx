"use client";

import { streamAi } from "@/ai/client";
import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { ApiError, apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { ArrowRight, ChevronDown } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import { type AgentTurn, emptyTurn, foldEvent } from "../agent/parts";
import { AiMark } from "../mark";
import { AiPromptBox } from "../prompt-box";
import { AgentIcon } from "./agent-icon";
import { type AgentDTO, browserTimezone } from "./lib";
import { TurnView } from "./test-chat";

/**
 * A custom agent set into a page: its name and what it does, a prompt, and its answer streamed
 * in place. The editor's `agentEmbed` block renders this and owns nothing else about agents.
 * Whoever asks gets answers within their own access: the agent acts as the viewer.
 */
export type EmbeddedAgentProps = {
  /** Null shows the picker ("Choose an agent"). */
  agentId: string | null;
  /** The page the block sits on: the agent is told it is being asked from here. */
  pageId: string;
  /** Whether the viewer may change which agent the block shows. */
  editable: boolean;
  onPick: (agentId: string) => void;
};

const frame = "my-1 rounded-[12px] border border-[var(--border)] bg-[var(--bg-primary)]";

function Quiet({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div
      className={`${frame} flex items-center justify-between gap-3 px-3.5 py-3 text-[14px] text-[var(--text-secondary)]`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <AiMark size={15} tone="current" className="text-[var(--text-tertiary)]" />{" "}
        <span>{children}</span>
      </span>
      {action}
    </div>
  );
}

function AgentChooser({ onPick, label }: { onPick: (id: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [agents, setAgents] = useState<AgentDTO[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open || agents) return;
    apiGet<{ agents: AgentDTO[] }>("/api/ai/agents")
      .then((r) => setAgents(r.agents.filter((a) => a.enabled && a.config.origin !== "watch")))
      .catch(() => setError(true));
  }, [open, agents]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          {label} <ChevronDown size={13} />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-1.5" align="start">
        {error ? (
          <p className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">
            Couldn’t load agents. Close this and try again.
          </p>
        ) : !agents ? (
          <div className="space-y-1.5 p-1">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-8" radius={8} />
            ))}
          </div>
        ) : agents.length === 0 ? (
          <p className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">
            No agents are switched on yet. Make one in the Agents tab.
          </p>
        ) : (
          <ul aria-label="Agents">
            {agents.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className="easel-hover flex min-h-[40px] w-full items-center gap-2.5 rounded-[8px] px-2 text-left hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:outline-none"
                  onClick={() => {
                    onPick(a.id);
                    setOpen(false);
                  }}
                >
                  <AgentIcon icon={a.icon} size={24} seed={a.id} />
                  <span className="min-w-0">
                    <span className="block truncate text-[14px]">{a.name}</span>
                    {a.description ? (
                      <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                        {a.description}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function EmbeddedAgent({ agentId, pageId, editable, onPick }: EmbeddedAgentProps) {
  const ai = useAi();
  const [agent, setAgent] = useState<AgentDTO | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [value, setValue] = useState("");
  const [turn, setTurn] = useState<AgentTurn | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [asked, setAsked] = useState("");
  const abort = useRef<AbortController | null>(null);
  const usable = ai.enabled && ai.can("customAgents");

  /** Shows the last exchange of the person's continuing thread with this agent, if they have one. */
  const resume = useCallback(async (id: string, current: () => boolean) => {
    try {
      const { threadId: found } = await apiGet<{ threadId: string | null }>(
        `/api/ai/agents/${id}/conversation`,
      );
      if (!found || !current()) return;
      const data = await apiGet<{
        messages: (
          | { role: "user"; turn: { text: string } }
          | { role: "assistant"; turn: AgentTurn }
        )[];
      }>(`/api/ai/threads/${found}`);
      if (!current()) return;
      const reply = [...data.messages].reverse().find((m) => m.role === "assistant");
      const question = [...data.messages].reverse().find((m) => m.role === "user");
      setThreadId(found);
      if (reply?.role === "assistant" && question?.role === "user") {
        setAsked(question.turn.text);
        setTurn(reply.turn);
      }
    } catch {
      // Starting fresh is always possible; the server still continues the thread.
    }
  }, []);

  useEffect(() => {
    setTurn(null);
    setThreadId(null);
    setError(null);
    if (!agentId || !usable) {
      setState("ready");
      setAgent(null);
      return;
    }
    let live = true;
    setState("loading");
    apiGet<{ agent: AgentDTO }>(`/api/ai/agents/${agentId}`)
      .then((r) => {
        if (!live) return;
        setAgent(r.agent);
        setState(r.agent.archived ? "missing" : "ready");
        // An agent with one continuing thread picks up where the person left off, rather than
        // looking as if it has never heard from them (the server continues it either way).
        if (r.agent.config.conversation === "continuous") void resume(agentId, () => live);
      })
      .catch((e) => {
        if (!live) return;
        setState(
          e instanceof ApiError && (e.status === 404 || e.status === 403) ? "missing" : "error",
        );
      });
    return () => {
      live = false;
    };
  }, [agentId, usable, resume]);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || !agentId || working) return;
      setValue("");
      setAsked(prompt);
      setTurn(emptyTurn());
      setError(null);
      setWorking(true);
      const controller = new AbortController();
      abort.current = controller;
      try {
        const outcome = await streamAi(
          `/api/ai/agents/${agentId}/run`,
          {
            prompt,
            pageId,
            embed: true,
            timeZone: browserTimezone(),
            ...(threadId ? { threadId } : {}),
          },
          {
            signal: controller.signal,
            onEvent: (e) => {
              if (e.t === "meta" && e.threadId) setThreadId(e.threadId);
              setTurn((t) => foldEvent(t ?? emptyTurn(), e));
            },
          },
        );
        if (outcome.error) setError(outcome.error.message);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      } finally {
        setWorking(false);
      }
    },
    [agentId, pageId, threadId, working],
  );

  if (!agentId)
    return editable ? (
      <div className={`${frame} flex flex-col items-start gap-2 px-3.5 py-3.5`}>
        <div className="flex items-center gap-2 text-[14px] font-medium">
          <AiMark size={16} /> Add an agent to this page
        </div>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Anyone on the page can ask it questions. It answers from what they can see.
        </p>
        {usable ? (
          <AgentChooser onPick={onPick} label="Choose an agent" />
        ) : (
          <p className="text-[13px] text-[var(--text-tertiary)]">
            Agents aren’t available right now.
          </p>
        )}
      </div>
    ) : (
      <Quiet>No agent chosen yet.</Quiet>
    );

  if (!usable)
    return (
      <Quiet>
        {ai.enabled ? "Agents aren’t available to you here." : "AI is paused for this workspace."}
      </Quiet>
    );
  if (state === "loading")
    return (
      <div className={`${frame} p-3.5`} aria-busy>
        <Skeleton className="h-10 w-1/2" radius={8} />
      </div>
    );
  if (state === "missing" || (agent && !agent.enabled))
    return (
      <Quiet
        action={editable ? <AgentChooser onPick={onPick} label="Choose another" /> : undefined}
      >
        {agent && !agent.enabled
          ? `${agent.name} is switched off.`
          : "This agent isn’t available. It may have been removed or made private."}
      </Quiet>
    );
  if (state === "error" || !agent)
    return (
      <Quiet
        action={
          <Button
            size="sm"
            onClick={() => {
              setState("loading");
              apiGet<{ agent: AgentDTO }>(`/api/ai/agents/${agentId}`)
                .then((r) => {
                  setAgent(r.agent);
                  setState("ready");
                })
                .catch(() => setState("error"));
            }}
          >
            Try again
          </Button>
        }
      >
        Couldn’t load this agent.
      </Quiet>
    );

  return (
    <section className={`${frame} overflow-hidden`} aria-label={agent.name}>
      <header className="flex items-start gap-3 px-3.5 pt-3.5">
        <AgentIcon icon={agent.icon} size={36} seed={agent.id} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold leading-[20px]">{agent.name}</h3>
          {agent.description ? (
            <p className="line-clamp-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
              {agent.description}
            </p>
          ) : null}
        </div>
        {editable ? <AgentChooser onPick={onPick} label="Change" /> : null}
      </header>

      {!turn && agent.config.starters.length ? (
        <div className="flex flex-wrap gap-1.5 px-3.5 pt-3">
          {agent.config.starters.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => void ask(s)}
              className="easel-hover max-w-full truncate rounded-full border border-[var(--border)] px-3 py-1 text-[13px] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}

      {turn ? (
        <div className="px-3.5 pt-3" aria-live="polite">
          <p className="mb-2 text-[13px] text-[var(--text-tertiary)] [overflow-wrap:anywhere]">
            {asked}
          </p>
          <TurnView turn={turn} running={working} />
          {error ? (
            <p role="alert" className="mt-2 text-[13px] text-[var(--danger-text)]">
              {error}{" "}
              <button type="button" className="underline" onClick={() => void ask(asked)}>
                Try again
              </button>
            </p>
          ) : null}
          {!working && threadId ? (
            <div className="mt-2">
              <Button
                size="sm"
                variant="subtle"
                onClick={() => openAgent({ agentId: agent.id, threadId })}
              >
                Open in agent <ArrowRight size={13} />
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="p-2.5">
        <AiPromptBox
          value={value}
          onChange={setValue}
          onSubmit={(v) => void ask(v)}
          onStop={() => abort.current?.abort()}
          working={working}
          placeholder={`Ask ${agent.name}…`}
          aria-label={`Ask ${agent.name}`}
          flat
          maxRows={5}
        />
      </div>
    </section>
  );
}
