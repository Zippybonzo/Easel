"use client";

import type { ChatPerson } from "@/lib/chat/types";
import {
  CLOCK_LABELS,
  type ClockState,
  formatClock,
  isLow,
  presetOfClock,
  remainingMs,
} from "@/lib/chess/clock";
import { GRADE_LABEL, type Grade, formatEval } from "@/lib/chess/review";
import { lastMoveOf, toPgn } from "@/lib/chess/rules";
import type { ChessAction, ChessGame, ChessGamePayload, ChessReason } from "@/lib/chess/types";
import { cn } from "@/lib/cn";
import { ApiError, apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Flag,
  Knight,
  LineChart,
  Maximize2,
  Medal,
  RotateCw,
  Sparkles,
  X,
} from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Chess } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useChat } from "../store";
import {
  EvalBar,
  type Frame,
  GRADE_MARK,
  GradeChip,
  ReviewProgress,
  ReviewSummary,
  moveNumber,
  showEval,
  uciSquares,
  uciToSan,
  useGameReview,
  useLiveEval,
} from "./chess-analysis";
import { ChessBoard, GLYPH } from "./chess-board";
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
  const {
    game: stored,
    missing,
    refresh,
  } = useChessGame(roomId, gameId, {
    watch: onScreen,
    learn: (people) => chat.learn({ people }),
  });
  useEffect(() => {
    if (stored) noteGame(stored, me);
  }, [stored, me]);
  // What you just did that needs no rules to predict, shown while the server confirms it.
  const [acting, setActing] = useState<ChessAction["action"] | null>(null);
  const game = useMemo(() => stored && expected(stored, acting, me), [stored, acting, me]);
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
  const [confirmResign, setConfirmResign] = useState(false);
  // The move just made, shown at once while the server confirms it.
  const [pending, setPending] = useState<{
    basePly: number;
    fen: string;
    from: string;
    to: string;
    /** When it was made, in the server's time, for the clocks. */
    at: number;
  } | null>(null);
  useEffect(() => {
    if (pending && game && game.ply !== pending.basePly) setPending(null);
  }, [game, pending]);

  // Looking back through the game: null is the live position, a number is "after that many plies".
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const timeline = useTimeline(game?.moves);
  const total = game?.moves.length ?? 0;
  useEffect(() => {
    if (viewPly !== null && viewPly >= total) setViewPly(null);
  }, [viewPly, total]);

  const person = (id: string | null): ChatPerson | undefined => (id ? chat.people[id] : undefined);

  // The engine (Stockfish, in this browser) is for looking back: a finished game, or one you are
  // only watching. It is never offered to a player mid-game.
  const analysable =
    !!game &&
    (game.status === "finished" ||
      (game.status === "active" && game.whiteId !== me && game.blackId !== me));
  const [engineOn, setEngineOn] = useState(false);
  const review = useGameReview(`${gameId}:${total}`, timeline);
  const reviewDone = review.state.status === "done" ? review.state : null;
  const engineFrame = viewPly !== null && viewPly < total ? timeline[viewPly] : null;
  const engineFen = engineFrame?.fen ?? game?.fen ?? "";
  const live = useLiveEval(engineFen, engineOn && analysable && !reviewDone && !!engineFen);

  const act = async (action: ChessAction) => {
    if (!game) return;
    // A move is already on the board: nothing else needs to grey out while it travels.
    if (action.action !== "move") {
      setBusy(true);
      setActing(action.action);
    }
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
      if (action.action !== "move") {
        setBusy(false);
        setActing(null);
      }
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
  const reviewing = viewPly !== null && viewPly < total && !!timeline[viewPly];
  const frame = reviewing ? timeline[viewPly!]! : null;
  const shownFen = frame
    ? frame.fen
    : pending && game.ply === pending.basePly
      ? pending.fen
      : game.fen;
  const sending = !!pending && game.ply === pending.basePly;
  const lastMove = frame
    ? frame.last
    : pending && game.ply === pending.basePly
      ? { from: pending.from, to: pending.to }
      : lastMoveOf(game.moves);
  const goTo = (ply: number) => setViewPly(ply >= total ? null : Math.max(0, ply));
  const at = reviewing ? viewPly! : total;
  // Your move counts at once: the turn, the clocks and the words move on with the piece.
  const turn: "white" | "black" = (game.ply + (sending ? 1 : 0)) % 2 === 0 ? "white" : "black";
  const myTurn = !finished && myColor === turn && !sending && !reviewing;
  const clockState: ClockState = {
    whiteMs: game.whiteMs,
    blackMs: game.blackMs,
    turnStartedAt: null,
    deadlineAt: game.deadlineAt,
  };
  if (sending && pending && game.clock && game.deadlineAt !== null) {
    if (game.clock.kind === "daily") clockState.deadlineAt = pending.at + game.clock.baseMs;
    else {
      const left = Math.max(0, game.deadlineAt - pending.at) + game.clock.incMs;
      if (turn === "black") clockState.whiteMs = left;
      else clockState.blackMs = left;
      clockState.deadlineAt =
        pending.at + ((turn === "white" ? game.whiteMs : game.blackMs) ?? game.clock.baseMs);
    }
  }
  const top = orientation === "white" ? "black" : "white";
  const bottom = orientation;

  const showEngine = analysable && (engineOn || !!reviewDone);
  const scoredNow = reviewDone ? (reviewDone.scored[at] ?? null) : live.scored;
  const moveReview = reviewDone && at > 0 ? (reviewDone.review.moves[at - 1] ?? null) : null;
  const arrow = showEngine ? uciSquares(scoredNow?.best) : null;
  const reviewedTo = moveReview ? (timeline[at]?.last?.to ?? null) : null;
  const gradeBadge =
    moveReview && reviewedTo && GRADE_MARK[moveReview.grade]
      ? { square: reviewedTo, label: GRADE_MARK[moveReview.grade], tone: moveReview.grade }
      : null;
  const names = {
    white: person(game.whiteId)?.name ?? "White",
    black: person(game.blackId)?.name ?? "Black",
  };
  const grades: (Grade | null)[] = reviewDone ? reviewDone.review.moves.map((m) => m.grade) : [];
  // Labels for the engine panel, in the notation the move list uses.
  const betterSan = moveReview?.better ? uciToSan(timeline[at - 1]?.fen, moveReview.better) : null;
  const pickSan = showEngine ? uciToSan(timeline[at]?.fen ?? shownFen, scoredNow?.best) : null;
  const startReview = () => {
    setFull(true);
    setEngineOn(true);
    if (review.state.status === "idle" || review.state.status === "error") review.start();
  };

  const side = (color: "white" | "black", big = false) => {
    const id = color === "white" ? game.whiteId : game.blackId;
    const p = person(id);
    const start = color === "white" ? game.whiteRating : game.blackRating;
    const delta = color === "white" ? game.whiteDelta : game.blackDelta;
    const winner =
      game.result === (color === "white" ? "1-0" : "0-1")
        ? "Won"
        : game.result === "1/2-1/2"
          ? "Draw"
          : game.result
            ? "Lost"
            : null;
    return (
      <div className="easel-chess-player">
        <Avatar
          name={p?.name ?? "?"}
          src={p?.avatarUrl}
          userId={id ?? undefined}
          size={big ? 34 : 28}
        />
        <span className="easel-chess-who">
          <span className="flex min-w-0 items-baseline gap-1.5">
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
                    ? "text-[var(--success)]"
                    : delta < 0
                      ? "text-[var(--danger-text)]"
                      : "text-[var(--text-tertiary)]",
                )}
              >
                {signed(delta)}
              </span>
            ) : null}
          </span>
          <Captured fen={shownFen} color={color} />
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          {!finished && game.clock && game.deadlineAt !== null
            ? (() => {
                const ms = remainingMs(game.clock, clockState, color, turn, now);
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
            <span className={cn("easel-chess-pill", winner === "Won" && "is-win")}>{winner}</span>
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
    status =
      sending && isMate(shownFen)
        ? "Checkmate"
        : myTurn
          ? check
            ? "Your move. You’re in check"
            : "Your move"
          : `Waiting for ${name(turn === "white" ? game.whiteId : game.blackId)}`;
  } else {
    status = `Watching · ${turn === "white" ? "White" : "Black"} to move${check ? ", in check" : ""}`;
  }
  const offer = game.drawOfferBy;

  const board = (
    <ChessBoard
      className={cn(full ? "is-full" : "my-1.5", "easel-chess-boardwrap")}
      arrow={arrow}
      badge={gradeBadge}
      fen={shownFen}
      orientation={orientation}
      movable={myTurn && canPlay ? (myColor as "white" | "black") : null}
      lastMove={lastMove}
      ply={at + (sending && !reviewing ? 1 : 0)}
      disabled={busy}
      onMove={(m) => {
        let next: Chess;
        try {
          next = new Chess(game.fen);
          next.move({ from: m.from, to: m.to, promotion: m.promotion });
        } catch {
          return;
        }
        setPending({
          basePly: game.ply,
          fen: next.fen(),
          from: m.from,
          to: m.to,
          at: Date.now() + clockSkew(game.id),
        });
        void act({
          action: "move",
          from: m.from,
          to: m.to,
          promotion: m.promotion,
          ply: game.ply,
        });
      }}
    />
  );

  const boardRow = showEngine ? (
    <div className="easel-chess-boardrow">
      <EvalBar
        score={scoredNow?.eval ?? null}
        orientation={orientation}
        thinking={!reviewDone && !live.done}
      />
      {board}
    </div>
  ) : (
    board
  );

  const statusLine = (
    <div
      className={cn("easel-chess-status", myTurn && "is-mine", finished && "is-done")}
      role="status"
      aria-live="polite"
    >
      {reviewing ? `Reviewing move ${at} of ${total}` : status}
    </div>
  );

  const nav = total ? (
    <div className="easel-chess-nav" role="group" aria-label="Review moves">
      <Button
        variant="subtle"
        size="iconSm"
        aria-label="First move"
        disabled={at === 0}
        onClick={() => goTo(0)}
      >
        <ChevronsLeft size={14} />
      </Button>
      <Button
        variant="subtle"
        size="iconSm"
        aria-label="Previous move"
        disabled={at === 0}
        onClick={() => goTo(at - 1)}
      >
        <ChevronLeft size={14} />
      </Button>
      <Button
        variant="subtle"
        size="iconSm"
        aria-label="Next move"
        disabled={!reviewing}
        onClick={() => goTo(at + 1)}
      >
        <ChevronRight size={14} />
      </Button>
      <Button
        variant="subtle"
        size="iconSm"
        aria-label="Latest move"
        disabled={!reviewing}
        onClick={() => setViewPly(null)}
      >
        <ChevronsRight size={14} />
      </Button>
    </div>
  ) : null;

  const actions =
    !finished && isPlayer && canPlay ? (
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
        {confirmResign ? (
          <span className="ml-auto flex items-center gap-1.5">
            <Button variant="subtle" size="sm" autoFocus onClick={() => setConfirmResign(false)}>
              Keep playing
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={busy}
              onClick={() => void act({ action: "resign" }).then(() => setConfirmResign(false))}
            >
              <Flag size={13} />
              Confirm resign
            </Button>
          </span>
        ) : (
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            className="ml-auto"
            onClick={() => {
              if (game.ply < 2) void act({ action: "resign" });
              else setConfirmResign(true);
            }}
          >
            <Flag size={13} />
            Resign
          </Button>
        )}
      </div>
    ) : finished ? (
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {isPlayer && canPlay && game.result ? (
          <Button variant="softPrimary" size="sm" disabled={busy} onClick={rematch}>
            Rematch
          </Button>
        ) : null}
        {game.moves.length >= 2 && game.result && !reviewDone && !(full && showEngine) ? (
          <Button variant="subtle" size="sm" onClick={startReview}>
            <Sparkles size={13} />
            <span>
              Review<span className="easel-chess-wide"> game</span>
            </span>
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
    ) : null;

  const engineToggle = analysable ? (
    <Button
      variant={engineOn || reviewDone ? "softPrimary" : "subtle"}
      size="iconSm"
      aria-label="Engine evaluation"
      aria-pressed={engineOn || !!reviewDone}
      title={
        reviewDone
          ? "Engine evaluation: on for the review"
          : engineOn
            ? "Hide engine evaluation"
            : "Show engine evaluation (Stockfish, on this device)"
      }
      onClick={() => setEngineOn((v) => !v)}
      disabled={!!reviewDone}
      className="easel-chess-enginebtn disabled:opacity-100"
    >
      <LineChart size={14} />
    </Button>
  ) : null;

  const chips = (
    <>
      <span className="easel-chess-pill">{game.rated ? "Rated" : "Casual"}</span>
      {game.clock ? (
        <span className="easel-chess-pill">{shortClock(presetOfClock(game.clock))}</span>
      ) : null}
      {!isPlayer && !finished ? <span className="easel-chess-pill is-live">Live</span> : null}
    </>
  );

  if (full)
    return (
      <>
        <div ref={root} className="easel-chess-card is-quiet-hole" aria-hidden />
        <FullScreen
          onClose={() => setFull(false)}
          onStep={(d) => goTo(at + d)}
          onEdge={(end) => (end ? setViewPly(null) : goTo(0))}
        >
          <div className="easel-chess-stage">
            {side(top, true)}
            {boardRow}
            {side(bottom, true)}
          </div>
          <aside className="easel-chess-panel">
            <div className="flex items-center gap-2">
              <ChessMark />
              <span className="text-[14px] font-semibold text-[var(--text-primary)]">Chess</span>
              {chips}
              <span className="ml-auto flex items-center gap-0.5">
                {engineToggle}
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
                  size="iconSm"
                  aria-label="Exit full screen"
                  title="Exit full screen (Esc)"
                  onClick={() => setFull(false)}
                >
                  <X size={15} />
                </Button>
              </span>
            </div>
            {statusLine}
            {showEngine ? (
              <EnginePanel
                review={review}
                scored={scoredNow}
                moveReview={moveReview}
                at={at}
                names={names}
                onPick={goTo}
                canReview={game.moves.length >= 2}
                thinking={!reviewDone && !live.done}
                depth={reviewDone ? null : live.depth || null}
                betterSan={betterSan}
                pickSan={pickSan}
                moves={game.moves}
              />
            ) : null}
            <MoveList moves={game.moves} at={at} onPick={goTo} grades={grades} />
            <div className="easel-chess-panel-foot">
              {nav}
              {actions}
            </div>
          </aside>
        </FullScreen>
      </>
    );

  return (
    <div ref={root} className="easel-chess-card">
      <div className="mb-2 flex items-center gap-2">
        <ChessMark />
        <span className="easel-chess-wide text-[13px] font-semibold text-[var(--text-primary)]">
          Chess
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</span>
        <span className="ml-auto flex items-center gap-0.5">
          {engineToggle}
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
            size="iconSm"
            aria-label="Full screen"
            title="Full screen"
            onClick={() => setFull(true)}
          >
            <Maximize2 size={14} />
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
      {boardRow}
      {side(bottom)}
      <div className="mt-1.5 flex items-center gap-2">
        <div className="min-w-0 flex-1">{statusLine}</div>
        {nav}
      </div>
      <MoveStrip moves={game.moves} at={at} onPick={goTo} grades={grades} />
      {reviewDone && analysable ? (
        <button
          type="button"
          className="easel-review-mini"
          onClick={() => setFull(true)}
          aria-label={`Open the game review. Accuracy: ${names.white} ${reviewDone.review.accuracy.white.toFixed(1)}, ${names.black} ${reviewDone.review.accuracy.black.toFixed(1)}`}
        >
          <span className="easel-review-mini-h">Accuracy</span>
          <span className="easel-chess-swatch is-white" />
          <span className="easel-review-mini-n">{reviewDone.review.accuracy.white.toFixed(1)}</span>
          <span className="easel-chess-swatch is-black" />
          <span className="easel-review-mini-n">{reviewDone.review.accuracy.black.toFixed(1)}</span>
          <span className="easel-review-mini-go">
            Open review
            <Maximize2 size={12} />
          </span>
        </button>
      ) : null}
      {actions}
    </div>
  );
}

const shortClock = (id: ReturnType<typeof presetOfClock>) =>
  id === "none" ? "" : id.endsWith("d") ? `${id}/move` : id;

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

/** The game as it will be once the server has your draw offer, or your "no" to a challenge. */
function expected(game: ChessGame, action: ChessAction["action"] | null, me: string): ChessGame {
  if (action === "cancel") return { ...game, status: "cancelled" };
  if (action === "decline") return { ...game, status: "declined" };
  if (action === "offerDraw") return { ...game, drawOfferBy: me };
  if (action === "declineDraw") return { ...game, drawOfferBy: null };
  return game;
}

function isMate(fen: string): boolean {
  try {
    return new Chess(fen).isCheckmate();
  } catch {
    return false;
  }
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

function useTimeline(moves: string[] | undefined): Frame[] {
  return useMemo(() => {
    const out: Frame[] = [];
    try {
      const chess = new Chess();
      out.push({ fen: chess.fen(), last: null });
      for (const san of moves ?? []) {
        const m = chess.move(san);
        out.push({ fen: chess.fen(), last: { from: m.from, to: m.to } });
      }
    } catch {
      /* a bad move list just stops the timeline early */
    }
    return out;
  }, [moves]);
}

const START: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const ORDER = ["q", "r", "b", "n", "p"] as const;

/** What each side has taken, read off the board, and who is ahead on material. */
function materialOf(fen: string) {
  const have = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  } as Record<"w" | "b", Record<string, number>>;
  for (const ch of fen.split(" ")[0]!) {
    const lower = ch.toLowerCase();
    if (lower in START) have[ch === lower ? "b" : "w"]![lower]! += 1;
  }
  const taken = (by: "w" | "b") => {
    const other = by === "w" ? "b" : "w";
    const list: string[] = [];
    for (const t of ORDER)
      for (let i = 0; i < Math.max(0, START[t]! - have[other]![t]!); i++) list.push(t);
    return list;
  };
  const score = (c: "w" | "b") => ORDER.reduce((n, t) => n + VALUE[t]! * have[c]![t]!, 0);
  return { white: taken("w"), black: taken("b"), lead: score("w") - score("b") };
}

/** The pieces this side has captured, with a +N when they are ahead. */
function Captured({ fen, color }: { fen: string; color: "white" | "black" }) {
  const m = useMemo(() => materialOf(fen), [fen]);
  const list = color === "white" ? m.white : m.black;
  const lead = color === "white" ? m.lead : -m.lead;
  // The pieces taken are the other side's: white takes black pieces.
  const tone = color === "white" ? "is-black" : "is-white";
  return (
    <span className="easel-chess-captured" aria-label={`Captured: ${list.length} pieces`}>
      {list.map((t, i) => (
        <span key={i} className={cn("easel-chess-cap", tone)} aria-hidden>
          {GLYPH[t as keyof typeof GLYPH]}
        </span>
      ))}
      {lead > 0 ? <span className="easel-chess-lead">+{lead}</span> : null}
    </span>
  );
}

/** The moves so far in a strip under the board; click one to look at that position. */
function MoveStrip({
  moves,
  at,
  onPick,
  grades,
}: {
  moves: string[];
  at: number;
  onPick: (ply: number) => void;
  grades: (Grade | null)[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("[aria-current=true]");
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [at, moves.length]);
  if (!moves.length) return null;
  return (
    <div ref={ref} className="easel-chess-moves easel-scroll" aria-label="Moves so far">
      {moves.map((san, i) => (
        <span key={i} className="easel-chess-move">
          {i % 2 === 0 ? (
            <span className="text-[var(--text-quaternary,var(--text-tertiary))]">
              {i / 2 + 1}.{" "}
            </span>
          ) : null}
          <button
            type="button"
            className={cn("easel-chess-san", grades[i] && `is-${grades[i]}`)}
            aria-current={at === i + 1}
            onClick={() => onPick(i + 1)}
          >
            {san}
            {grades[i] &&
            GRADE_MARK[grades[i]!] &&
            grades[i] !== "best" &&
            grades[i] !== "excellent" ? (
              <span className="easel-chess-mark-sfx">{GRADE_MARK[grades[i]!]}</span>
            ) : null}
          </button>
        </span>
      ))}
    </div>
  );
}

/** The full move list for the full-screen view: two columns of numbered moves. */
function MoveList({
  moves,
  at,
  onPick,
  grades,
}: {
  moves: string[];
  at: number;
  onPick: (ply: number) => void;
  grades: (Grade | null)[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>("[aria-current=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [at, moves.length]);
  const rows: number[] = [];
  for (let i = 0; i < moves.length; i += 2) rows.push(i);
  return (
    <div ref={ref} className="easel-chess-list easel-scroll" aria-label="Moves">
      {rows.length ? null : (
        <div className="px-2 py-3 text-[12.5px] text-[var(--text-tertiary)]">No moves yet</div>
      )}
      {rows.map((i) => (
        <div key={i} className="easel-chess-row">
          <span className="easel-chess-num">{i / 2 + 1}</span>
          {[i, i + 1].map((k) =>
            moves[k] ? (
              <button
                key={k}
                type="button"
                className={cn("easel-chess-san", grades[k] && `is-${grades[k]}`)}
                aria-current={at === k + 1}
                onClick={() => onPick(k + 1)}
              >
                {moves[k]}
                {grades[k] &&
                GRADE_MARK[grades[k]!] &&
                grades[k] !== "best" &&
                grades[k] !== "excellent" ? (
                  <span className="easel-chess-mark-sfx">{GRADE_MARK[grades[k]!]}</span>
                ) : null}
              </button>
            ) : (
              <span key={k} />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * A full-window view of the game: it covers the app, asks the browser for real full screen where
 * it is allowed, and closes on Esc. Arrow keys step through the moves, Home and End jump.
 */
function FullScreen({
  children,
  onClose,
  onStep,
  onEdge,
}: {
  children: React.ReactNode;
  onClose: () => void;
  onStep: (delta: number) => void;
  onEdge: (end: boolean) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, onStep, onEdge });
  latest.current = { onClose, onStep, onEdge };
  useEffect(() => {
    const node = el.current;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    let native = false;
    // The whole page goes full screen, not just this view, so toasts still show over it.
    const page = document.documentElement;
    if (node && page.requestFullscreen && !document.fullscreenElement) {
      page
        .requestFullscreen()
        .then(() => {
          native = true;
        })
        .catch(() => {});
    }
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(input|textarea|select)$/i.test(t.tagName)) return;
      if (e.key === "Escape") latest.current.onClose();
      else if (e.key === "ArrowLeft") latest.current.onStep(-1);
      else if (e.key === "ArrowRight") latest.current.onStep(1);
      else if (e.key === "Home") latest.current.onEdge(false);
      else if (e.key === "End") latest.current.onEdge(true);
      else return;
      e.preventDefault();
    };
    // Leaving real full screen (the browser's own Esc) closes the view too.
    const onFs = () => {
      if (native && !document.fullscreenElement) latest.current.onClose();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFs);
      document.body.style.overflow = prev;
      if (native && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={el}
      className="easel-chess-full"
      role="dialog"
      aria-modal
      aria-label="Chess, full screen"
    >
      {children}
    </div>,
    document.body,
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

type ReviewHook = ReturnType<typeof useGameReview>;

/** The engine's side of the full-screen panel: the score, the best move, then the review. */
function EnginePanel({
  review,
  scored,
  moveReview,
  at,
  names,
  onPick,
  canReview,
  thinking,
  depth,
  betterSan,
  pickSan,
  moves,
}: {
  review: ReviewHook;
  scored: { eval: { cp: number | null; mate: number | null }; best: string | null } | null;
  moveReview: { grade: Grade; better: string | null; loss: number } | null;
  at: number;
  names: { white: string; black: string };
  onPick: (ply: number) => void;
  canReview: boolean;
  thinking: boolean;
  depth: number | null;
  betterSan: string | null;
  pickSan: string | null;
  moves: string[];
}) {
  const st = review.state;
  const label = scored ? showEval(scored.eval) || "0.0" : "";
  const whiteAhead = !label.startsWith("−") && label !== "0-1";
  const better = moveReview?.better
    ? (betterSan ?? `${moveReview.better.slice(0, 2)}–${moveReview.better.slice(2, 4)}`)
    : null;
  return (
    <section className="easel-engine" aria-label="Engine">
      <div className="easel-engine-head">
        <span
          className={cn(
            "easel-engine-score",
            !scored ? "is-empty" : whiteAhead ? "is-white" : "is-black",
          )}
        >
          {label || "–"}
        </span>
        <span className="easel-engine-src">
          <span>Stockfish 19</span>
          <span className="easel-engine-sub">
            {thinking ? <span className="easel-engine-pulse" aria-hidden /> : null}
            {thinking ? "Thinking" : "On this device"}
            {depth ? ` · depth ${depth}` : ""}
          </span>
        </span>
      </div>
      {moveReview || pickSan ? (
        <dl className="easel-engine-facts">
          {moveReview ? (
            <div className={cn("easel-engine-fact", `is-${moveReview.grade}`)}>
              <dt>
                <GradeChip grade={moveReview.grade} />
                <span className="sr-only">This move</span>
              </dt>
              <dd>
                <span className="easel-engine-grade">
                  {moves[at - 1] ? (
                    <span className="easel-engine-san">
                      {moveNumber(at)} {moves[at - 1]}
                    </span>
                  ) : null}
                  <span className="easel-engine-glabel">{GRADE_LABEL[moveReview.grade]}</span>
                </span>
                {better ? (
                  <span className="easel-engine-dim">
                    Best was <span className="easel-engine-san">{better}</span>
                  </span>
                ) : null}
              </dd>
            </div>
          ) : null}
          {pickSan ? (
            <div className="easel-engine-fact">
              <dt>
                <span className="easel-engine-arrowkey" aria-hidden />
                <span className="sr-only">Engine’s pick</span>
              </dt>
              <dd>
                <span className="easel-engine-dim">Best here</span>
                <span className="easel-engine-san">
                  {moveNumber(at + 1)} {pickSan}
                </span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {st.status === "idle" && canReview ? (
        <div className="easel-review-cta">
          <p>See each player’s accuracy, every mistake and where the game turned.</p>
          <Button variant="softPrimary" size="sm" onClick={review.start}>
            <Sparkles size={13} />
            Review game
          </Button>
        </div>
      ) : null}
      {st.status === "running" ? (
        <ReviewProgress done={st.done} total={st.total} onStop={review.cancel} />
      ) : null}
      {st.status === "error" ? (
        <div className="easel-review-error" role="alert">
          <span className="min-w-0 flex-1">{st.message}</span>
          <Button variant="subtle" size="xs" onClick={review.start}>
            Try again
          </Button>
        </div>
      ) : null}
      {st.status === "done" ? (
        <ReviewSummary
          scored={st.scored}
          review={st.review}
          at={at}
          onPick={onPick}
          names={names}
          moves={moves}
        />
      ) : null}
    </section>
  );
}
