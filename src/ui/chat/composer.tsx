"use client";

import { excerpt } from "@/lib/chat/format";
import {
  CHAT_BODY_MAX,
  type ChatMessage,
  type ChatPerson,
  type ChatRoomSummary,
} from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { Hash, Lock, SendHorizontal, SmilePlus, X } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AgentBadge, AuthorAvatar } from "./bits";
import { type MentionPair, activeTrigger, toTokens } from "./mentions";
import { ReactionPicker } from "./message";
import { sortRooms, useChat } from "./store";

/** Unsent words survive switching rooms (for this tab). */
const drafts = new Map<string, { text: string; pairs: MentionPair[] }>();

type Suggestion =
  | { kind: "person"; id: string; label: string; person: ChatPerson }
  | { kind: "agent"; id: string; label: string }
  | { kind: "room"; id: string; label: string; room: ChatRoomSummary };

export type ComposerHandle = { focus: () => void; insert: (text: string) => void };

export const Composer = forwardRef<
  ComposerHandle,
  {
    room: ChatRoomSummary;
    me: string;
    placeholder: string;
    replyTo: ChatMessage | null;
    onCancelReply: () => void;
    onSend: (body: string) => void;
    onTyping: () => void;
    onEditLast: () => void;
    disabled?: boolean;
  }
