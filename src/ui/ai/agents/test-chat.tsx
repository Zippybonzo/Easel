"use client";

import { streamAi } from "@/ai/client";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { RotateCw } from "@/ui/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { type AgentTurn, emptyTurn, foldEvent } from "../agent/parts";
import { AiMarkdown } from "../markdown";
import { AiThinking } from "../parts";
import { AiPromptBox } from "../prompt-box";
import { AgentIcon } from "./agent-icon";
import { type AgentDraftState, browserTimezone } from "./lib";

type Turn = { id: number; prompt: string; turn: AgentTurn; running: boolean; error: string | null };

/** What a turn looks like while the draft is being tried: steps kept to one quiet line each. */
export function TurnView({ turn, running }: { turn: AgentTurn; running: boolean }) {
  const text = turn.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n\n");
  const steps = turn.parts.flatMap((p) => (p.type === "tools" ? p.steps : []));
  const active = steps.find((s) => s.state === "running");
  return (
    <div className="space-y-2">
      {steps.length ? (
        <ul className="space-y-0.5 text-[12px] text-[var(--text-tertiary)]" aria-label="Steps">
          {steps.map((s) => (
            <li
              key={s.id}
              className={cn("truncate", s.state === "error" && "text-[var(--danger-text)]")}
            >
              {s.state === "running" ? (
                <span className="ai-shimmer">{s.label}…</span>
              ) : (
                `${s.label}${s.detail ? ` · ${s.detail}` : ""}`
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {text ? (
        <AiMarkdown text={text} streaming={running && !active} />
      ) : running && !active ? (
        <AiThinking />
      ) : null}
    </div>
  );
}

export function TestChat({
  agentId,
  draft,
  canTest,
  reason,
}: {
  /** Null for an agent that has not been saved yet. */
  agentId: string | null;
  draft: AgentDraftState;
  canTest: boolean;
  reason?: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [value, setValue] = useState("");
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const live = useRef(draft);
  live.current = draft;
  const working = turns.at(-1)?.running ?? false;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns]);
  useEffect(() => () => abort.current?.abort(), []);

  const send = useCallback(
    async (prompt: string) => {
      const text = prompt.trim();
      if (!text || working) return;
      const id = Date.now();
      const history = turns.flatMap((t) => [
        { role: "user" as const, content: t.prompt },
        ...(t.turn.parts.some((p) => p.type === "text")
          ? [
              {
                role: "assistant" as const,
                content: t.turn.parts
                  .filter((p) => p.type === "text")
                  .map((p) => (p as { text: string }).text)
                  .join("\n"),
              },
            ]
          : []),
      ]);
      setValue("");
      setTurns((t) => [...t, { id, prompt: text, turn: emptyTurn(), running: true, error: null }]);
      const controller = new AbortController();
      abort.current = controller;
      const d = live.current;
      try {
        const outcome = await streamAi(
          `/api/ai/agents/${agentId ?? "draft"}/run`,
          {
            prompt: text,
            timeZone: browserTimezone(),
            turns: history.slice(-8),
            draft: {
              name: d.name || "Draft",
              instructions: d.instructions,
              model: d.model,
              // A starter still being typed is empty, which the server refuses.
              config: { ...d.config, starters: d.config.starters.filter((x) => x.trim()) },
              visibility: d.visibility,
            },
          },
          {
            signal: controller.signal,
            onEvent: (event) =>
              setTurns((all) =>
                all.map((t) => (t.id === id ? { ...t, turn: foldEvent(t.turn, event) } : t)),
              ),
          },
        );
        setTurns((all) =>
          all.map((t) =>
            t.id === id ? { ...t, running: false, error: outcome.error?.message ?? null } : t,
          ),
        );
      } catch (e) {
        setTurns((all) =>
          all.map((t) =>
            t.id === id
              ? {
                  ...t,
                  running: false,
                  error: e instanceof Error ? e.message : "Something went wrong. Try again.",
                }
              : t,
          ),
        );
      }
    },
    [agentId, turns, working],
  );

  const starters = draft.config.starters.filter(Boolean);
  return (
    <section aria-label="Test chat" className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
        <div className="flex min-w-0 items-center gap-2">
          <AgentIcon icon={draft.icon} size={24} seed={agentId ?? draft.name} />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-medium leading-[18px]">
              {draft.name || "New agent"}
            </h2>
            <p className="text-[12px] leading-[16px] text-[var(--text-tertiary)]">
              Try it with your unsaved changes
            </p>
          </div>
        </div>
        {turns.length ? (
          <Button
            size="sm"
            variant="subtle"
            onClick={() => {
              abort.current?.abort();
              setTurns([]);
            }}
          >
            <RotateCw size={13} /> Start over
          </Button>
        ) : null}
      </header>
      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-3" aria-live="polite">
        {turns.length === 0 ? (
          <div className="flex h-full flex-col justify-center gap-3 py-6 text-center">
            <p className="mx-auto max-w-[260px] text-[13px] leading-[19px] text-[var(--text-secondary)]">
              {canTest
                ? "Ask it something to see how it behaves. Nothing is saved and it can read and change what your tools and access allow."
                : reason}
            </p>
            {canTest && starters.length ? (
              <div className="flex flex-wrap justify-center gap-1.5">
                {starters.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="easel-hover max-w-full truncate rounded-full border border-[var(--border)] px-3 py-1 text-[13px] hover:bg-[var(--bg-hover)]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-5 pt-1">
            {turns.map((t) => (
              <div key={t.id} className="space-y-2.5">
                <div className="ml-auto w-fit max-w-[88%] rounded-[12px] bg-[var(--bg-hover)] px-3 py-1.5 text-[14px] leading-[20px] [overflow-wrap:anywhere]">
                  {t.prompt}
                </div>
                <TurnView turn={t.turn} running={t.running} />
                {t.error ? (
                  <p role="alert" className="text-[13px] text-[var(--danger-text)]">
                    {t.error}{" "}
                    <button type="button" className="underline" onClick={() => void send(t.prompt)}>
                      Try again
                    </button>
                  </p>
                ) : null}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        )}
      </div>
      <div className="px-3 pb-3">
        <AiPromptBox
          value={value}
          onChange={setValue}
          onSubmit={(v) => void send(v)}
          onStop={() => abort.current?.abort()}
          working={working}
          disabled={!canTest}
          placeholder={canTest ? "Ask it something…" : "Testing isn’t available"}
          aria-label="Message the agent"
          flat
          maxRows={5}
        />
      </div>
    </section>
  );
}
