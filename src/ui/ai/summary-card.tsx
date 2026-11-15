"use client";

import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/fetcher";
import { X } from "@/ui/icons";
import { AiMark } from "./mark";
import { AiMarkdown } from "./markdown";
import { AiThinking } from "./parts";

/**
 * Where a one-shot "understand this" answer shows up (a version's changes, a comment thread):
 * a quiet violet-tinted card with the answer, a shimmer while it is being written, or the
 * reason it could not be. It is never saved anywhere; closing it just closes it.
 */

export type SummaryError = { code: string; message: string };

/** The words to show for a failed request. Server messages are already readable. */
export function summaryError(error: unknown): SummaryError {
  if (error instanceof ApiError) {
    if (
      error.code === "internal" ||
      error.code === "upstream_failed" ||
      error.code === "bad_response"
    )
      return { code: error.code, message: "The AI model didn’t answer. Try again in a moment." };
    return { code: error.code, message: error.message };
  }
  return { code: "internal", message: "Something went wrong. Try again." };
}

export function AiSummaryCard({
  label,
  loadingLabel,
  text,
  loading,
  error,
  onRetry,
  onClose,
  className,
}: {
  /** Names the card for screen readers and heads it: "Summary of changes". */
  label: string;
  loadingLabel: string;
  text: string | null;
  loading: boolean;
  error: SummaryError | null;
  onRetry: () => void;
  onClose: () => void;
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      aria-busy={loading}
      className={cn(
        "ai-rise rounded-[10px] border border-[var(--ai-border)] bg-[var(--ai-bg)] px-3 py-2.5",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {loading ? (
            <AiThinking label={loadingLabel} />
          ) : error ? (
            <div
              className="flex items-center gap-2 text-[13.5px] leading-[1.45] text-[var(--text-secondary)]"
              role="alert"
            >
              <AiMark size={15} tone="current" className="shrink-0 opacity-70" />
              <span className="min-w-0 flex-1 [text-wrap:pretty]">{error.message}</span>
              {error.code !== "ai_over_budget" &&
              error.code !== "forbidden" &&
              error.code !== "ai_unavailable" ? (
                <button type="button" className="ai-writing-link" onClick={onRetry}>
                  Try again
                </button>
              ) : null}
            </div>
          ) : (
            <>
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-[var(--ai-text)]">
                <AiMark size={13} />
                {label}
              </div>
              <AiMarkdown text={text ?? ""} />
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${label.toLowerCase()}`}
          className="easel-hover -mr-1 -mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
    </section>
  );
}
