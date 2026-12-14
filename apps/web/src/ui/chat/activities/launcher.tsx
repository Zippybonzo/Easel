"use client";

import { ACTIVITY_LIST, type ActivityId } from "@/lib/activities/registry";
import type { ChatRoomSummary } from "@/lib/chat/types";
import { formatClock } from "@/lib/chess/clock";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChat } from "../store";
import { openChessRankings } from "./chess-rankings";
import { ChessStartDialog } from "./chess-start";
import { useChessTurns } from "./chess-turns";
import { useActivityHost } from "./host";

/**
 * The composer's Activities button: what this room can do together besides talk. Chess is the
 * only activity so far, but the menu, the message that carries one (`<activity:ID:SESSION>`)
 * and the registry behind it are built for more (src/lib/activities/registry.ts).
 */
export function ActivitiesButton({
  room,
  disabled,
}: {
  room: Pick<ChatRoomSummary, "id" | "kind" | "name" | "members">;
  disabled?: boolean;
}) {
  const host = useActivityHost();
  const chat = useChat();
  const router = useRouter();
  const turns = useChessTurns();
  const waiting = turns.games.filter((g) => g.yourMove);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState<ActivityId | null>(null);
  if (!host?.canPlay) return null;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip label="Activities">
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              className="easel-chat-composer-btn relative"
              aria-label={
                turns.yourMoveCount
                  ? `Activities, ${turns.yourMoveCount} waiting for your move`
                  : "Activities"
              }
            >
              <span aria-hidden className="text-[17px] leading-none">
                ♞
              </span>
              {turns.yourMoveCount ? (
                <span className="easel-chess-badge" aria-hidden>
                  {turns.yourMoveCount}
                </span>
              ) : null}
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent align="end" side="top" className="w-[300px] p-1.5">
          <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
            Activities
          </div>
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
                ♞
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
              <span className="text-[13px] text-[var(--text-secondary)]">Chess rankings</span>
            </button>
          </div>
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
