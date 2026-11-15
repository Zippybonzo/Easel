"use client";

import { useAi } from "@/ai/context";
import { api } from "@/lib/fetcher";
import { AiMark } from "@/ui/ai/mark";
import { AiSummaryCard } from "@/ui/ai/summary-card";
import { createSummaryMemory, useSummary } from "@/ui/ai/use-summary";
import { Button } from "@/ui/button";
import { Tooltip } from "@/ui/tooltip";
import { CURRENT } from "./api";

/**
 * "Summarise changes" in page history: a few plain bullets on what changed in the version being
 * looked at compared with the one before it, which is the same pair the viewer highlights. Each
 * pair is remembered for the session, so going back to a version already summarised shows its
 * summary again without another request. The current version is remembered against its last
 * edit, so a page that has since changed is summarised afresh.
 */

const memory = createSummaryMemory();

export type ChangeSummaryPair = {
  pageId: string;
  versionId: string;
  /** The version before it; null when it is the oldest or the list has not reached it yet. */
  previousId: string | null;
  /** When the current version was last edited, which stands in for its identity. */
  currentAt: string | null;
};

export function useChangeSummary({ pageId, versionId, previousId, currentAt }: ChangeSummaryPair) {
  const ai = useAi();
  const available = ai.can("writing") && !!previousId;
  const key =
    available && previousId
      ? `${pageId}:${versionId === CURRENT ? `current@${currentAt ?? ""}` : versionId}>${previousId}`
      : null;
  const summary = useSummary(key, memory, async (signal) => {
    const result = await api<{ text: string }>("/api/ai/summarize/changes", {
      method: "POST",
      json: { pageId, versionId, againstId: previousId },
      signal,
    });
    return result.text.trim() || "No changes between these two versions.";
  });
  return { ...summary, available };
}

export type ChangeSummary = ReturnType<typeof useChangeSummary>;

/** The entry point: a small AI button in the history header. */
export function SummariseChangesButton({
  summary,
  compact,
}: {
  summary: ChangeSummary;
  compact?: boolean;
}) {
  if (!summary.available) return null;
  const busy = summary.loading;
  return (
    <Tooltip label="Explain what changed in this version" side="bottom" disabled={!compact}>
      <Button
        size="xs"
        variant="subtle"
        disabled={busy}
        onClick={summary.run}
        aria-label="Summarise changes"
        aria-pressed={summary.open}
        className="shrink-0"
      >
        <AiMark size={14} working={busy} />
        {compact ? null : "Summarise changes"}
      </Button>
    </Tooltip>
  );
}

/** The answer, above the version, closed with its own button. */
export function ChangeSummaryCard({ summary }: { summary: ChangeSummary }) {
  if (!summary.available || !summary.open) return null;
  return (
    <div className="mx-auto w-full max-w-[708px] px-4 pt-3 sm:px-6">
      <AiSummaryCard
        label="Summary of changes"
        loadingLabel="Reading the changes"
        text={summary.text}
        loading={summary.loading}
        error={summary.error}
        onRetry={summary.run}
        onClose={summary.close}
      />
    </div>
  );
}