>(function Composer(
  { room, me, placeholder, replyTo, onCancelReply, onSend, onTyping, onEditLast, disabled },
  handle,
) {
  const chat = useChat();
  const saved = drafts.get(room.id);
  const [text, setText] = useState(saved?.text ?? "");
  const pairs = useRef<MentionPair[]>(saved?.pairs ?? []);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [caret, setCaret] = useState(0);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);

  useEffect(() => {
    drafts.set(room.id, { text, pairs: pairs.current });
  }, [room.id, text]);

  useImperativeHandle(handle, () => ({
    focus: () => ref.current?.focus(),
    insert: (value) => insertAtCaret(value),
  }));

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(Math.round(window.innerHeight * 0.4), el.scrollHeight)}px`;
  }, [text]);

  useEffect(() => {
    if (replyTo) ref.current?.focus();
  }, [replyTo]);

  const trigger = useMemo(() => activeTrigger(text, caret), [text, caret]);
  const open = !!trigger && dismissed !== trigger.start;

  useEffect(() => {
    if (trigger?.kind === "@" && !people) chat.loadPeople().then(setPeople, () => setPeople([]));
  }, [trigger?.kind, people, chat]);

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!trigger) return [];
    const q = trigger.query.toLowerCase();
    const hit = (name: string) =>
      !q ||
      name.toLowerCase().startsWith(q) ||
      name
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.startsWith(q));
    if (trigger.kind === "#")
      return sortRooms((chat.rooms ?? []).filter((r) => r.kind === "channel"))
        .filter((r) => hit(r.name ?? ""))
        .slice(0, 8)
        .map((r) => ({ kind: "room" as const, id: r.id, label: `#${r.name}`, room: r }));
    const agents: Suggestion[] = room.agents
      .map((id) => chat.agents[id])
      .filter((a): a is NonNullable<typeof a> => !!a && hit(a.name))
      .map((a) => ({ kind: "agent" as const, id: a.id, label: `@${a.name}` }));
    const members = new Set(room.members.map((m) => m.id));
    const list = (people ?? room.members)
      .filter((p) => p.id !== me && hit(p.name))
      .sort((a, b) => Number(members.has(b.id)) - Number(members.has(a.id)))
      .slice(0, 8)
      .map((p) => ({ kind: "person" as const, id: p.id, label: `@${p.name}`, person: p }));
    return [...agents, ...list].slice(0, 9);
  }, [trigger, chat.rooms, chat.agents, room.agents, room.members, people, me]);

  useEffect(() => setIndex(0), [trigger?.kind, trigger?.query]);

  const insertAtCaret = (value: string) => {
    const el = ref.current;
    const at = el?.selectionStart ?? text.length;
    const next = text.slice(0, at) + value + text.slice(el?.selectionEnd ?? at);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + value.length, at + value.length);
      setCaret(at + value.length);
    });
  };

  const choose = (s: Suggestion) => {
    if (!trigger) return;
    const token =
      s.kind === "person" ? `<@${s.id}>` : s.kind === "agent" ? `<@agent:${s.id}>` : `<#${s.id}>`;
    pairs.current = [...pairs.current, { label: s.label, token }];
    const before = text.slice(0, trigger.start);
    const after = text.slice(caret);
    const insert = `${s.label} `;
    const next = before + insert + after.replace(/^\S*/, "");
    setText(next);
    const at = before.length + insert.length;
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(at, at);
      setCaret(at);
    });
  };

  const send = useCallback(() => {
    const body = toTokens(text, pairs.current).trim();
    if (!body || disabled) return;
    if (body.length > CHAT_BODY_MAX) return;
    onSend(body);
    setText("");
    pairs.current = [];
    drafts.delete(room.id);
  }, [text, disabled, onSend, room.id]);

  const replyPerson = replyTo ? chat.people[replyTo.authorId] : undefined;
  const replyAgent = replyTo?.agentId ? chat.agents[replyTo.agentId] : null;
  const over = text.length > CHAT_BODY_MAX;

  return (
    <div className="easel-chat-composer-wrap">
      {open && suggestions.length ? (
        <div className="easel-chat-suggest easel-popper" role="listbox" aria-label="Suggestions">
          <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
            {trigger?.kind === "#" ? "Channels" : "People and agents"}
          </div>
          {suggestions.map((s, i) => (
            <button
              key={`${s.kind}:${s.id}`}
              type="button"
              role="option"
              aria-selected={i === index}
              onMouseEnter={() => setIndex(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(s);
              }}
              className={cn("easel-chat-suggest-row", i === index && "is-active")}
            >
              {s.kind === "person" ? (
                <AuthorAvatar person={s.person} size={20} />
              ) : s.kind === "agent" ? (
                <AuthorAvatar agent={chat.agents[s.id] ?? null} size={20} />
              ) : s.room.visibility === "private" ? (
                <Lock size={15} className="text-[var(--text-tertiary)]" />
              ) : (
                <Hash size={15} className="text-[var(--text-tertiary)]" />
              )}
              <span className="truncate">{s.label.slice(1)}</span>
              {s.kind === "agent" ? <AgentBadge /> : null}
              {s.kind === "room" && s.room.topic ? (
                <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                  {s.room.topic}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      <div className={cn("easel-chat-composer", replyTo && "has-reply", disabled && "is-disabled")}>
        {replyTo ? (
          <div className="easel-chat-replybar">
            <span className="min-w-0 truncate">
              Replying to{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                {replyAgent?.name ?? replyPerson?.name ?? "someone"}
              </strong>
              <span className="ml-1.5 text-[var(--text-tertiary)]">
                {excerpt(replyTo.body, 80, {
                  person: (id) => chat.people[id]?.name,
                  agent: (id) => chat.agents[id]?.name,
                })}
              </span>
            </span>
            <button
              type="button"
              aria-label="Cancel reply"
              onClick={onCancelReply}
              className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={12} />
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-1 px-2 py-1.5">
          <textarea
            ref={ref}
            rows={1}
            value={text}
            disabled={disabled}
            placeholder={placeholder}
            aria-label={placeholder}
            spellCheck
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
              setDismissed(null);
              if (e.target.value) onTyping();
            }}
            onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (open && suggestions.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setIndex((i) => (i + 1) % suggestions.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  choose(suggestions[index]!);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDismissed(trigger?.start ?? null);
                  return;
                }
              }
              if (e.key === "Escape" && replyTo) {
                e.preventDefault();
                onCancelReply();
                return;
              }
              if (e.key === "ArrowUp" && !text) {
                e.preventDefault();
                onEditLast();
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            className="easel-chat-input easel-scroll"
          />
          {over ? (
            <span className="self-center px-1 text-[12px] tabular-nums text-[var(--danger-text)]">
              {CHAT_BODY_MAX - text.length}
            </span>
          ) : null}
          <ReactionPicker
            open={emojiOpen}
            onOpenChange={setEmojiOpen}
            onPick={(emoji) => insertAtCaret(emoji)}
          >
            <button
              type="button"
              disabled={disabled}
              className="easel-chat-composer-btn"
              aria-label="Emoji"
            >
              <SmilePlus size={18} />
            </button>
          </ReactionPicker>
          <Tooltip label="Send" shortcut="enter">
            <button
              type="button"
              onClick={send}
              disabled={disabled || !text.trim() || over}
              className={cn("easel-chat-send", text.trim() && !over && "is-ready")}
              aria-label="Send"
            >
              <SendHorizontal size={16} />
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
});
