"use client";

import type { ChessLeaderboard } from "@/lib/chess/types";
import { apiGet } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";
import { Knight } from "@/ui/icons";
import { useEffect, useState } from "react";
import { useChat } from "../store";

const EVENT = "easel:chess-rankings";

export function openChessRankings(): void {
  window.dispatchEvent(new Event(EVENT));
}

/** The workspace's chess rankings, opened from any chess card or the Activities menu. */
export function ChessRankingsHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return <ChessRankingsDialog open={open} onOpenChange={setOpen} />;
}

export function ChessRankingsDialog({
  open,
  onOpenChange,
}: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user } = useWorkspace();
  const chat = useChat();
  const [board, setBoard] = useState<ChessLeaderboard | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    setFailed(false);
    let live = true;
    apiGet<ChessLeaderboard>("/api/chat/activities/chess/leaderboard")
      .then((b) => {
        if (!live) return;
        chat.learn({ people: b.people });
        setBoard(b);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open, chat.learn, attempt]);

  const inTop = board?.me && board.standings.some((s) => s.userId === board.me!.userId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={520}>
        <DialogHeader
          title="Chess rankings"
          description="Elo for rated games in this workspace. Everyone starts at 1200."
        />
        <DialogBody className="max-h-[60vh] overflow-y-auto easel-scroll">
          {failed && !board ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <p className="text-[13px] text-[var(--text-tertiary)]">Couldn’t load the rankings.</p>
              <Button variant="subtle" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </Button>
            </div>
          ) : !board ? (
            <div className="flex flex-col gap-2 py-1" aria-busy>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-10 animate-pulse rounded-[8px] bg-[var(--bg-hover)]" />
              ))}
            </div>
          ) : board.standings.length === 0 ? (
            <div className="flex flex-col items-center gap-1 py-8 text-center">
              <span className="easel-chess-mark is-large" aria-hidden>
                <Knight size={20} />
              </span>
              <p className="text-[14px] font-medium">No rated games yet</p>
              <p className="max-w-[300px] text-[13px] text-[var(--text-tertiary)]">
                Challenge someone from the Activities button in any conversation. Rated games put
                you on this list.
              </p>
            </div>
          ) : (
            <table className="easel-chess-table">
              <thead>
                <tr>
                  <th className="w-8 text-right">#</th>
                  <th className="text-left">Player</th>
                  <th className="text-right">Rating</th>
                  <th className="text-right">W–D–L</th>
                </tr>
              </thead>
              <tbody>
                {board.standings.map((s) => {
                  const p = chat.people[s.userId] ?? board.people[s.userId];
                  return (
                    <tr key={s.userId} className={s.userId === user.id ? "is-me" : undefined}>
                      <td className="text-right tabular-nums text-[var(--text-tertiary)]">
                        {s.rank <= 3 ? ["🥇", "🥈", "🥉"][s.rank - 1] : s.rank}
                      </td>
                      <td>
                        <span className="flex items-center gap-2">
                          <Avatar
                            name={p?.name ?? "?"}
                            src={p?.avatarUrl}
                            userId={s.userId}
                            size={22}
                          />
                          <span className="truncate font-medium">
                            {s.userId === user.id
                              ? `${p?.name ?? "You"} (you)`
                              : (p?.name ?? "Someone")}
                          </span>
                        </span>
                      </td>
                      <td className="text-right tabular-nums">
                        <span className="font-semibold">{s.rating}</span>
                        {s.provisional ? (
                          <span
                            className="ml-0.5 text-[var(--text-tertiary)]"
                            title="Fewer than 10 games: still settling"
                          >
                            ?
                          </span>
                        ) : null}
                      </td>
                      <td className="text-right tabular-nums text-[var(--text-secondary)]">
                        {s.wins}–{s.draws}–{s.losses}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {board?.me && !inTop ? (
            <p className="mt-3 border-t border-[var(--border)] pt-3 text-[13px] text-[var(--text-secondary)]">
              You’re ranked <strong>#{board.me.rank}</strong> with {board.me.rating}.
            </p>
          ) : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
