"use client";

import { BOT_AGENT, type ChatWhisper } from "@/lib/chat/automations";
import { timeLabel } from "@/lib/chat/format";
import { cn } from "@/lib/cn";
import { EyeOff, X } from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import { memo } from "react";
import { AgentBadge, AuthorAvatar } from "./bits";
import { MessageBody } from "./body";

/**
 * A private answer from an automation: it sits in the timeline where it was given, but only the
 * person it is for ever sees it. Dismiss removes it for good; it isn't a message, so it can't be
 * replied to, reacted to or pinned.
 */
export const WhisperRow = memo(function WhisperRow({
  whisper,
  me,
  fresh,
  onDismiss,
}: {
  whisper: ChatWhisper;
  me: string;
  fresh?: boolean;
  onDismiss: (id: string) => void;
}) {
  return (
    <div
      id={`w-${whisper.id}`}
      data-whisper={whisper.id}
      className={cn("easel-chat-whisper", fresh && "is-fresh")}
    >
      <div className="easel-chat-gutter">
        <AuthorAvatar agent={{ ...BOT_AGENT }} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5 leading-[20px]">
          <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
            {BOT_AGENT.name}
          </span>
          <AgentBadge label="Bot" />
          <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
            {timeLabel(whisper.createdAt)}
          </span>
        </div>
        <MessageBody body={whisper.body} me={me} />
        <div className="easel-chat-whisper-note">
          <EyeOff size={12} aria-hidden />
          <span>Only you can see this</span>
          <span aria-hidden>·</span>
          <button type="button" onClick={() => onDismiss(whisper.id)}>
            Dismiss
          </button>
        </div>
      </div>
      <Tooltip label="Dismiss">
        <button
          type="button"
          aria-label="Dismiss"
          className="easel-chat-whisper-x"
          onClick={() => onDismiss(whisper.id)}
        >
          <X size={14} />
        </button>
      </Tooltip>
    </div>
  );
});
