"use client";

import type { ChatPerson } from "@/lib/chat/types";
import { CLOCK_LABELS, formatClock, isLow, presetOfClock, remainingMs } from "@/lib/chess/clock";
import { lastMoveOf, toPgn } from "@/lib/chess/rules";
import type { ChessAction, ChessGame, ChessGamePayload, ChessReason } from "@/lib/chess/types";
import { cn } from "@/lib/cn";
import { ApiError, apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Flag, Knight, Medal, RotateCw } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Chess } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "../store";
import { ChessBoard } from "./chess-board";
import { openChessRankings } from "./chess-rankings";
import { clockSkew, pushGame, useChessGame } from "./chess-store";
import { noteGame } from "./chess-turns";
import { useActivityHost } from "./host";

const REASONS: Record<ChessReason, string> = {
  checkmate: "checkmate",
  resignation: "resignation",
  stalemate: "stalemate",
  insufficient: "insufficient material",
  repetition: "threefold repetition",
  "fifty-move": "the fifty-move rule",
  agreement: "agreement",
  timeout: "time",
  aborted: "called off",
  abandoned: "abandoned",
};

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");

/** A chess game in the conversation: a challenge to answer, a board to play or watch, a result. */
export default function ChessCard({
  roomId,
  gameId,
  me,
}: { roomId: string; gameId: string; me: string }) {
  const chat = useChat();
  const host = useActivityHost();
  const { toast } = useToast();
  const root = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setOnScreen(!!entry?.isIntersecting), {
      rootMargin: "200px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const { game, missing, refresh } = useChessGame(roomId, gameId, {
    watch: onScreen,
    learn: (people) => chat.learn({ people }),
  });
  useEffect(() => {
    if (game) noteGame(game, me);
  }, [game, me]);
  const now = useClockNow(game, onScreen);
  const flaggedNow =
    !!game && game.status === "active" && game.deadlineAt !== null && now >= game.deadlineAt;
  // The side to move ran out of time: ask the server to settle it (it may take a moment).
  useEffect(() => {
    if (!flaggedNow) return;
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [flaggedNow, refresh]);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  // The move just made, shown at once while the server confirms it.
  const [pending, setPending] = useState<{
    basePly: number;
    fen: string;
    from: string;
    to: string;
  } | null>(null);
  useEffect(() => {
    if (pending && game && game.ply !== pending.basePly) setPending(null);
  }, [game, pending]);

  const person = (id: string | null): ChatPerson | undefined => (id ? chat.people[id] : undefined);

  const act = async (action: ChessAction) => {
    if (!game) return;
    setBusy(true);
    try {
      const res = await apiPost<ChessGamePayload>(
        `/api/chat/rooms/${roomId}/activities/chess/${game.id}`,
        action,
      );
      chat.learn({ people: res.people });
      pushGame(res.game, "action");
    } catch (e) {
      setPending(null);
      if (e instanceof ApiError) {
        const fresh = (e.details as ChessGamePayload | undefined)?.game;
        if (fresh) {
          pushGame(fresh, "action");
          chat.learn({ people: (e.details as ChessGamePayload).people });
        }
        toast(e.message, { tone: "error" });
      } else toast("Couldn’t reach the game. Try again", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const rematch = async () => {
    if (!game || !host) return;
    const other = game.whiteId === me ? game.blackId : game.whiteId;
    setBusy(true);
    try {
      const res = await apiPost<ChessGamePayload & { message: never; agents: never }>(
        `/api/chat/rooms/${roomId}/activities/chess`,
        {
          opponentId: other,
          // Swap sides, the usual courtesy.
          color: game.whiteId === me ? "black" : "white",
          rated: game.rated,
          clock: presetOfClock(game.clock),
        },
      );
      chat.learn({ people: res.people });
      pushGame(res.game, "action");
      host.onStarted(res as never);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t start a rematch", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (missing)
    return (
      <div ref={root} className="easel-chess-card is-quiet">
        <ChessMark />
        <span className="text-[13px] text-[var(--text-tertiary)]">This game isn’t available</span>
      </div>
    );
  if (!game)
    return (
      <div ref={root} className="easel-chess-card is-loading" aria-busy>
        <div className="easel-chess-skeleton" />
      </div>
    );

  const name = (id: string | null) => (id === me ? "You" : (person(id)?.name ?? "Someone"));
  const isPlayer = game.whiteId === me || game.blackId === me;
  const myColor = game.whiteId === me ? "white" : game.blackId === me ? "black" : null;
  const canPlay = host?.canPlay ?? true;

  // ----- Challenge ----------------------------------------------------------------------------
  if (game.status === "pending") {
    const mine = game.challengerId === me;
    const forMe = game.opponentId === me;
    const canAccept = !mine && (game.opponentId === null || forMe) && canPlay;
    const colorWords =
      game.challengerColor === "random"
        ? "random colours"
        : `${name(game.challengerId)} plays ${game.challengerColor}`;
    return (
      <div ref={root} className="easel-chess-card is-challenge">
        <div className="flex items-start gap-3">
          <ChessMark large />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">
              {mine
                ? game.opponentId
                  ? `You challenged ${name(game.opponentId)} to chess`
                  : "You opened a chess challenge"
                : `${name(game.challengerId)} ${game.opponentId ? (forMe ? "challenged you to" : `challenged ${name(game.opponentId)} to`) : "opened a challenge to play"} chess`}
            </div>
            <div className="mt-0.5 text-[12.5px] text-[var(--text-tertiary)]">
              {game.rated ? "Rated" : "Casual"} ·{" "}
              {game.clock ? `${CLOCK_LABELS[presetOfClock(game.clock)]} · ` : ""}
              {colorWords}
              {game.opponentId ? "" : " · anyone here can take it"}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {canAccept ? (
                <Button
                  variant="primary"
                  size="md"
                  loading={busy}
                  onClick={() => act({ action: "accept" })}
                >
                  Accept
                </Button>
              ) : null}
              {forMe ? (
                <Button
                  variant="subtle"
                  size="md"
                  disabled={busy}
                  onClick={() => act({ action: "decline" })}
                >
                  Decline
                </Button>
              ) : null}
              {mine ? (
                <Button
                  variant="subtle"
                  size="md"
                  disabled={busy}
                  onClick={() => act({ action: "cancel" })}
                >
                  Cancel challenge
                </Button>
              ) : null}
              {!mine && !canAccept && !forMe ? (
                <span className="text-[12.5px] text-[var(--text-tertiary)]">
                  Waiting for {name(game.opponentId)}
                </span>
              ) : null}
              {mine ? (
                <span className="text-[12.5px] text-[var(--text-tertiary)]">
                  Waiting for a reply…
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (game.status === "declined" || game.status === "cancelled" || game.status === "expired") {
    const words =
      game.status === "declined"
        ? `${name(game.opponentId)} declined the chess challenge`
        : game.status === "cancelled"
          ? `${name(game.challengerId)} cancelled the chess challenge`
          : "The chess challenge ran out of time";
    return (
      <div ref={root} className="easel-chess-card is-quiet">
        <ChessMark />
        <span className="text-[13px] text-[var(--text-tertiary)]">{words}</span>
      </div>
    );
  }

  // ----- Board --------------------------------------------------------------------------------
  const orientation: "white" | "black" =
    (myColor ?? "white") === "white" ? (flipped ? "black" : "white") : flipped ? "white" : "black";
  const finished = game.status === "finished";
  const shownFen = pending && game.ply === pending.basePly ? pending.fen : game.fen;
  const lastMove =
    pending && game.ply === pending.basePly
      ? { from: pending.from, to: pending.to }
      : lastMoveOf(game.moves);
  const turn: "white" | "black" = game.ply % 2 === 0 ? "white" : "black";
  const myTurn = !finished && myColor === turn && !pending;
  const top = orientation === "white" ? "black" : "white";
  const bottom = orientation;

  const side = (color: "white" | "black") => {
    const id = color === "white" ? game.whiteId : game.blackId;
    const p = person(id);
    const start = color === "white" ? game.whiteRating : game.blackRating;
    const delta = color === "white" ? game.whiteDelta : game.blackDelta;
    const winner =
      game.result === (color === "white" ? "1-0" : "0-1")
        ? "won"
        : game.result === "1/2-1/2"
          ? "drew"
          : game.result
            ? "lost"
            : null;
    return (
      <div className="easel-chess-player">
        <Avatar name={p?.name ?? "?"} src={p?.avatarUrl} userId={id ?? undefined} size={24} />
        <span className="min-w-0 truncate text-[13px] font-medium text-[var(--text-primary)]">
          {id === me ? "You" : (p?.name ?? "Someone")}
        </span>
        <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {game.rated && start !== null ? start : null}
        </span>
        {finished && delta !== null && game.rated ? (
          <span
            className={cn(
              "text-[12px] font-medium tabular-nums",
              delta > 0
                ? "text-[var(--success-text,#2f9e60)]"
                : delta < 0
                  ? "text-[var(--danger-text)]"
                  : "text-[var(--text-tertiary)]",
            )}
          >
            {signed(delta)}
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-1.5">
          {!finished && game.clock && game.deadlineAt !== null
            ? (() => {
                const ms = remainingMs(
                  game.clock,
                  {
                    whiteMs: game.whiteMs,
                    blackMs: game.blackMs,
                    turnStartedAt: null,
                    deadlineAt: game.deadlineAt,
                  },
                  color,
                  turn,
                  now,
                );
                return ms === null ? null : (
                  <span
                    className={cn(
                      "easel-chess-clock",
                      turn === color && "is-running",
                      turn === color && isLow(game.clock, ms) && "is-low",
                    )}
                    title={turn === color ? "Time left on this move" : "Time left"}
                  >
                    {formatClock(ms)}
                  </span>
                );
              })()
            : null}
          {finished && winner ? (
            <span className={cn("easel-chess-pill", winner === "won" && "is-win")}>{winner}</span>
          ) : null}
          {!finished && turn === color ? (
            <span className="easel-chess-turn" title="To move" aria-label="To move" />
          ) : null}
          <span
            className={cn("easel-chess-swatch", color === "white" ? "is-white" : "is-black")}
            aria-hidden
          />
        </span>
      </div>
    );
  };

  const check = !finished && shownFen && inCheck(shownFen);
  let status: string;
  if (finished) {
    status = game.result
      ? game.result === "1/2-1/2"
        ? `Draw ${game.reason === "timeout" ? "on" : "by"} ${REASONS[game.reason ?? "agreement"]}`
        : `${name(game.result === "1-0" ? game.whiteId : game.blackId)} won ${game.reason === "timeout" ? "on" : "by"} ${REASONS[game.reason ?? "checkmate"]}`
      : `Game ${game.reason === "abandoned" ? "abandoned" : "called off"}`;
  } else if (isPlayer) {
    status = pending
      ? "Sending…"
      : myTurn
        ? check
          ? "Your move. You’re in check"
          : "Your move"
        : `Waiting for ${name(turn === "white" ? game.whiteId : game.blackId)}`;
  } else {
    status = `Watching · ${turn === "white" ? "White" : "Black"} to move${check ? ", in check" : ""}`;
  }
  const offer = game.drawOfferBy;

  return (
    <div ref={root} className="easel-chess-card">
      <div className="mb-2 flex items-center gap-2">
        <ChessMark />
        <span className="text-[13px] font-semibold text-[var(--text-primary)]">Chess</span>
        <span className="easel-chess-pill">{game.rated ? "Rated" : "Casual"}</span>
        {game.clock ? (
          <span className="easel-chess-pill">{shortClock(presetOfClock(game.clock))}</span>
        ) : null}
        {!isPlayer && !finished ? <span className="easel-chess-pill is-live">Live</span> : null}
        <span className="ml-auto flex items-center gap-0.5">
          <Button
            variant="subtle"
            size="iconSm"
            aria-label="Flip board"
            title="Flip board"
            onClick={() => setFlipped((f) => !f)}
          >
            <RotateCw size={14} />
          </Button>
          <Button
            variant="subtle"
            size="xs"
            aria-label="Rankings"
            onClick={() => openChessRankings()}
          >
            <Medal size={13} />
            <span className="easel-chess-rankings-label">Rankings</span>
          </Button>
        </span>
      </div>
      {side(top)}
      <ChessBoard
        className="my-1.5"
        fen={shownFen}
        orientation={orientation}
        movable={myTurn && canPlay ? (myColor as "white" | "black") : null}
        lastMove={lastMove}
        disabled={busy}
        onMove={(m) => {
          let next: Chess;
          try {
            next = new Chess(game.fen);
            next.move({ from: m.from, to: m.to, promotion: m.promotion });
          } catch {
            return;
          }
          setPending({ basePly: game.ply, fen: next.fen(), from: m.from, to: m.to });
          void act({
            action: "move",
            from: m.from,
            to: m.to,
            promotion: m.promotion,
            ply: game.ply,
          });
        }}
      />
      {side(bottom)}
      <div
        className={cn("easel-chess-status", myTurn && "is-mine", finished && "is-done")}
        role="status"
        aria-live="polite"
      >
        {status}
      </div>
      <MoveStrip moves={game.moves} />
      {!finished && isPlayer && canPlay ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {offer && offer !== me ? (
            <>
              <span className="text-[12.5px] text-[var(--text-secondary)]">
                {name(offer)} offers a draw
              </span>
              <Button
                variant="softPrimary"
                size="sm"
                disabled={busy}
                onClick={() => act({ action: "acceptDraw" })}
              >
                Accept
              </Button>
              <Button
                variant="subtle"
                size="sm"
                disabled={busy}
                onClick={() => act({ action: "declineDraw" })}
              >
                Decline
              </Button>
            </>
          ) : offer === me ? (
            <>
              <span className="text-[12.5px] text-[var(--text-tertiary)]">Draw offered</span>
              <Button
                variant="subtle"
                size="sm"
                disabled={busy}
                onClick={() => act({ action: "declineDraw" })}
              >
                Withdraw
              </Button>
            </>
          ) : game.ply >= 2 ? (
            <Button
              variant="subtle"
              size="sm"
              disabled={busy}
              onClick={() => act({ action: "offerDraw" })}
            >
              Offer draw
            </Button>
          ) : (
            <Button
              variant="subtle"
              size="sm"
              disabled={busy}
              onClick={() => act({ action: "abort" })}
            >
              Abort
            </Button>
          )}
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            className="ml-auto"
            onClick={() => {
              if (game.ply < 2 || window.confirm("Resign this game?"))
                void act({ action: "resign" });
            }}
          >
            <Flag size={13} />
            Resign
          </Button>
        </div>
      ) : null}
      {finished ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {isPlayer && canPlay && game.result ? (
            <Button variant="softPrimary" size="sm" disabled={busy} onClick={rematch}>
              Rematch
            </Button>
          ) : null}
          {game.moves.length ? (
            <CopyPgn
              game={game}
              white={person(game.whiteId)?.name ?? "White"}
              black={person(game.blackId)?.name ?? "Black"}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const shortClock = (id: ReturnType<typeof presetOfClock>) =>
  id === "none"
    ? ""
    : id.endsWith("d")
      ? `${id.slice(0, -1)} day${id === "1d" ? "" : "s"}/move`
      : id;

/**
 * The time on this machine as the server sees it, ticking while a clocked game is on screen:
 * every tenth of a second inside the last ten seconds, every second for a quick game, every
 * thirty for one played by the day.
 */
function useClockNow(game: ChessGame | null, visible: boolean): number {
  const skew = game ? clockSkew(game.id) : 0;
  const [tick, setTick] = useState(() => Date.now());
  const running = !!game && visible && game.status === "active" && game.deadlineAt !== null;
  useEffect(() => {
    if (!running || !game) return;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const t = Date.now();
      setTick(t);
      const left = (game.deadlineAt ?? 0) - (t + clockSkew(game.id));
      const gap = left < 10_000 ? 100 : game.clock?.kind === "daily" ? 30_000 : 1000;
      timer = setTimeout(step, Math.max(50, Math.min(gap, left > 0 ? left + 20 : gap)));
    };
    step();
    return () => clearTimeout(timer);
  }, [running, game]);
  return tick + skew;
}

function inCheck(fen: string): boolean {
  try {
    return new Chess(fen).inCheck();
  } catch {
    return false;
  }
}

function ChessMark({ large }: { large?: boolean }) {
  return (
    <span aria-hidden className={cn("easel-chess-mark", large && "is-large")}>
      <Knight size={large ? 20 : 14} />
    </span>
  );
}

/** The moves so far, numbered, kept scrolled to the latest. */
function MoveStrip({ moves }: { moves: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [moves.length]);
  const pairs = useMemo(() => {
    const out: { n: number; w: string; b?: string }[] = [];
    for (let i = 0; i < moves.length; i += 2)
      out.push({ n: i / 2 + 1, w: moves[i]!, b: moves[i + 1] });
    return out;
  }, [moves]);
  if (!moves.length) return null;
  return (
    <div ref={ref} className="easel-chess-moves easel-scroll" aria-label="Moves so far">
      {pairs.map((p) => (
        <span key={p.n} className="easel-chess-move">
          <span className="text-[var(--text-quaternary,var(--text-tertiary))]">{p.n}.</span> {p.w}
          {p.b ? ` ${p.b}` : ""}
        </span>
      ))}
    </div>
  );
}

function CopyPgn({ game, white, black }: { game: ChessGame; white: string; black: string }) {
  const { toast } = useToast();
  return (
    <Button
      variant="subtle"
      size="sm"
      onClick={() => {
        const pgn = toPgn({
          moves: game.moves,
          white,
          black,
          result: game.result,
          date: game.startedAt ?? game.createdAt,
        });
        navigator.clipboard
          ?.writeText(pgn)
          .then(() => toast("PGN copied"))
          .catch(() => toast("Couldn’t copy", { tone: "error" }));
      }}
    >
      Copy PGN
    </Button>
  );
}
