"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiPost } from "@/lib/fetcher";
import type { GrafanaQuery } from "@/lib/grafana/config";
import { AiMark } from "@/ui/ai/mark";
import { AiPromptBox } from "@/ui/ai/prompt-box";
import { useEffect, useRef, useState } from "react";

type Suggestion = { expr: string; explanation: string; series: number };

/**
 * "Describe a query": a prompt above a query that writes or changes its PromQL. The server
 * only answers with a query that has already run against the workspace's Grafana, so what lands
 * in the row works; the previous query stays one click away until the next change.
 */
export function QueryAsk({
  query,
  datasourceUid,
  apply,
  restore,
}: {
  query: GrafanaQuery;
  datasourceUid: string;
  /** Puts the new PromQL into the row (in the builder when it can show it). */
  apply: (expr: string) => void;
  restore: (previous: GrafanaQuery) => void;
}) {
  const ai = useAi();
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{
    text: string;
    error?: boolean;
    previous?: GrafanaQuery;
  } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  if (!ai.can("writing")) return null;

  const describe = async (request: string) => {
    if (asking || !request.trim()) return;
    const controller = new AbortController();
    abort.current = controller;
    setAsking(true);
    setAnswer(null);
    const previous = query;
    try {
      const result = await apiPost<Suggestion>("/api/ai/promql", {
        datasourceUid,
        request,
        current: query.expr.trim() || null,
      });
      if (controller.signal.aborted) return;
      apply(result.expr);
      const note = result.series
        ? ""
        : " It runs, but found no data in the last hour: check the time range or the filters.";
      setAnswer({
        text: `${result.explanation || "Written."}${note}`,
        previous: previous.expr.trim() ? previous : undefined,
      });
      setAsk("");
    } catch (e) {
      if (controller.signal.aborted) return;
      setAnswer({
        text:
          e instanceof ApiError
            ? e.message
            : "Couldn’t reach the server. Check your connection and try again.",
        error: true,
      });
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setAsking(false);
      }
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <AiPromptBox
        flat
        value={ask}
        onChange={setAsk}
        onSubmit={(value) => void describe(value)}
        onStop={() => {
          abort.current?.abort();
          abort.current = null;
          setAsking(false);
        }}
        working={asking}
        maxRows={3}
        leading={<AiMark size={15} working={asking} />}
        placeholder={
          query.expr.trim()
            ? "Describe a change, such as “split by status code”…"
            : "Describe what to chart, such as “95th percentile request latency by route”…"
        }
        aria-label="Describe the query"
        submitLabel="Write query"
        onKeyDown={(e) => {
          // Keep keys away from the page editor around the dialog, as the PromQL editor does.
          e.stopPropagation();
        }}
      />
      {answer ? (
        <p
          className={
            answer.error
              ? "ai-rise px-0.5 text-[12px] leading-[16px] text-[var(--danger-text)] [text-wrap:pretty]"
              : "ai-rise px-0.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]"
          }
          aria-live="polite"
        >
          {answer.text}
          {answer.previous ? (
            <>
              {" "}
              <button
                type="button"
                className="font-medium text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-current"
                onClick={() => {
                  if (answer.previous) restore(answer.previous);
                  setAnswer(null);
                }}
              >
                Undo
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
