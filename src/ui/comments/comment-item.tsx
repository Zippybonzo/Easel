"use client";

import { cn } from "@/lib/cn";
import type { MenuInput } from "@/lib/menu-entries";
import type { CommentDTO } from "@/server/db/queries/comments";
import {
  Check,
  Copy,
  Link2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  SmilePlus,
  Trash2,
} from "@/ui/icons";
import { useState } from "react";
import { Avatar } from "../avatar";
import { iconButtonClass } from "../button";
import { IconPicker } from "../emoji-picker";
import { Menu, MenuContent, MenuTrigger } from "../menu";
import { EntriesContextMenu, MenuEntries } from "../menu-entries";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { Tooltip } from "../tooltip";
import { Composer, type Member } from "./composer";
import { Timestamp } from "./timestamp";

export function CommentBody({ body }: { body: any[] }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[14px] leading-[20px]">
      {body.map((node, i) =>
        node?.type === "mention" ? (
          <span
            key={`${i}-${node.props?.id}`}
            className="rounded-[4px] bg-[var(--accent-bg)] px-1 font-medium text-[var(--accent)]"
          >
            @{node.props?.label ?? node.props?.id}
          </span>
        ) : (
          <span key={`${i}-t`}>{node?.text ?? ""}</span>
        ),
      )}
    </p>
  );
}

const QUICK_REACTIONS = [
  { emoji: "👍", label: "Thumbs up" },
  { emoji: "❤️", label: "Heart" },
  { emoji: "😄", label: "Smile" },
  { emoji: "🎉", label: "Celebrate" },
  { emoji: "👀", label: "Eyes" },
];

const commentText = (body: any[]) =>
  body
    .map((node) =>
      node?.type === "mention" ? `@${node.props?.label ?? node.props?.id}` : (node?.text ?? ""),
    )
    .join("");

