"use client";

import type {
  DraftRecord,
  RecordsCreated,
  RecordsDraft,
  RecordsTarget,
} from "@/ai/describe-records";
import { createLabel } from "@/ai/record-nouns";
import { cn } from "@/lib/cn";
import { ApiError, api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/inputs";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { AiMark } from "./mark";
import { AiPromptBox } from "./prompt-box";

/**
 * “Describe with AI”: say what to add (or paste notes), look over the proposed records, and
 * create the ones you tick. The same panel serves a database and a base table; only the target
 * it sends differs. Nothing is written until “Create”, and what is created is whatever the
 * server accepts again from the proposal, so the preview is the truth.
 *
 *   Enter sends · Shift+Enter breaks the line · Esc stops, then closes · ⌘/Ctrl+Enter creates.
 *
 * Typing again once there is a proposal changes it ("make the venue one high priority too"):
 * the proposal and the instruction are sent together.
 */

const CHIPS_SHOWN = 4;

/** Ticked by default unless something about the record didn't fit, or it has no title. */
export const defaultSelection = (records: DraftRecord[]) =>
  new Set(records.flatMap((r, i) => (r.title && !r.problems.length ? [i] : [])));

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

export function DescribeRecords({
  target,
  placeholder,
  initialText = "",
  draftNow = false,
  onClose,
  onCreated,
}: {
  target: RecordsTarget;
  placeholder: string;
  /** What the box opens with (typed or pasted somewhere else first). */
  initialText?: string;
  /** Draft `initialText` as soon as it opens, rather than wait for Enter. */
  draftNow?: boolean;
  onClose: () => void;
  onCreated: (result: RecordsCreated & { nouns: RecordsDraft["nouns"] }) => void;
}) {
  const [text, setText] = useState(initialText);
  const [draft, setDraft] = useState<RecordsDraft | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [working, setWorking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<{ message: string; blocked?: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const records = draft?.records ?? [];
  const count = useMemo(
    () => [...selected].filter((i) => records[i]?.title).length,
    [selected, records],
  );
  const busy = working || creating;

  const describe = async (request: string) => {
    if (busy || !request.trim()) return;
    const controller = new AbortController();
    abort.current = controller;
    setWorking(true);
    setError(null);
    try {
      const next = await api<RecordsDraft>("/api/ai/records/draft", {
        method: "POST",
        signal: controller.signal,
        json: {
          target,
          description: request,
          timeZone: timeZone(),
          ...(draft?.records.length
            ? { previous: draft.records.map((r) => ({ values: r.values })) }
            : {}),
        },
      });
      if (controller.signal.aborted) return;
      if (!next.records.length) {
        setError({ message: next.message ?? "Couldn’t find any records in that." });
        return;
      }
      setDraft(next);
      setSelected(defaultSelection(next.records));
      setText("");
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(failure(e));
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setWorking(false);
      }
    }
  };

  const stop = () => {
    abort.current?.abort();
    abort.current = null;
    setWorking(false);
  };

  // Opened with a request already typed: draft it at once. What was asked stays in the box
  // until the proposal arrives, so a request that finds nothing can be changed, not retyped.
  useEffect(() => {
    if (!draftNow || !initialText.trim()) return;
    void describe(initialText);
    return () => abort.current?.abort();
  }, []);

  const createSelected = async () => {
    if (!draft || busy || !count) return;
    setCreating(true);
    setError(null);
    try {
      const made = await api<RecordsCreated>("/api/ai/records/create", {
        method: "POST",
        json: {
          target,
          // A database's rows are made on the queue; this id comes back on the live update.
          requestId: crypto.randomUUID(),
          records: [...selected]
            .sort((a, b) => a - b)
            .flatMap((i) => (records[i]?.title ? [{ values: records[i]!.values }] : [])),
        },
      });
      onCreated({ ...made, nouns: draft.nouns });
    } catch (e) {
      setError(failure(e));
      setCreating(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void createSelected();
    }
  };

  const toggle = (index: number, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(index);
      else next.delete(index);
      return next;
    });

  return (
    <div onKeyDown={onKeyDown} className="flex flex-col gap-2 p-2">
      {draft ? (
        <div
          className={cn(
            "ai-rise flex flex-col gap-0.5 transition-opacity duration-[var(--dur-fade)]",
            working && "pointer-events-none opacity-60",
          )}
          aria-busy={working || undefined}
        >
          <div className="easel-scroll flex max-h-[min(340px,45vh)] flex-col gap-0.5 overflow-y-auto overscroll-contain">
            {records.map((record, index) => (
              <RecordRow
                // The server re-sends the whole list on a change, so position is the identity.
                key={index}
                record={record}
                primary={draft.primary}
                checked={selected.has(index)}
                onChange={(on) => toggle(index, on)}
              />
            ))}
          </div>
          {draft.notes.length || draft.truncated ? (
            <p className="px-2 pt-1 text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
              {[...draft.notes, draft.truncated ? "Only the first 25 are shown." : ""]
                .filter(Boolean)
                .join(" ")}
            </p>
          ) : null}
        </div>
      ) : working ? (
        <Drafting />
      ) : null}

      <AiPromptBox
        flat
        autoFocus
        value={text}
        onChange={setText}
        onSubmit={describe}
        onStop={stop}
        onEscape={onClose}
        working={working}
        disabled={creating}
        sendDisabled={error?.blocked}
        minRows={draft ? 1 : 2}
        maxRows={6}
        leading={<AiMark size={15} working={working} />}
        placeholder={draft ? "Change something, like “make them all high priority”" : placeholder}
        aria-label={draft ? "Change the proposed records" : "Describe the records to add"}
        submitLabel={draft ? "Change" : "Draft"}
      />

      {error ? (
        <p
          className="ai-rise px-1 text-[12px] leading-4 text-[var(--danger-text)] [text-wrap:pretty]"
          aria-live="polite"
        >
          {error.message}
        </p>
      ) : null}

      {draft ? (
        <div className="flex items-center gap-2 px-0.5">
          <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-tertiary)]">
            {selected.size === records.length
              ? `All ${records.length} ticked`
              : `${count} of ${records.length} ticked`}
          </span>
          <Button size="sm" variant="subtle" onClick={onClose} disabled={creating}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!count || working}
            loading={creating}
            onClick={() => void createSelected()}
            title="Create (⌘/Ctrl+Enter)"
          >
            {createLabel(count, draft.nouns)}
          </Button>
        </div>
      ) : (
        <p className="px-1 text-[12px] leading-4 text-[var(--text-tertiary)]">
          You’ll see what it would add before anything is created.
        </p>
      )}
    </div>
  );
}

