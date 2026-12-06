"use client";

import { browserTimeZone, createTypewriter, streamAi } from "@/ai/client";
import { openAgent } from "@/ai/open";
import { ApiError } from "@/lib/fetcher";
import { ArrowRight } from "@/ui/icons";
import { Command } from "cmdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { AiMark, AiMarkdown, AiThinking } from "..";
import { type AgentTurn, emptyTurn, foldEvent, turnText, webUrl } from "./parts";
import { Sources } from "./turn-view";

/**
 * Ask in search: when what's typed in quick find reads like a question, it can be answered in
 * place, with sources, and carried on in the agent panel.
 */

const QUESTION_START =
  /^(who|what|when|where|why|how|which|whose|is|are|was|were|can|could|do|does|did|should|will|would|has|have|summari[sz]e|explain|tell me|list|compare|find out)\b/i;

/** "how do we ship releases" reads as a question; "roadmap" does not. */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 8 || t.split(/\s+/).length < 3) return false;
  return t.endsWith("?") || QUESTION_START.test(t);
}

export const ASK_VALUE = "ai:ask";

export function AskAnswer({
  question,
  onNavigate,
  onContinue,
  itemValue,
}: {
  question: string;
  onNavigate: (url: string) => void;
  onContinue: () => void;
  /**
   * Inside a command list (quick find): “Continue in chat” is one of its items under this
   * value, so once the answer is in, Enter carries the question on instead of acting on
   * whatever row happens to be next.
   */
  itemValue?: string;
}) {
  const [turn, setTurn] = useState<AgentTurn>(emptyTurn);
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    const abort = new AbortController();
    setTurn(emptyTurn());
    setState("working");
    setError(null);
    const typewriter = createTypewriter(
      (v) => live.current && setTurn((t) => foldEvent(t, { t: "text", v })),
    );
    void streamAi(
      "/api/ai/ask",
      { question, timeZone: browserTimeZone() },
      {
        signal: abort.signal,
        onEvent: (event) => {
          if (!live.current) return;
          if (event.t === "text") typewriter.push(event.v);
          else if (event.t === "error") {
            setError(event.message);
            setState("error");
          } else setTurn((t) => foldEvent(t, event));
        },
      },
    )
      .then(async (outcome) => {
        await typewriter.done();
        if (!live.current) return;
        if (outcome.finish !== "error") setState("done");
      })
      .catch((e) => {
        typewriter.flush();
        if (!live.current) return;
        setError(e instanceof ApiError ? e.message : "Couldn’t get an answer. Try again.");
        setState("error");
      });
    return () => {
      live.current = false;
      abort.abort();
    };
  }, [question, attempt]);

  const text = turnText(turn);
  const step = turn.parts
    .flatMap((p) => (p.type === "tools" ? p.steps : []))
    .filter((s) => s.state === "running")
    .at(-1);
  const citeOf = useCallback(
    (n: number) => {
      const c = turn.cites.find((s) => s.n === n);
      return c ? { title: c.title, href: c.url ?? (c.pageId ? `/${c.pageId}` : undefined) } : null;
    },
    [turn.cites],
  );

  return (
    <div
      className="ai-rise mx-1 mb-2 mt-1 rounded-[8px] border border-[var(--ai-border)] bg-[var(--ai-bg)] px-3 py-2.5"
      aria-live="polite"
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--ai-text)]">
        <AiMark size={13} working={state === "working"} tone="violet" />
        Easel Agent
      </div>
      {state === "error" ? (
        <p className="text-[14px] text-[var(--text-primary)]">
          {error}{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </p>
      ) : text ? (
        <AiMarkdown
          text={text}
          streaming={state === "working"}
          onCite={citeOf}
          onCiteClick={(n) => {
            const c = turn.cites.find((s) => s.n === n);
            const url = webUrl(c?.url);
            if (url) window.open(url, "_blank", "noopener,noreferrer");
            else if (c?.pageId) onNavigate(`/${c.pageId}`);
          }}
        />
      ) : (
        <AiThinking
          label={step?.label ?? "Looking through the workspace"}
          mark={false}
          className="text-[13px] text-[var(--text-secondary)]"
        />
      )}
      {state === "done" ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <Sources cites={turn.cites} text={text} onOpen={(url) => onNavigate(url)} />
          {itemValue ? (
            <Command.Item
              value={itemValue}
              onSelect={onContinue}
              className="easel-hover ml-auto flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[13px] font-medium text-[var(--ai-text)] outline-none hover:bg-[var(--ai-bg-strong)] data-[selected=true]:bg-[var(--ai-bg-strong)]"
            >
              Continue in chat
              <ArrowRight size={14} />
            </Command.Item>
          ) : (
            <button
              type="button"
              onClick={onContinue}
              className="easel-hover ml-auto flex h-7 items-center gap-1 rounded-[6px] px-2 text-[13px] font-medium text-[var(--ai-text)] outline-none hover:bg-[var(--ai-bg-strong)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              Continue in chat
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export const continueInChat = (question: string) => openAgent({ prompt: question, send: true });
