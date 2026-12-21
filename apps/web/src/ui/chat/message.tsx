"use client";

import { parseActivityBody } from "@/lib/activities/registry";
import { BOT_AGENT_ID } from "@/lib/chat/automations";
import { excerpt, fullTimeLabel, timeLabel } from "@/lib/chat/format";
import { type ChatMessage, QUICK_REACTIONS } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { IconPicker } from "@/ui/emoji-picker";
import {
  ArrowLeftRight,
  Copy,
  Knight,
  Link as LinkIcon,
  MailOpen,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Quote,
  Reply,
  SmilePlus,
  Trash2,
  UserPlus,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { ProfileTrigger } from "@/ui/profile/profile-card";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityCard } from "./activities/card";
import { AddEmojiDialog } from "./add-emoji";
import { AgentBadge, AuthorAvatar } from "./bits";
import { EmojiGlyph, MessageBody, emojiLabel } from "./body";
import { loadCustomEmoji } from "./emoji";
import { isComposingKey } from "./keys";
import { toDisplay, toTokens } from "./mentions";
import { knownPageTitle } from "./page-refs";
import { useChat } from "./store";

/** Messages from one author within this long read as one block, Discord style. */
const GROUP_MS = 7 * 60_000;

/** What a tap on a message leaves alone: its controls, pickers, and anything an editor owns. */
const TAP_SKIP =
  "button, a[href], input, textarea, img, [role='button'], [role='menu'], [role='dialog'], [contenteditable='true'], [data-radix-popper-content-wrapper]";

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
  /** Drops a message that couldn't be sent. */
  discard: (m: ChatMessage) => void;
  markUnread: (m: ChatMessage) => void;
  jump: (messageId: string) => void;
  copyLink: (m: ChatMessage) => void;
  /** Quotes it in the composer (as `> …`). */
  quote?: (m: ChatMessage) => void;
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
  const { toast } = useToast();
  const person = chat.people[m.authorId];
  const agent = m.agentId ? (chat.agents[m.agentId] ?? null) : null;
  const mine = m.authorId === me && !m.agentId;
  // An activity's card is the server's: it can be deleted but not edited.
  const editable = mine && !parseActivityBody(m.body);
  const [menuOpen, setMenuOpen] = useState(false);
  // Which of the two "Add reaction" buttons (toolbar, or beside the reactions) has its picker open.
  const [picker, setPicker] = useState<"bar" | "row" | null>(null);
  const pickerOpen = picker !== null;
  // Menu choices that move focus (reply, edit, the picker) run once the menu has let go of it.
  const afterClose = useRef<(() => void) | null>(null);
  const later = (run: () => void) => () => {
    afterClose.current = run;
  };
  const onCloseAutoFocus = (event: Event) => {
    const run = afterClose.current;
    if (!run) return;
    afterClose.current = null;
    event.preventDefault();
    run();
  };
  const [contextOpen, setContextOpen] = useState(false);
  // No hover on a touch screen: a tap on the message shows its toolbar, a tap elsewhere hides it.
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    if (!tapped) return;
    const elsewhere = (event: PointerEvent) => {
      if (!document.getElementById(`m-${m.id}`)?.contains(event.target as Node)) setTapped(false);
    };
    document.addEventListener("pointerdown", elsewhere);
    return () => document.removeEventListener("pointerdown", elsewhere);
  }, [tapped, m.id]);
  const mentionsMe =
    !m.deleted &&
    (m.body.includes(`<@${me}>`) ||
      (!mine && /<!(here|channel|everyone)>/.test(m.body)) ||
      (m.replyTo?.authorId === me && !m.replyTo.agentId && m.replyTo.ping !== false && !mine));

  if (m.kind === "system") return <SystemRow message={m} me={me} fresh={fresh} />;

  const name = agent?.name ?? person?.name ?? "Someone";
  const time = timeLabel(m.createdAt);
  const full = fullTimeLabel(m.createdAt);

  const quick = canPost && !m.deleted && !pending;
  const reacted = (emoji: string) =>
    m.reactions.some((r) => r.emoji === emoji && r.users.includes(me));
  const copy = () => {
    void navigator.clipboard?.writeText(copyText(m.body, chat));
    toast("Text copied");
  };

  return (
    <ContextMenu onOpenChange={setContextOpen}>
      <ContextMenuTrigger
        asChild
        disabled={m.deleted || editing || pending}
        onContextMenuCapture={(event) => {
          // Selected words or a link keep the browser's menu (copy, open in a new tab).
          const target = event.target as Element | null;
          const picked = window.getSelection()?.toString();
          if (picked || target?.closest("a[href], img")) event.stopPropagation();
        }}
      >
        <div
          id={`m-${m.id}`}
          data-message={m.id}
          className={cn(
            "easel-chat-message group/msg",
            grouped ? "is-grouped" : "is-head",
            fresh && "is-fresh",
            highlight && "is-highlight",
            mentionsMe && "is-mention",
            (menuOpen || pickerOpen || contextOpen || tapped) && "is-active",
            editing && "is-editing",
            pending && "is-pending",
            failed && "is-failed",
          )}
          onPointerUp={(event) => {
            if (event.pointerType !== "touch" || editing) return;
            const target = event.target as Element;
            // Only a tap on the message itself: its buttons, links, pickers and selected words keep theirs.
            if (!event.currentTarget.contains(target)) return;
            if (target.closest(TAP_SKIP)) return;
            if (window.getSelection()?.toString()) return;
            setTapped((on) => !on);
          }}
          onDoubleClick={(event) => {
            // Double-click a message to answer it. Buttons, links, reactions and the editor
            // keep their own double-click.
            if (!quick || editing) return;
            const target = event.target as Element | null;
            if (
              target?.closest(
                "button, a[href], input, textarea, [contenteditable='true'], [role='button']",
              )
            )
              return;
            // A double-click also selects a word; that would read as "copy this", not "reply".
            window.getSelection()?.removeAllRanges();
            actions.reply(m);
          }}
        >
          {m.replyTo ? <ReplyRef reply={m.replyTo} me={me} onJump={actions.jump} /> : null}
          <div className="flex gap-3">
            <div className="easel-chat-gutter">
              {grouped ? (
                <Tooltip label={full} side="left">
                  <span className="easel-chat-stamp">{time}</span>
                </Tooltip>
              ) : person && !agent ? (
                <ProfileTrigger person={person}>
                  <button
                    type="button"
                    className="easel-chat-avatar-btn"
                    aria-label={`${person.name}’s profile`}
                  >
                    <AuthorAvatar person={person} />
                  </button>
                </ProfileTrigger>
              ) : (
                <AuthorAvatar person={person} agent={agent} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {grouped ? null : (
                <div className="flex items-baseline gap-1.5 leading-[20px]">
                  {person && !agent ? (
                    <ProfileTrigger person={person}>
                      <button
                        type="button"
                        className="easel-chat-name-btn truncate text-[14px] font-semibold text-[var(--text-primary)]"
                      >
                        {name}
                      </button>
                    </ProfileTrigger>
                  ) : (
                    <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                      {name}
                    </span>
                  )}
                  {agent ? (
                    <AgentBadge label={agent.id === BOT_AGENT_ID ? "Bot" : "Agent"} />
                  ) : null}
                  {agent && person && agent.id !== BOT_AGENT_ID ? (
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
                <div className="text-[14px] italic text-[var(--text-tertiary)]">
                  Message deleted
                </div>
              ) : editing ? (
                <EditBox
                  initial={m.body}
                  onCancel={() => actions.edit(null)}
                  onSave={(body) => actions.save(m, body)}
                />
              ) : (
                <div className="relative">
                  {parseActivityBody(m.body) ? (
                    <ActivityCard body={m.body} roomId={m.roomId} me={me} />
                  ) : (
                    <MessageBody body={m.body} me={me} />
                  )}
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
                <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[var(--danger-text)]">
                  <span>Couldn’t send.</span>
                  <button type="button" onClick={onRetry} className="font-medium hover:underline">
                    Try again
                  </button>
                  <span aria-hidden>·</span>
                  <button
                    type="button"
                    onClick={() => actions.discard(m)}
                    className="text-[var(--text-secondary)] hover:underline"
                  >
                    Delete
                  </button>
                </div>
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
                        label={`${who}${r.users.length > 6 ? ` and ${r.users.length - 6} more` : ""} reacted with ${emojiLabel(r.emoji)}`}
                      >
                        <button
                          type="button"
                          disabled={!canPost}
                          onClick={() => actions.react(m, r.emoji, !on)}
                          className={cn("easel-chat-reaction", on && "is-on")}
                          aria-pressed={on}
                        >
                          <span className="easel-chat-reaction-emoji">
                            <EmojiGlyph emoji={r.emoji} />
                          </span>
                          <span key={r.count} className="easel-chat-reaction-count">
                            {r.count}
                          </span>
                        </button>
                      </Tooltip>
                    );
                  })}
                  {canPost ? (
                    <ReactionPicker
                      open={picker === "row"}
                      onOpenChange={(open) => setPicker(open ? "row" : null)}
                      onPick={(picked) => actions.react(m, reactionOf(picked), true)}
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
                  open={picker === "bar"}
                  onOpenChange={(open) => setPicker(open ? "bar" : null)}
                  onPick={(picked) => actions.react(m, reactionOf(picked), true)}
                  tooltip="Add reaction"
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
              {editable && canPost ? (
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
                <MenuContent align="end" className="w-[210px]" onCloseAutoFocus={onCloseAutoFocus}>
                  {canPost ? (
                    <MenuItem icon={<Reply size={15} />} onSelect={later(() => actions.reply(m))}>
                      Reply
                    </MenuItem>
                  ) : null}
                  {editable && canPost ? (
                    <MenuItem icon={<Pencil size={15} />} onSelect={later(() => actions.edit(m))}>
                      Edit message
                    </MenuItem>
                  ) : null}
                  {canPost && actions.quote ? (
                    <MenuItem icon={<Quote size={15} />} onSelect={later(() => actions.quote?.(m))}>
                      Quote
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
                  <MenuItem icon={<Copy size={15} />} onSelect={copy}>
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
      </ContextMenuTrigger>
      <ContextMenuContent className="w-[230px]" onCloseAutoFocus={onCloseAutoFocus}>
        {quick ? (
          <div className="flex items-center justify-between gap-0.5 px-1.5 pb-1 pt-1">
            {QUICK_REACTIONS.slice(0, 6).map((emoji) => (
              <ContextMenuItem
                key={emoji}
                className="easel-chat-context-emoji"
                onSelect={() => actions.react(m, emoji, !reacted(emoji))}
              >
                {emoji}
              </ContextMenuItem>
            ))}
          </div>
        ) : null}
        {quick ? (
          <ContextMenuItem icon={<SmilePlus size={15} />} onSelect={later(() => setPicker("bar"))}>
            Add reaction
          </ContextMenuItem>
        ) : null}
        {canPost ? (
          <ContextMenuItem icon={<Reply size={15} />} onSelect={later(() => actions.reply(m))}>
            Reply
          </ContextMenuItem>
        ) : null}
        {canPost && actions.quote ? (
          <ContextMenuItem icon={<Quote size={15} />} onSelect={later(() => actions.quote?.(m))}>
            Quote
          </ContextMenuItem>
        ) : null}
        {editable && canPost ? (
          <ContextMenuItem icon={<Pencil size={15} />} onSelect={later(() => actions.edit(m))}>
            Edit message
          </ContextMenuItem>
        ) : null}
        {canModerate ? (
          <ContextMenuItem
            icon={m.pinnedAt ? <PinOff size={15} /> : <Pin size={15} />}
            onSelect={() => actions.pin(m, !m.pinnedAt)}
          >
            {m.pinnedAt ? "Unpin" : "Pin message"}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem icon={<MailOpen size={15} />} onSelect={() => actions.markUnread(m)}>
          Mark unread
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={<Copy size={15} />} onSelect={copy}>
          Copy text
        </ContextMenuItem>
        <ContextMenuItem icon={<LinkIcon size={15} />} onSelect={() => actions.copyLink(m)}>
          Copy link
        </ContextMenuItem>
        {mine || canModerate ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              destructive
              icon={<Trash2 size={15} />}
              onSelect={() => actions.remove(m)}
            >
              Delete message
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
});

/** A message as words someone would paste elsewhere: names, not tokens. */
function copyText(body: string, chat: ReturnType<typeof useChat>): string {
  return toDisplay(body, {
    person: (id) => chat.people[id]?.name,
    agent: (id) => chat.agents[id]?.name,
    room: (id) => chat.room(id)?.name ?? undefined,
    page: (id) => knownPageTitle(id),
  }).text;
}

const reactionOf = (picked: PickedEmoji) =>
  picked.kind === "native" ? picked.emoji : picked.token;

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
          !agent && reply.authorId === me && reply.ping !== false
            ? "text-[var(--accent-text)]"
            : "text-[var(--text-secondary)]",
        )}
        title={reply.ping === false ? "Replied without a ping" : undefined}
      >
        {reply.ping === false ? name : `@${name}`}
      </span>
      <span className={cn("min-w-0 truncate", reply.deleted && "italic")}>{text || "…"}</span>
    </button>
  );
}

function KnightIcon({ size, className }: { size?: number; className?: string }) {
  return <Knight size={size ?? 16} className={className} aria-hidden />;
}

function SystemRow({
  message: m,
  me,
  fresh,
}: { message: ChatMessage; me: string; fresh: boolean }) {
  const chat = useChat();
  const person = chat.people[m.authorId];
  const leadsWithAgent = m.body.startsWith("<@agent:") || m.body.startsWith("♟");
  const Icon = m.body.startsWith("♟")
    ? KnightIcon
    : /^(added|joined|brought in)/.test(m.body)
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
        <MessageBody body={m.body.replace(/^♟\s*/, "")} me={me} className="inline [&_p]:inline" />
        <span className="ml-1.5 text-[11px] text-[var(--text-tertiary)]">
          {timeLabel(m.createdAt)}
        </span>
      </div>
    </div>
  );
}

/** What the picker hands back: a Unicode emoji, or a token with the words that stand for it. */
export type PickedEmoji =
  | { kind: "native"; emoji: string }
  | { kind: "custom" | "icon"; label: string; token: string };

/**
 * The emoji picker (with the workspace's own emoji). `withIcons` adds Easel's icon set, for
 * messages; reactions are emoji only. "Add emoji" uploads a new one of the workspace's own
 * without leaving chat, and picks it once it's there.
 */
export function ReactionPicker({
  open,
  onOpenChange,
  onPick,
  withIcons,
  tooltip,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (picked: PickedEmoji) => void;
  withIcons?: boolean;
  tooltip?: string;
  children: React.ReactNode;
}) {
  const [adding, setAdding] = useState(false);
  // Every message has a picker: the dialog is only built once someone asks for it.
  const [addUsed, setAddUsed] = useState(false);
  const trigger = <PopoverTrigger asChild>{children}</PopoverTrigger>;
  return (
    <>
      <Popover open={open} onOpenChange={onOpenChange}>
        {tooltip ? <Tooltip label={tooltip}>{trigger}</Tooltip> : trigger}
        {/* As wide as the picker inside it, or its last column is cut off. */}
        <PopoverContent align="end" side="top" className="w-[400px] p-0">
          <IconPicker
            allowedTabs={withIcons ? ["Emoji", "Icons"] : ["Emoji"]}
            onChange={(icon) => {
              if (icon?.type === "emoji") {
                onPick({ kind: "native", emoji: icon.emoji });
                onOpenChange(false);
              } else if (icon?.type === "lucide" && withIcons) {
                const color = icon.color && icon.color !== "default" ? `:${icon.color}` : "";
                onPick({
                  kind: "icon",
                  label: `:${icon.name}:`,
                  token: `<icon:${icon.name}${color}>`,
                });
                onOpenChange(false);
              } else if (icon?.type === "file") {
                // A workspace emoji: the picker gives its file; the name comes from the list.
                const fileId = icon.fileId;
                onOpenChange(false);
                void loadCustomEmoji().then((list) => {
                  const name = list.find((e) => e.fileId === fileId)?.name ?? "emoji";
                  onPick({ kind: "custom", label: `:${name}:`, token: `<:${name}:${fileId}>` });
                });
              }
            }}
          />
          <div className="easel-chat-picker-foot">
            <button
              type="button"
              className="easel-chat-picker-add"
              onClick={() => {
                onOpenChange(false);
                setAddUsed(true);
                setAdding(true);
              }}
            >
              <Plus size={14} />
              Add emoji
            </button>
          </div>
        </PopoverContent>
      </Popover>
      {addUsed ? (
        <AddEmojiDialog
          open={adding}
          onOpenChange={setAdding}
          onAdded={(e) =>
            onPick({ kind: "custom", label: `:${e.name}:`, token: `<:${e.name}:${e.fileId}>` })
          }
        />
      ) : null}
    </>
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
      page: (id) => knownPageTitle(id),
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
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    // Editing the last message makes it taller: keep the box and its hints in view.
    el.closest(".easel-chat-editbox")?.scrollIntoView({ block: "nearest" });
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
          } else if (e.key === "Enter" && !e.shiftKey && !isComposingKey(e)) {
            e.preventDefault();
            onSave(value);
          }
        }}
        className="easel-chat-editinput w-full resize-none bg-transparent text-[14px] leading-[21px] outline-none"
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
          onClick={() => onSave(value)}
        >
          save
        </button>
      </div>
    </div>
  );
}
