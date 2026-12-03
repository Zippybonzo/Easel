"use client";

import { excerpt, timeLabel } from "@/lib/chat/format";
import { type ChatMessage, QUICK_REACTIONS } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { IconPicker } from "@/ui/emoji-picker";
import {
  ArrowLeftRight,
  Copy,
  Link as LinkIcon,
  MailOpen,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Reply,
  SmilePlus,
  Trash2,
  UserPlus,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AgentBadge, AuthorAvatar } from "./bits";
import { MessageBody } from "./body";
import { toDisplay, toTokens } from "./mentions";
import { useChat } from "./store";

/** Messages from one author within this long read as one block, Discord style. */
const GROUP_MS = 7 * 60_000;

export function continues(prev: ChatMessage | undefined, m: ChatMessage): boolean {
  if (!prev || prev.kind !== "text" || m.kind !== "text" || m.replyTo) return false;
  if (prev.authorId !== m.authorId || prev.agentId !== m.agentId) return false;
  if (prev.deleted) return false;
  if (new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > GROUP_MS) return false;
  return new Date(prev.createdAt).toDateString() === new Date(m.createdAt).toDateString();
}

export type MessageActions = {
  reply: (m: ChatMessage) => void;
  edit: (m: ChatMessage | null) => void;
  save: (m: ChatMessage, body: string) => void;
  react: (m: ChatMessage, emoji: string, on: boolean) => void;
  pin: (m: ChatMessage, pinned: boolean) => void;
  remove: (m: ChatMessage) => void;
  markUnread: (m: ChatMessage) => void;
  jump: (messageId: string) => void;
  copyLink: (m: ChatMessage) => void;
};

