"use client";

import { useAi } from "@/ai/context";
import { api } from "@/lib/fetcher";
import type { CommentDTO } from "@/server/db/queries/comments";
import { AiMark } from "@/ui/ai/mark";
import { AiSummaryCard } from "@/ui/ai/summary-card";
import { createSummaryMemory, useSummary } from "@/ui/ai/use-summary";
import { Button } from "../button";

/**
 * "Summarise thread": for a discussion with several replies, what was raised, what was decided,
 * what is still open and who is waiting on whom. It shows inside the thread, closes with its
 * own button and is never saved as a comment. An answer is remembered for the session against
 * the thread as it stands (its length and last change), so reopening costs nothing, while a new
 * reply or an edit asks the model afresh.
 */

/** Comments it takes before a thread is long enough to be worth summarising. */
export const SUMMARY_MIN_COMMENTS = 4;

const memory = createSummaryMemory();

const stamp = (thread: CommentDTO[]) => {
  const last = thread[thread.length - 1];
  const edited = thread.reduce(
    (latest, c) => (c.editedAt && c.editedAt > latest ? c.editedAt : latest),
    "",
  );
  return `${thread.length}:${last?.id ?? ""}:${edited}`;
};

export function ThreadSummary({ pageId, thread }: { pageId: string; thread: CommentDTO[] }) {
  const ai = useAi();
  const threadId = thread[0]?.threadId;
  const eligible = ai.can("writing") && !!threadId && thread.length >= SUMMARY_MIN_COMMENTS;
  const summary = useSummary(
    eligible ? `${pageId}:${threadId}:${stamp(thread)}` : null,
    memory,
    async (signal) => {
      const result = await api<{ text: string; empty: boolean }>("/api/ai/summarize/thread", {
        method: "POST",
        json: { pageId, threadId, today: new Date().toISOString().slice(0, 10) },
        signal,
      });
      return result.text.trim() || "There is nothing in this thread to summarise yet.";
    },
  );
  if (!eligible) return null;

  if (!summary.open)
    return (
      <div className="mb-0.5 flex">
        <Button
          size="xs"
          variant="subtle"
          className="-ml-1 text-[var(--text-secondary)]"
          onClick={summary.run}
        >
          <AiMark size={13} />
          Summarise thread
        </Button>
      </div>
    );

  return (
    <AiSummaryCard
      className="mb-1.5"
      label="Thread summary"
      loadingLabel="Reading the thread"
      text={summary.text}
      loading={summary.loading}
      error={summary.error}
      onRetry={summary.run}
      onClose={summary.close}
    />
  );
}
