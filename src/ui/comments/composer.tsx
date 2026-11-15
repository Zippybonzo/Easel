"use client";

import { cn } from "@/lib/cn";
import {
  matchQuality,
  rankPeople,
  readRecentPeople,
  rememberPickedPerson,
} from "@/lib/rank-people";
import { AgentAvatar, EaselAgentFace } from "@/ui/ai";
import { ArrowUp, Loader2 } from "@/ui/icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useOptionalWorkspace } from "../app/providers";
import { Avatar } from "../avatar";
import { Tooltip } from "../tooltip";
import {
  type Draft,
  activeMentionQuery,
  bodyToDraft,
  draftToBody,
  emptyDraft,
  insertMention,
  isEmptyDraft,
} from "./draft";
import { useMentionableAgents } from "./mentionable-agents";

export type Member = { id: string; name: string; username: string; avatarUrl: string | null };

/** A row of the @ menu: a person, or an agent (Easel Agent has `id` "easel"). */
type Pick = Member & { agent?: { icon: string | null } };

export function Composer({
  members,
  participants,
  initialBody,
  placeholder = "Add a comment…",
  autoFocus,
  submitLabel = "Send",
  onSubmit,
  onCancel,
  className,
}: {
  members: Member[];
  /** Everyone who has written in this thread; the @ suggestions list them first. */
  participants?: readonly string[];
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

  const scope = useOptionalWorkspace();
  const workspaceId = scope?.workspace.id ?? null;
  const me = scope?.user.id ?? null;
  const trigger = activeMentionQuery(draft.text, caret);
  const suggesting = !!trigger;
  // Read when the suggestions open, not on every keystroke, so the order holds while typing.
  const recent = useMemo(
    () => (suggesting ? readRecentPeople(workspaceId) : []),
    [suggesting, workspaceId],
  );
  const agents = useMentionableAgents();
  const matches = useMemo((): Pick[] => {
    if (!trigger) return [];
    const people: Pick[] = rankPeople(members, trigger.query, {
      me,
      thread: participants,
      recent,
    }).slice(0, 6);
    // Agents sit after people: Easel Agent and the custom agents this person may use.
    const bots: Pick[] = agents
      .filter((a) => matchQuality({ id: a.id, name: a.name }, trigger.query) !== null)
      .slice(0, 3)
      .map((a) => ({
        id: a.id,
        name: a.name,
        username: "Agent",
        avatarUrl: null,
        agent: { icon: a.icon },
      }));
    return [...people, ...bots];
  }, [members, participants, agents, me, recent, trigger?.query, trigger?.start]);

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

  const pick = (person: Pick) => {
    if (!trigger) return;
    const next = insertMention(draft, trigger.start, caret, {
      id: person.id,
      label: person.name,
      ...(person.agent ? { kind: "agent" as const } : {}),
    });
    if (!person.agent) rememberPickedPerson(workspaceId, person.id);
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
  const highlighted = matches[Math.min(index, matches.length - 1)];
  // The textarea keeps focus while the list is open, so say who the arrow keys are on.
  const announcement = highlighted
    ? `${index === 0 ? `${matches.length} ${matches.length === 1 ? "person" : "people"}. ` : ""}${highlighted.name}${
        highlighted.username ? `, ${highlighted.username}` : ""
      }, ${Math.min(index, matches.length - 1) + 1} of ${matches.length}`
    : "";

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
                "flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px]",
                i === index ? "bg-[var(--bg-hover)]" : "",
              )}
            >
              {m.agent ? (
                m.id === "easel" ? (
                  <EaselAgentFace size={20} className="text-[var(--text-secondary)]" />
                ) : (
                  <AgentAvatar icon={m.agent.icon} seed={m.id} size={20} />
                )
              ) : (
                <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={20} />
              )}
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              <span className="max-w-[40%] shrink-0 truncate text-[12px] text-[var(--text-secondary)]">
                {m.username}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <div
        aria-busy={busy || undefined}
        className="flex items-end gap-1 rounded-[8px] bg-[var(--bg-input)] py-1 pl-2 pr-1 shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[var(--shadow-focus)]"
      >
        <textarea
          ref={ref}
          data-bare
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
          className="easel-scroll max-h-40 min-h-[24px] min-w-0 flex-1 resize-none bg-transparent py-0.5 text-[14px] leading-[20px] outline-none placeholder:text-[var(--text-tertiary)]"
        />
        <Tooltip label={submitLabel} shortcut="Enter" side="top">
          <button
            type="button"
            onClick={submit}
            disabled={busy || isEmptyDraft(draft)}
            aria-label={submitLabel}
            aria-busy={busy || undefined}
            className={cn(
              "easel-hover easel-press flex h-6 w-6 shrink-0 items-center justify-center rounded-full disabled:cursor-default",
              isEmptyDraft(draft)
                ? "bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
                : "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)]",
            )}
          >
            {busy ? (
              <Loader2 size={14} className="easel-spin" aria-hidden />
            ) : (
              <ArrowUp size={14} aria-hidden />
            )}
          </button>
        </Tooltip>
      </div>
      {onCancel ? (
        <div className="mt-1 px-0.5 text-[12px] text-[var(--text-tertiary)]">
          Escape to{" "}
          <button
            type="button"
            className="easel-hover underline underline-offset-2 hover:text-[var(--text-secondary)]"
            onClick={onCancel}
          >
            cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}
