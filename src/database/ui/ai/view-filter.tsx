"use client";

import { useAi } from "@/ai/context";
import { ApiError, api } from "@/lib/fetcher";
import { AiMark } from "@/ui/ai/mark";
import { AiPromptBox } from "@/ui/ai/prompt-box";
import { useToast } from "@/ui/toast";
import { useRef, useState } from "react";
import { viewerTimezone } from "../../properties/date";
import type { DatabaseStore } from "../../store";
import type { FilterGroup, SortSpec } from "../../types";

/**
 * The AI row at the top of a view's filter panel: say what to show, and the view's filters and
 * sorts are set to match. It goes through the store's ordinary `updateView`, so the result is
 * saved, shared and undoable like a hand-built filter, and appears in the panel and as chips.
 *
 * What the sentence mentions is replaced and the rest is kept: "newest first" changes the sort
 * and leaves the filters, "deals over 10k" changes the filters and leaves the sort.
 */

type Answer = {
  applied: boolean;
  message: string | null;
  filter: FilterGroup | null;
  sorts: SortSpec[];
  explanation: string;
  skipped: string[];
};

export function AiFilterPrompt({ store }: { store: DatabaseStore }) {
  const ai = useAi();
  const { toast } = useToast();
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);
  // The view can change while the model thinks; undo has to restore what was there at the end.
  const latest = useRef(store);
  latest.current = store;

  if (!ai.can("autofill") || !store.view) return null;
  const viewId = store.view.id;

  const submit = async (request: string) => {
    if (asking || !request.trim()) return;
    const controller = new AbortController();
    abort.current = controller;
    setAsking(true);
    setNote(null);
    try {
      const answer = await api<Answer>("/api/ai/view-filter", {
        method: "POST",
        signal: controller.signal,
        json: { viewId, request, timezone: viewerTimezone() },
      });
      if (controller.signal.aborted) return;
      if (!answer.applied) {
        setNote({ text: answer.message ?? "Couldn’t turn that into filters.", error: true });
        return;
      }
      const current = latest.current.database?.views.find((v) => v.id === viewId);
      const before = { filter: current?.filter ?? null, sorts: current?.sorts ?? [] };
      void latest.current.updateView(
        {
          ...(answer.filter ? { filter: answer.filter } : {}),
          ...(answer.sorts.length ? { sorts: answer.sorts } : {}),
        },
        viewId,
      );
      setAsk("");
      setNote({
        text: [
          answer.explanation || "The view now matches that.",
          answer.skipped.length ? `Left out: ${answer.skipped.join(" ")}` : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
      toast(answer.filter ? "Filters replaced" : "Sort replaced", {
        action: {
          label: "Undo",
          onClick: () => void latest.current.updateView(before, viewId),
        },
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      setNote({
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
    <div className="border-b border-[var(--border)] p-2">
      <AiPromptBox
        flat
        value={ask}
        onChange={setAsk}
        onSubmit={submit}
        onStop={() => {
          abort.current?.abort();
          abort.current = null;
          setAsking(false);
        }}
        working={asking}
        maxRows={3}
        leading={<AiMark size={15} working={asking} />}
        placeholder="Describe what to show, like “my open tasks due this week”"
        aria-label="Describe what to show"
        submitLabel="Apply to view"
      />
      {note ? (
        <p
          className={
            note.error
              ? "ai-rise mt-1.5 px-0.5 text-[12px] leading-[16px] text-[var(--danger-text)] [text-wrap:pretty]"
              : "ai-rise mt-1.5 px-0.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]"
          }
          aria-live="polite"
        >
          {note.text}
        </p>
      ) : null}
    </div>
  );
}
