"use client";

import type { ChatDirectory, ChatMessage, ChatPerson, ChatRoomSummary } from "@/lib/chat/types";
import { CLOCK_LABELS, CLOCK_PRESET_IDS, type ClockPreset, DEFAULT_CLOCK } from "@/lib/chess/clock";
import type { ChessGamePayload } from "@/lib/chess/types";
import { cn } from "@/lib/cn";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Select, Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useChat } from "../store";
import { pushGame } from "./chess-store";
import { useActivityHost } from "./host";

const ANYONE = "__anyone__";
type Color = "random" | "white" | "black";
const COLORS = ["random", "white", "black"] as const;
/** Who was in each channel last time, so the opponent list is there the moment it opens again. */
const memberCache = new Map<string, ChatPerson[]>();

/** Starts a chess game in the room: against the other person in a DM, or someone (or anyone) in a channel. */
export function ChessStartDialog({
  open,
  onOpenChange,
  room,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: Pick<ChatRoomSummary, "id" | "kind" | "name" | "members">;
}) {
  const chat = useChat();
  const host = useActivityHost();
  const { user } = useWorkspace();
  const { toast } = useToast();
  const [opponent, setOpponent] = useState(ANYONE);
  const [color, setColor] = useState<Color>("random");
  const [rated, setRated] = useState(true);
  const [clock, setClock] = useState<ClockPreset>(DEFAULT_CLOCK);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const dm = room.kind === "dm";
  const other = dm ? room.members[0] : undefined;

  useEffect(() => {
    if (!open) return;
    setOpponent(ANYONE);
    setColor("random");
    setRated(true);
    setClock(DEFAULT_CLOCK);
    if (dm) return;
    setPeople(memberCache.get(room.id) ?? []);
    let live = true;
    apiGet<{ members: ChatPerson[] }>(`/api/chat/rooms/${room.id}/members`)
      .then((res) => {
        const others = res.members.filter((m) => m.id !== user.id);
        memberCache.set(room.id, others);
        if (live) setPeople(others);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, dm, room.id, user.id]);

  const start = async () => {
    setBusy(true);
    try {
      const res = await apiPost<ChessGamePayload & { message: ChatMessage } & ChatDirectory>(
        `/api/chat/rooms/${room.id}/activities/chess`,
        {
          opponentId: dm ? (other?.id ?? null) : opponent === ANYONE ? null : opponent,
          color,
          rated,
          clock,
        },
      );
      chat.learn(res);
      pushGame(res.game, "action");
      host?.onStarted(res);
      onOpenChange(false);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t start the game", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={440}>
        <DialogHeader
          title="Play chess"
          description={
            dm
              ? `Challenge ${other?.name ?? "them"} to a game right here.`
              : "Challenge someone, or leave it open for anyone. Everyone in the channel can watch."
          }
        />
        <DialogBody className="flex flex-col gap-4">
          {dm ? null : (
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium">Opponent</span>
              <Select
                className="shadow-[inset_0_0_0_1px_var(--border)]"
                value={opponent}
                onValueChange={setOpponent}
                options={[
                  { value: ANYONE, label: "Anyone in this channel" },
                  ...people.map((p) => ({ value: p.id, label: p.name })),
                ]}
                aria-label="Opponent"
              />
            </label>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">You play</span>
            <div className="easel-chess-segment" role="radiogroup" aria-label="Your colour">
              {COLORS.map((c, i) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  tabIndex={color === c ? 0 : -1}
                  onKeyDown={(e) => {
                    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
                    if (!step) return;
                    e.preventDefault();
                    const next = (i + step + COLORS.length) % COLORS.length;
                    setColor(COLORS[next]!);
                    (e.currentTarget.parentElement?.children[next] as HTMLElement).focus();
                  }}
                  className={cn(color === c && "is-on")}
                  onClick={() => setColor(c)}
                >
                  {c === "random" ? "Random" : c === "white" ? "White" : "Black"}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Time</span>
            <Select
              className="shadow-[inset_0_0_0_1px_var(--border)]"
              value={clock}
              onValueChange={(v) => setClock(v as ClockPreset)}
              options={CLOCK_PRESET_IDS.map((id) => ({ value: id, label: CLOCK_LABELS[id] }))}
              aria-label="Time control"
            />
            <span className="text-[12.5px] text-[var(--text-tertiary)]">
              {clock === "none"
                ? "No clock. A game nobody moves in for two weeks is called off."
                : clock.endsWith("d")
                  ? "Everyone gets this long for each move, so you can play whenever you like. You’ll get a nudge on your turn."
                  : "Each side has this much time in total, and the clock only runs on their turn."}
            </span>
          </label>
          <label className="flex items-center justify-between gap-4">
            <span className="flex flex-col">
              <span className="text-[13px] font-medium">Rated</span>
              <span className="text-[12.5px] text-[var(--text-tertiary)]">
                {rated ? "The result moves both ratings." : "Just for fun. Ratings stay put."}
              </span>
            </span>
            <Switch checked={rated} onCheckedChange={setRated} aria-label="Rated" />
          </label>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={start}>
            {dm || opponent !== ANYONE ? "Send challenge" : "Open challenge"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
