"use client";

import { useAi } from "@/ai/context";
import type { RecordsCreated, RecordsDraft } from "@/ai/describe-records";
import { cn } from "@/lib/cn";
import { ApiError, apiPost } from "@/lib/fetcher";
import { DescribeRecords } from "@/ui/ai/describe-records";
import { AiMark } from "@/ui/ai/mark";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useCallback, useRef, useState } from "react";
import { addGhosts, dropGhosts, guessCount, useGhosts } from "../ai-activity";
import type { DatabaseStore } from "../store";

const PLACEHOLDER =
  "Describe what to add, like “three tasks for launch week: design review Friday with Ada, copy edit by Thursday (high)…”";

type Described = RecordsCreated & {
  nouns: RecordsDraft["nouns"];
  /** A database's rows are made on the queue: how many, and the id their update carries. */
  queued?: number;
  requestId?: string;
};

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

/**
 * What happens once rows made from a description exist: say how many, read them in, and bring
 * the first into view (it may have landed off screen).
 */
export function useDescribedRows(store: DatabaseStore) {
  const { toast } = useToast();
  return useCallback(
    async (result: Described) => {
      // Made on the queue: they arrive as a live update and drop into the view (../ai-activity);
      // until then the describe field says they're being written.
      if (result.queued && result.requestId && store.database) {
        addGhosts(
          store.database.pageId,
          result.requestId,
          result.queued,
          `${result.queued} ${result.queued === 1 ? result.nouns.one : result.nouns.many}`,
        );
        return;
      }
      const made = `${result.created} ${result.created === 1 ? result.nouns.one : result.nouns.many}`;
      toast(
        result.skipped.length
          ? `Created ${made}. ${result.skipped.length === 1 ? "One was" : `${result.skipped.length} were`} left out.`
          : `Created ${made}`,
      );
      await store.refresh();
      const first = result.ids[0];
      if (typeof first === "string")
        requestAnimationFrame(() =>
          document
            .querySelector(
              `[data-row-id="${CSS.escape(first)}"], [data-marquee-id="${CSS.escape(first)}"]`,
            )
            ?.scrollIntoView({ block: "nearest" }),
        );
    },
    [store, toast],
  );
}

/**
 * “or describe rows to add…” beside a view's “+ New”: New starts a blank row, this drafts rows
 * from what is typed. Enter opens the proposal under it, the same one the toolbar's “Describe
 * with AI” shows; pasting several lines opens it with them, unsent, so there is room to say
 * what to do with them first. Nothing is written until “Create”.
 */
export function DescribeRowsInput({
  store,
  className,
}: {
  store: DatabaseStore;
  className?: string;
}) {
  const ai = useAi();
  const [text, setText] = useState("");
  // Open: the proposal, with what it opened with and whether to draft it straight away.
  const [open, setOpen] = useState<{ text: string; draft: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const described = useDescribedRows(store);
  const { toast } = useToast();
  const databaseId = store.database?.pageId;
  const ghosts = useGhosts(databaseId);
  if (!databaseId || !ai.can("autofill")) return null;

  // Enter adds them straight away, written on the queue while the field shows the rows taking
  // shape; Shift+Enter (or pasting several lines) opens the proposal to look over first.
  const addNow = async (description: string) => {
    const requestId = crypto.randomUUID();
    const count = guessCount(description);
    addGhosts(databaseId, requestId, count, `${count} ${count === 1 ? "row" : "rows"}`);
    setText("");
    try {
      await apiPost("/api/ai/records/describe", {
        target: { databaseId, viewId: store.view?.id },
        description,
        timeZone: timeZone(),
        requestId,
      });
    } catch (e) {
      dropGhosts(databaseId, requestId);
      setText(description);
      toast(e instanceof ApiError ? e.message : "Those rows couldn’t be written", {
        tone: "error",
      });
    }
  };

  if (ghosts.length) {
    const total = ghosts.reduce((n, g) => n + g.count, 0);
    return (
      <span
        className={cn(
          "ai-writing-rows flex min-w-0 items-center gap-2 rounded-[6px] px-2 text-[14px]",
          className,
        )}
        role="status"
      >
        <AiMark size={14} working />
        <span className="ai-shimmer truncate">
          Writing {ghosts.length === 1 ? ghosts[0]!.label : `${total} rows`}…
        </span>
      </span>
    );
  }

  const close = (created: boolean) => {
    setOpen(null);
    if (created) setText("");
  };

  const typed = text.trim();
  return (
    <Popover open={!!open} onOpenChange={(next) => (next ? null : close(false))}>
      <PopoverAnchor asChild>
        <label
          className={cn(
            "easel-hover flex min-w-0 cursor-text items-center gap-2 rounded-[6px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] focus-within:bg-[var(--bg-hover)]",
            className,
          )}
        >
          <AiMark size={14} />
          <input
            ref={input}
            // The field's own background shows it has focus.
            data-bare=""
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!typed) return;
                if (e.shiftKey) setOpen({ text: typed, draft: true });
                else void addNow(typed);
              } else if (e.key === "Escape") {
                setText("");
                e.currentTarget.blur();
              }
            }}
            onPaste={(e) => {
              // Words for this field, not rows for the view it sits in.
              e.stopPropagation();
              const pasted = e.clipboardData.getData("text/plain");
              // A one-line field would run the lines together: open the full box with them.
              if (!pasted.includes("\n")) return;
              e.preventDefault();
              setOpen({ text: [text, pasted].filter(Boolean).join(text ? " " : ""), draft: false });
            }}
            placeholder="or describe rows to add…"
            aria-label="Describe rows to add with AI"
            maxLength={4000}
            className="h-full min-w-0 flex-1 bg-transparent text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />
          {typed ? (
            <span className="ai-rise shrink-0 text-[12px] text-[var(--text-tertiary)] max-sm:hidden">
              Enter to add · ⇧Enter to review
            </span>
          ) : null}
        </label>
      </PopoverAnchor>
      {open ? (
        <PopoverContent
          align="start"
          className="w-[min(520px,calc(100vw-24px))] p-0"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus({ preventScroll: true });
          }}
        >
          <DescribeRecords
            target={{ databaseId, viewId: store.view?.id }}
            placeholder={PLACEHOLDER}
            initialText={open.text}
            draftNow={open.draft}
            onClose={() => close(false)}
            onCreated={(result) => {
              close(true);
              void described(result);
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