export const MessageRow = memo(function MessageRow({
  message: m,
  grouped,
  me,
  canPost,
  canModerate,
  editing,
  highlight,
  fresh,
  pending,
  failed,
  actions,
  onRetry,
}: {
  message: ChatMessage;
  grouped: boolean;
  me: string;
  canPost: boolean;
  canModerate: boolean;
  editing: boolean;
  highlight: boolean;
  /** Arrived live (or was just sent): rises in. */
  fresh: boolean;
  pending?: boolean;
  failed?: boolean;
  actions: MessageActions;
  onRetry?: () => void;
}) {
  const chat = useChat();
  const person = chat.people[m.authorId];
  const agent = m.agentId ? (chat.agents[m.agentId] ?? null) : null;
  const mine = m.authorId === me && !m.agentId;
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const mentionsMe =
    !m.deleted &&
    (m.body.includes(`<@${me}>`) || (m.replyTo?.authorId === me && !m.replyTo.agentId && !mine));

  if (m.kind === "system") return <SystemRow message={m} me={me} fresh={fresh} />;

  const name = agent?.name ?? person?.name ?? "Someone";
  const time = timeLabel(m.createdAt);
  const full = new Date(m.createdAt).toLocaleString(undefined, {
    dateStyle: "full",
    timeStyle: "short",
  });

  return (
    <div
      id={`m-${m.id}`}
      data-message={m.id}
      className={cn(
        "easel-chat-message group/msg",
        grouped ? "is-grouped" : "is-head",
        fresh && "is-fresh",
        highlight && "is-highlight",
        mentionsMe && "is-mention",
        (menuOpen || pickerOpen) && "is-active",
        editing && "is-editing",
        pending && "is-pending",
        failed && "is-failed",
      )}
    >
      {m.replyTo ? <ReplyRef reply={m.replyTo} me={me} onJump={actions.jump} /> : null}
      <div className="flex gap-3">
        <div className="easel-chat-gutter">
          {grouped ? (
            <Tooltip label={full} side="left">
              <span className="easel-chat-stamp">{time}</span>
            </Tooltip>
          ) : (
            <AuthorAvatar person={person} agent={agent} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          {grouped ? null : (
            <div className="flex items-baseline gap-1.5 leading-[20px]">
              <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                {name}
              </span>
              {agent ? <AgentBadge /> : null}
              {agent && person ? (
                <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                  for {person.name}
                </span>
              ) : null}
              <Tooltip label={full}>
                <time
                  dateTime={m.createdAt}
                  className="shrink-0 text-[12px] text-[var(--text-tertiary)]"
                >
                  {time}
                </time>
              </Tooltip>
              {m.pinnedAt ? (
                <Pin
                  size={12}
                  className="shrink-0 self-center text-[var(--text-tertiary)]"
                  aria-label="Pinned"
                />
              ) : null}
            </div>
          )}
          {m.deleted ? (
            <div className="text-[14px] italic text-[var(--text-tertiary)]">Message deleted</div>
          ) : editing ? (
            <EditBox
              initial={m.body}
              onCancel={() => actions.edit(null)}
              onSave={(body) => actions.save(m, body)}
            />
          ) : (
            <div className="relative">
              <MessageBody body={m.body} me={me} />
              {m.editedAt ? (
                <Tooltip label={`Edited ${new Date(m.editedAt).toLocaleString()}`}>
                  <span className="ml-1 text-[11px] text-[var(--text-tertiary)]">(edited)</span>
                </Tooltip>
              ) : null}
              {grouped && m.pinnedAt ? (
                <Pin
                  size={11}
                  className="ml-1 inline text-[var(--text-tertiary)]"
                  aria-label="Pinned"
                />
              ) : null}
            </div>
          )}
          {failed ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-0.5 text-[12px] text-[var(--danger-text)] hover:underline"
            >
              Couldn’t send. Try again
            </button>
          ) : null}
          {m.reactions.length && !m.deleted ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {m.reactions.map((r) => {
                const on = r.users.includes(me);
                const who = r.users
                  .slice(0, 6)
                  .map((id) => (id === me ? "You" : (chat.people[id]?.name ?? "Someone")))
                  .join(", ");
                return (
                  <Tooltip
                    key={r.emoji}
                    label={`${who}${r.users.length > 6 ? ` and ${r.users.length - 6} more` : ""} reacted with ${r.emoji}`}
                  >
                    <button
                      type="button"
                      disabled={!canPost}
                      onClick={() => actions.react(m, r.emoji, !on)}
                      className={cn("easel-chat-reaction", on && "is-on")}
                      aria-pressed={on}
                    >
                      <span className="easel-chat-reaction-emoji">{r.emoji}</span>
                      <span key={r.count} className="easel-chat-reaction-count">
                        {r.count}
                      </span>
                    </button>
                  </Tooltip>
                );
              })}
              {canPost ? (
                <ReactionPicker
                  open={pickerOpen}
                  onOpenChange={setPickerOpen}
                  onPick={(emoji) => actions.react(m, emoji, true)}
                >
                  <button
                    type="button"
                    className="easel-chat-reaction is-add"
                    aria-label="Add reaction"
                  >
                    <SmilePlus size={14} />
                  </button>
                </ReactionPicker>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {m.deleted || editing || pending ? null : (
        <div className="easel-chat-toolbar" role="toolbar" aria-label="Message actions">
          {canPost
            ? QUICK_REACTIONS.slice(0, 3).map((emoji) => (
                <Tooltip key={emoji} label={`React with ${emoji}`}>
                  <button
                    type="button"
                    className="easel-chat-tool text-[15px]"
                    onClick={() =>
                      actions.react(
                        m,
                        emoji,
                        !m.reactions.some((r) => r.emoji === emoji && r.users.includes(me)),
                      )
                    }
                  >
                    {emoji}
                  </button>
                </Tooltip>
              ))
            : null}
          {canPost ? (
            <ReactionPicker
              open={pickerOpen}
              onOpenChange={setPickerOpen}
              onPick={(emoji) => actions.react(m, emoji, true)}
            >
              <button type="button" className="easel-chat-tool" aria-label="Add reaction">
                <SmilePlus size={16} />
              </button>
            </ReactionPicker>
          ) : null}
          {canPost ? (
            <Tooltip label="Reply">
              <button
                type="button"
                className="easel-chat-tool"
                aria-label="Reply"
                onClick={() => actions.reply(m)}
              >
                <Reply size={16} />
              </button>
            </Tooltip>
          ) : null}
          {mine && canPost ? (
            <Tooltip label="Edit">
              <button
                type="button"
                className="easel-chat-tool"
                aria-label="Edit"
                onClick={() => actions.edit(m)}
              >
                <Pencil size={15} />
              </button>
            </Tooltip>
          ) : null}
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <Tooltip label="More">
              <MenuTrigger asChild>
                <button type="button" className="easel-chat-tool" aria-label="More">
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="end" className="w-[210px]">
              {canPost ? (
                <MenuItem icon={<Reply size={15} />} onSelect={() => actions.reply(m)}>
                  Reply
                </MenuItem>
              ) : null}
              {mine && canPost ? (
                <MenuItem icon={<Pencil size={15} />} onSelect={() => actions.edit(m)}>
                  Edit message
                </MenuItem>
              ) : null}
              {canModerate ? (
                <MenuItem
                  icon={m.pinnedAt ? <PinOff size={15} /> : <Pin size={15} />}
                  onSelect={() => actions.pin(m, !m.pinnedAt)}
                >
                  {m.pinnedAt ? "Unpin" : "Pin message"}
                </MenuItem>
              ) : null}
              <MenuItem icon={<MailOpen size={15} />} onSelect={() => actions.markUnread(m)}>
                Mark unread
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                icon={<Copy size={15} />}
                onSelect={() => void navigator.clipboard?.writeText(m.body)}
              >
                Copy text
              </MenuItem>
              <MenuItem icon={<LinkIcon size={15} />} onSelect={() => actions.copyLink(m)}>
                Copy link
              </MenuItem>
              {mine || canModerate ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    destructive
                    icon={<Trash2 size={15} />}
                    onSelect={() => actions.remove(m)}
                  >
                    Delete message
                  </MenuItem>
                </>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
      )}
    </div>
  );
});

function ReplyRef({
  reply,
  me,
  onJump,
}: {
  reply: NonNullable<ChatMessage["replyTo"]>;
  me: string;
  onJump: (id: string) => void;
}) {
  const chat = useChat();
  const person = chat.people[reply.authorId];
  const agent = reply.agentId ? chat.agents[reply.agentId] : null;
  const name = agent?.name ?? person?.name ?? "Someone";
  const text = reply.deleted
    ? "Original message was deleted"
    : excerpt(reply.excerpt, 120, {
        person: (id) => chat.people[id]?.name,
        agent: (id) => chat.agents[id]?.name,
        room: (id) => chat.room(id)?.name,
      });
  return (
    <button
      type="button"
      className="easel-chat-replyref"
      onClick={() => !reply.deleted && onJump(reply.id)}
      disabled={reply.deleted}
    >
      <span className="easel-chat-replyref-curve" aria-hidden />
      <AuthorAvatar person={person} agent={agent} size={16} />
      <span
        className={cn(
          "shrink-0 font-semibold",
          !agent && reply.authorId === me
            ? "text-[var(--accent-text)]"
            : "text-[var(--text-secondary)]",
        )}
      >
        {agent ? name : `@${name}`}
      </span>
      <span className={cn("min-w-0 truncate", reply.deleted && "italic")}>{text || "…"}</span>
    </button>
  );
}

function SystemRow({
  message: m,
  me,
  fresh,
}: { message: ChatMessage; me: string; fresh: boolean }) {
  const chat = useChat();
  const person = chat.people[m.authorId];
  const leadsWithAgent = m.body.startsWith("<@agent:");
  const Icon = /^(added|joined|brought in)/.test(m.body)
    ? UserPlus
    : /^(left|removed|sent)/.test(m.body)
      ? ArrowLeftRight
      : Pencil;
  return (
    <div
      id={`m-${m.id}`}
      data-message={m.id}
      className={cn("easel-chat-system", fresh && "is-fresh")}
    >
      <div className="easel-chat-gutter">
        <Icon size={14} className="text-[var(--text-tertiary)]" />
      </div>
      <div className="min-w-0 flex-1 text-[13px] text-[var(--text-secondary)]">
        {leadsWithAgent ? null : (
          <span className="font-medium text-[var(--text-primary)]">
            {m.authorId === me ? "You" : (person?.name ?? "Someone")}{" "}
          </span>
        )}
        <MessageBody body={m.body} me={me} className="inline [&_p]:inline" />
        <span className="ml-1.5 text-[11px] text-[var(--text-tertiary)]">
          {timeLabel(m.createdAt)}
        </span>
      </div>
    </div>
  );
}

export function ReactionPicker({
  open,
  onOpenChange,
  onPick,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (emoji: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-[352px] p-0">
        <IconPicker
          allowedTabs={["Emoji"]}
          onChange={(icon) => {
            if (icon?.type === "emoji") {
              onPick(icon.emoji);
              onOpenChange(false);
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function EditBox({
  initial,
  onSave: save,
  onCancel,
}: {
  initial: string;
  onSave: (body: string) => void;
  onCancel: () => void;
}) {
  const chat = useChat();
  // Mentions are edited as the names they show, and turned back into tokens on save.
  const [shown] = useState(() =>
    toDisplay(initial, {
      person: (id) => chat.people[id]?.name,
      agent: (id) => chat.agents[id]?.name,
      room: (id) => chat.room(id)?.name ?? undefined,
    }),
  );
  const onSave = (value: string) => save(toTokens(value, shown.pairs));
  const [value, setValue] = useState(shown.text);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(320, el.scrollHeight)}px`;
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="easel-chat-editbox">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (value.trim()) onSave(value);
          }
        }}
        className="w-full resize-none bg-transparent text-[14px] leading-[21px] outline-none"
        aria-label="Edit message"
      />
      <div className="mt-1 text-[11px] text-[var(--text-tertiary)]">
        Escape to{" "}
        <button
          type="button"
          className="text-[var(--accent-text)] hover:underline"
          onClick={onCancel}
        >
          cancel
        </button>{" "}
        · Enter to{" "}
        <button
          type="button"
          className="text-[var(--accent-text)] hover:underline"
          onClick={() => value.trim() && onSave(value)}
        >
          save
        </button>
      </div>
    </div>
  );
}
