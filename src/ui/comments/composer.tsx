"use client";

import { cn } from "@/lib/cn";
import { ArrowUp } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Avatar } from "../avatar";
import {
  type Draft,
  activeMentionQuery,
  bodyToDraft,
  draftToBody,
  emptyDraft,
  insertMention,
  isEmptyDraft,
} from "./draft";

export type Member = { id: string; name: string; username: string; avatarUrl: string | null };

export function Composer({
  members,
  initialBody,
  placeholder = "Add a comment…",
  autoFocus,
  submitLabel = "Send",
  onSubmit,
  onCancel,
  className,
}: {
  members: Member[];
  initialBody?: any[];
  placeholder?: string;
  autoFocus?: boolean;
  submitLabel?: string;
  onSubmit: (body: any[]) => Promise<void> | void;
  onCancel?: () => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<Draft>(() =>
    initialBody ? bodyToDraft(initialBody) : emptyDraft,
  );
  const [caret, setCaret] = useState(0);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  const trigger = activeMentionQuery(draft.text, caret);
  const matches = useMemo(() => {
    if (!trigger) return [];
    const q = trigger.query.toLowerCase();
    return members
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q))
      .slice(0, 6);
  }, [members, trigger?.query, trigger?.start]);

  useEffect(() => {
    if (autoFocus) {
      const el = ref.current;
      el?.focus();
      const end = el?.value.length ?? 0;
      el?.setSelectionRange(end, end);
    }
  }, [autoFocus]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    if (pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [draft.text]);

  const pick = (person: Member) => {
    if (!trigger) return;
    const next = insertMention(draft, trigger.start, caret, { id: person.id, label: person.name });
    pendingCaret.current = next.caret;
    setDraft(next.draft);
    setCaret(next.caret);
    ref.current?.focus();
  };

  const submit = async () => {
    if (busy || isEmptyDraft(draft)) return;
    setBusy(true);
    try {
      await onSubmit(draftToBody(draft));
      if (!initialBody) {
        setDraft(emptyDraft);
        setCaret(0);
      }
    } catch {
      // The caller reports the failure; keep the draft so nothing typed is lost.
    } finally {
      setBusy(false);
    }
  };

  const open = matches.length > 0;

  return (
    <div className={cn("relative", className)}>
      {open ? (
        <div
          className="easel-popper absolute bottom-full left-0 right-0 z-20 mb-1 overflow-hidden rounded-[12px] bg-[var(--bg-primary)] p-1"
          style={{ boxShadow: "var(--shadow-popover)" }}
          role="listbox"
          aria-label="Mention someone"
        >
          {matches.map((m, i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === index}
              key={m.id}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(m);
              }}
              onMouseEnter={() => setIndex(i)}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px]",
                i === index ? "bg-[var(--bg-hover)]" : "",
              )}
            >
              <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={20} />
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              <span className="truncate text-[12px] text-[var(--text-tertiary)]">{m.username}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex items-end gap-1 rounded-[10px] bg-[var(--bg-input)] py-1 pl-2.5 pr-1 shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[var(--shadow-focus)]">
        <textarea
          ref={ref}
          rows={1}
          value={draft.text}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => {
            setDraft({ ...draft, text: e.target.value });
            setCaret(e.target.selectionStart);
            setIndex(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (open) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((index + 1) % matches.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((index - 1 + matches.length) % matches.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pick(matches[index] ?? matches[0]!);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setCaret(0);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape" && onCancel) {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
          }}
          className="max-h-40 min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-[14px] leading-[20px] outline-none placeholder:text-[var(--text-tertiary)] focus-visible:shadow-none"
        />
        <button
          type="button"
          onClick={submit}
          disabled={busy || isEmptyDraft(draft)}
          aria-label={submitLabel}
          title={submitLabel}
          className={cn(
            "easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
            isEmptyDraft(draft)
              ? "bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
              : "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]",
          )}
        >
          <ArrowUp size={14} />
        </button>
      </div>
      {onCancel ? (
        <div className="mt-1 text-[12px] text-[var(--text-tertiary)]">
          Escape to{" "}
          <button type="button" className="underline" onClick={onCancel}>
            cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}