function failure(error: unknown): { message: string; blocked?: boolean } {
  if (error instanceof ApiError)
    return {
      message: error.message,
      blocked: error.code === "ai_over_budget" || error.code === "ai_unavailable",
    };
  return { message: "Couldn’t reach the server. Check your connection and try again." };
}

function Drafting() {
  return (
    <div className="flex flex-col gap-1.5 px-2 py-1" aria-live="polite">
      <p className="ai-shimmer text-[13px] leading-5">Drafting records…</p>
      {[62, 48, 56].map((width) => (
        <div key={width} className="flex items-center gap-2" aria-hidden>
          <span className="h-4 w-4 shrink-0 rounded-[3px] bg-[var(--bg-hover)]" />
          <span className="h-3.5 rounded bg-[var(--bg-hover)]" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

export function RecordRow({
  record,
  primary,
  checked,
  onChange,
}: {
  record: DraftRecord;
  primary: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const shown = record.cells.slice(0, CHIPS_SHOWN);
  const more = record.cells.length - shown.length;
  const [first, ...rest] = record.problems;
  return (
    <label
      className={cn(
        "easel-hover flex items-start gap-2.5 rounded-[6px] px-2 py-1.5",
        record.title ? "cursor-pointer hover:bg-[var(--bg-hover)]" : "cursor-default",
      )}
    >
      <Checkbox
        checked={checked && !!record.title}
        disabled={!record.title}
        onCheckedChange={onChange}
        aria-label={`Include ${record.title || "this record"}`}
        className="mt-[3px]"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          className={cn(
            "truncate text-[14px] leading-[22px]",
            record.title ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
          )}
        >
          {record.title || `No ${primary.toLowerCase()} yet`}
        </span>
        {shown.length ? (
          <span className="flex flex-wrap gap-1">
            {shown.map((cell) => (
              <span
                key={cell.field}
                title={`${cell.field}: ${cell.text}`}
                className="inline-flex h-[20px] max-w-[220px] items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[12px] leading-[18px] text-[var(--text-secondary)]"
              >
                <span className="shrink-0 text-[var(--text-tertiary)]">{cell.field}</span>
                <span className="truncate text-[var(--text-primary)]">{cell.text}</span>
              </span>
            ))}
            {more > 0 ? (
              <span
                title={record.cells
                  .slice(CHIPS_SHOWN)
                  .map((c) => `${c.field}: ${c.text}`)
                  .join("\n")}
                className="inline-flex h-[20px] items-center px-1 text-[12px] text-[var(--text-tertiary)]"
              >
                +{more} more
              </span>
            ) : null}
          </span>
        ) : null}
        {first ? (
          <span
            className="flex items-start gap-1.5 text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]"
            title={record.problems.join("\n")}
          >
            <span
              aria-hidden
              className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-text-orange)]"
            />
            <span className="min-w-0">
              {first}
              {rest.length ? ` (and ${rest.length} more)` : ""}
            </span>
          </span>
        ) : null}
      </span>
    </label>
  );
}