export function ReactionPills({
  comment,
  meId,
  onToggle,
}: {
  comment: CommentDTO;
  meId: string;
  onToggle: (emoji: string) => void;
}) {
  if (!comment.reactions.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {comment.reactions.map((r) => {
        const mine = r.users.includes(meId);
        return (
          <Tooltip
            key={r.emoji}
            side="top"
            label={r.names.join(", ")}
            description={`reacted with ${r.emoji}`}
          >
            <button
              type="button"
              aria-pressed={mine}
              onClick={() => onToggle(r.emoji)}
              className={cn(
                "easel-hover easel-press flex h-6 items-center gap-1 rounded-full px-2 text-[12px] leading-none",
                mine
                  ? "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]"
                  : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]",
              )}
            >
              <span className="text-[13px] text-[var(--emoji-ink)]">{r.emoji}</span>
              <span className="font-medium tabular-nums">{r.users.length}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

export function ReactButton({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip label="Add reaction" side="top">
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(iconButtonClass, "h-6 w-6 data-[state=open]:bg-[var(--bg-hover)]")}
            aria-label="Add reaction"
          >
            <SmilePlus size={14} />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-auto p-0">
        <IconPicker
          allowedTabs={["Emoji"]}
          onChange={(icon) => {
            if (icon?.type !== "emoji") return;
            setOpen(false);
            onPick(icon.emoji);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function CommentRow({
  comment,
  meId,
  canModerate,
  canReact,
  members,
  isRoot,
  onReact,
  onEdit,
  onDelete,
  onCopyLink,
  onToggleResolved,
}: {
  comment: CommentDTO;
  meId: string;
  canModerate: boolean;
  canReact: boolean;
  members: Member[];
  isRoot: boolean;
  onReact: (emoji: string) => void;
  onEdit: (body: any[]) => Promise<void>;
  onDelete: () => void;
  onCopyLink: () => void;
  /** Only the first comment of a thread resolves or reopens it. */
  onToggleResolved?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const mine = comment.authorId === meId;
  const name = comment.author?.name ?? "Unknown";
  const canDelete = mine || canModerate;

  const entries: MenuInput[] = [
    canReact && {
      type: "sub",
      label: "Add reaction",
      icon: <SmilePlus size={15} />,
      entries: QUICK_REACTIONS.map(
        ({ emoji, label }): MenuInput => ({
          type: "check",
          label,
          icon: <span className="text-[14px] leading-none text-[var(--emoji-ink)]">{emoji}</span>,
          checked: comment.reactions.some((r) => r.emoji === emoji && r.users.includes(meId)),
          onChange: () => onReact(emoji),
        }),
      ),
    },
    mine && {
      type: "item",
      label: "Edit",
      icon: <Pencil size={15} />,
      onSelect: () => setEditing(true),
    },
    {
      type: "item",
      label: "Copy text",
      icon: <Copy size={15} />,
      onSelect: () => void navigator.clipboard.writeText(commentText(comment.body)).catch(() => {}),
    },
    { type: "item", label: "Copy link", icon: <Link2 size={15} />, onSelect: onCopyLink },
    isRoot &&
      onToggleResolved && {
        type: "item",
        label: comment.resolved ? "Reopen thread" : "Resolve thread",
        icon: comment.resolved ? <RotateCcw size={15} /> : <Check size={15} />,
        onSelect: onToggleResolved,
      },
    canDelete && { type: "separator" },
    canDelete && {
      type: "item",
      label: isRoot ? "Delete thread" : "Delete",
      icon: <Trash2 size={15} />,
      danger: true,
      onSelect: onDelete,
    },
  ];

  return (
    <EntriesContextMenu entries={entries}>
      <div id={`comment-${comment.id}`} className="group/comment relative flex gap-2 py-1.5">
        <Avatar name={name} src={comment.author?.avatarUrl} userId={comment.authorId} size={24} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 leading-[24px] [@media(pointer:coarse)]:pr-14">
            <span className="truncate text-[14px] font-medium">{name}</span>
            <Timestamp
              iso={comment.createdAt}
              className="shrink-0 text-[12px] text-[var(--text-tertiary)]"
            />
            {comment.editedAt ? (
              <Tooltip label={`Edited ${new Date(comment.editedAt).toLocaleString()}`} side="top">
                <span className="shrink-0 cursor-default text-[12px] text-[var(--text-tertiary)]">
                  (edited)
                </span>
              </Tooltip>
            ) : null}
          </div>
          {editing ? (
            <Composer
              autoFocus
              members={members}
              initialBody={comment.body}
              submitLabel="Save"
              onCancel={() => setEditing(false)}
              onSubmit={async (body) => {
                await onEdit(body);
                setEditing(false);
              }}
            />
          ) : (
            <CommentBody body={comment.body} />
          )}
          {canReact || comment.reactions.length ? (
            <ReactionPills comment={comment} meId={meId} onToggle={canReact ? onReact : () => {}} />
          ) : null}
        </div>
        {!editing ? (
          // 10px corners: the 8px buttons sit inside 2px of padding.
          <div className="absolute -top-1 right-0 flex items-center gap-0.5 rounded-[10px] bg-[var(--bg-primary)] p-0.5 opacity-0 shadow-[var(--shadow-popover)] transition-opacity focus-within:opacity-100 group-hover/comment:opacity-100 has-[[data-state=open]]:opacity-100 [@media(pointer:coarse)]:opacity-100 [@media(pointer:coarse)]:shadow-none">
            {canReact ? <ReactButton onPick={onReact} /> : null}
            <Menu>
              <Tooltip label="More actions" side="top">
                <MenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      iconButtonClass,
                      "h-6 w-6 data-[state=open]:bg-[var(--bg-hover)]",
                    )}
                    aria-label="Comment actions"
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent align="end">
                <MenuEntries entries={entries} />
              </MenuContent>
            </Menu>
          </div>
        ) : null}
      </div>
    </EntriesContextMenu>
  );
}
