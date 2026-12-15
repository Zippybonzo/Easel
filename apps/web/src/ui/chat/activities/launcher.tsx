"use client";

import { ACTIVITY_LIST, type ActivityId } from "@/lib/activities/registry";
import type { ChatRoomSummary } from "@/lib/chat/types";
import { formatClock } from "@/lib/chess/clock";
import { cn } from "@/lib/cn";
import { ImagePlus, Knight, Medal, Plus } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { useState } from "react";
import { useChatRouter } from "../chat-router";
import { useChat } from "../store";
import { openChessRankings } from "./chess-rankings";
import { ChessStartDialog } from "./chess-start";
import { useChessTurns } from "./chess-turns";
import { useActivityHost } from "./host";

/**
 * The composer's "+" button, on the left like Discord's: add something to the message
 * (pictures) or start something together in the room (activities). Chess is the only activity
 * so far, but the menu, the message that carries one (`<activity:ID:SESSION>`) and the
 * registry behind it are built for more (src/lib/activities/registry.ts).
 */
export function ComposerPlus({
  room,
  disabled,
  onUpload,
  uploadDisabled,
}: {
  room: Pick<ChatRoomSummary, "id" | "kind" | "name" | "members">;
  disabled?: boolean;
  /** Opens the picture chooser. */
  onUpload: () => void;
  uploadDisabled?: boolean;
}) {
  const host = useActivityHost();
  const chat = useChat();
  const router = useChatRouter();
  const turns = useChessTurns();
  const waiting = turns.games.filter((g) => g.yourMove);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState<ActivityId | null>(null);
  const canPlay = !!host?.canPlay;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip label="Add pictures or start an activity">
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              className={cn("easel-chat-composer-btn easel-chat-plus relative", open && "is-open")}
              aria-label={
                turns.yourMoveCount
                  ? `Add, ${turns.yourMoveCount} chess ${turns.yourMoveCount === 1 ? "game" : "games"} waiting for your move`
                  : "Add pictures or start an activity"
              }
            >
              <Plus size={18} className="easel-chat-plus-icon" />
              {turns.yourMoveCount ? (
                <span className="easel-chess-badge" aria-hidden>
                  {turns.yourMoveCount}
                </span>
              ) : null}
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent align="start" side="top" className="w-[300px] p-1.5">
          {waiting.length ? (
            <div className="mb-1 border-b border-[var(--border)] pb-1">
              <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
                Your move
              </div>
              {waiting.map((g) => (
                <button
                  key={g.gameId}
                  type="button"
                  className="easel-chess-yourmove"
                  onClick={() => {
                    setOpen(false);
                    router.push(chat.href(g.roomId, g.messageId ?? undefined));
                  }}
                >
                  <span className="easel-chess-turn" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                    vs {turns.people[g.opponentId]?.name ?? "someone"}
                  </span>
                  {g.deadlineAt !== null ? (
                    <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
                      {formatClock(g.deadlineAt - Date.now())}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className="easel-chess-activity is-compact"
            disabled={uploadDisabled}
            onClick={() => {
              setOpen(false);
              onUpload();
            }}
          >
            <span className="easel-chess-mark is-large is-plain" aria-hidden>
              <ImagePlus size={18} />
            </span>
            <span className="min-w-0 flex-1 text-left text-[14px] font-medium text-[var(--text-primary)]">
              Upload pictures
            </span>
          </button>
          {canPlay ? (
            <>
              <div className="px-2 pb-1 pt-2 text-[12px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
                Activities
              </div>
              {ACTIVITY_LIST.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="easel-chess-activity"
                  onClick={() => {
                    setOpen(false);
                    setStarting(a.id);
                  }}
                >
                  <span className="easel-chess-mark is-large" aria-hidden>
                    <Knight size={20} />
                  </span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block text-[14px] font-medium text-[var(--text-primary)]">
                      {a.name}
                    </span>
                    <span className="block text-[12.5px] leading-snug text-[var(--text-tertiary)]">
                      {a.description}
                    </span>
                  </span>
                </button>
              ))}
              <div className="mt-1 border-t border-[var(--border)] pt-1">
                <button
                  type="button"
                  className="easel-chess-activity is-compact"
                  onClick={() => {
                    setOpen(false);
                    openChessRankings();
                  }}
                >
                  <Medal size={15} className="text-[var(--text-tertiary)]" aria-hidden />
                  <span className="text-[13px] text-[var(--text-secondary)]">Chess rankings</span>
                </button>
              </div>
            </>
          ) : null}
        </PopoverContent>
      </Popover>
      <ChessStartDialog
        open={starting === "chess"}
        onOpenChange={(o) => !o && setStarting(null)}
        room={room}
      />
    </>
  );
}
