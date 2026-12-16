import { activityToken } from "@/lib/activities/registry";
import {
  CLOCK_PRESETS,
  type ClockPreset,
  type ClockState,
  afterMove,
  canMate,
  flagged,
  startClock,
} from "@/lib/chess/clock";
import { ratingChanges } from "@/lib/chess/elo";
import { lastMoveOf, outcomeOf, play, replay, turnOfPly } from "@/lib/chess/rules";
import {
  ABANDON_AFTER_MS,
  CHALLENGE_TTL_MS,
  type ChessAction,
  type ChessClock,
  type ChessColor,
  type ChessGame,
  type ChessGamePayload,
  type ChessLeaderboard,
  type ChessReason,
  type ChessResult,
  type ChessStanding,
  type ChessTurn,
  type ChessTurns,
  MAX_ACTIVE_GAMES,
  MAX_OPEN_CHALLENGES,
  PROVISIONAL_GAMES,
  RATING_FLOOR,
  START_FEN,
  START_RATING,
} from "@/lib/chess/types";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId, shortToken } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../../auth/session";
import { all, first, raw } from "../../db/client";
import { type ChatCtx, type RoomAccess, type RoomRow, loadRoom, requireRoom } from "../access";
import { activeWorkspaceMembers, peopleById } from "../directory";
import { fanOut, hydrate, insertMessage, roomMemberIds } from "../messages";
import { later, liveMembers, publishToRoom, publishTurn } from "../realtime";

/**
 * Chess, the first of chat's activities (src/lib/activities/registry.ts). A game is a row in
 * `chess_games`; the challenge is a message in the room (`<activity:chess:ID>`) that the room
 * draws as a live board.
 *
 * Every change is one guarded UPDATE on `rev`, so two people acting at the same moment can't
 * both succeed: the loser gets a 409 with the game as it now stands. A finished rated game moves
 * both players' ratings in the very same D1 batch (see `finish`), so a rating never changes
 * without a result, nor a result without its rating change.
 *
 * Delivery piggybacks on chat: a change is pushed to the room's Durable Object only when people
 * are connected to it (`publishToRoom` is free otherwise), and clients without WebSockets poll
 * `getGame` with the `rev` they have, which costs one indexed read and answers "unchanged".
 */

export type GameRow = {
  id: string;
  workspace_id: string;
  room_id: string;
  message_id: string | null;
  challenger_id: string;
  opponent_id: string | null;
  challenger_color: ChessColor | "random";
  rated: number;
  status: ChessGame["status"];
  white_id: string | null;
  black_id: string | null;
  fen: string;
  moves: string;
  ply: number;
  rev: number;
  draw_offer_by: string | null;
  result: ChessResult | null;
  reason: ChessReason | null;
  white_rating: number | null;
  black_rating: number | null;
  white_delta: number | null;
  black_delta: number | null;
  rating_token: string | null;
  clock_kind: ChessClock["kind"] | null;
  clock_base_ms: number | null;
  clock_inc_ms: number | null;
  white_ms: number | null;
  black_ms: number | null;
  turn_started_at: number | null;
  deadline_at: number | null;
  created_at: string;
  started_at: string | null;
  last_move_at: string | null;
  finished_at: string | null;
};

const COLUMNS =
  "id, workspace_id, room_id, message_id, challenger_id, opponent_id, challenger_color, rated, status, white_id, black_id, fen, moves, ply, rev, draw_offer_by, result, reason, white_rating, black_rating, white_delta, black_delta, rating_token, clock_kind, clock_base_ms, clock_inc_ms, white_ms, black_ms, turn_started_at, deadline_at, created_at, started_at, last_move_at, finished_at";

export const movesOf = (row: Pick<GameRow, "moves">): string[] =>
  row.moves ? row.moves.split(" ") : [];

export const clockOf = (
  row: Pick<GameRow, "clock_kind" | "clock_base_ms" | "clock_inc_ms">,
): ChessClock | null =>
  row.clock_kind && row.clock_base_ms !== null
    ? { kind: row.clock_kind, baseMs: row.clock_base_ms, incMs: row.clock_inc_ms ?? 0 }
    : null;

const stateOf = (row: GameRow): ClockState => ({
  whiteMs: row.white_ms,
  blackMs: row.black_ms,
  turnStartedAt: row.turn_started_at,
  deadlineAt: row.deadline_at,
});

export function toGame(row: GameRow, now = Date.now()): ChessGame {
  return {
    id: row.id,
    roomId: row.room_id,
    messageId: row.message_id,
    status: row.status,
    challengerId: row.challenger_id,
    opponentId: row.opponent_id,
    challengerColor: row.challenger_color,
    rated: !!row.rated,
    whiteId: row.white_id,
    blackId: row.black_id,
    fen: row.fen,
    moves: movesOf(row),
    ply: row.ply,
    rev: row.rev,
    drawOfferBy: row.draw_offer_by,
    result: row.result,
    reason: row.reason,
    whiteRating: row.white_rating,
    blackRating: row.black_rating,
    whiteDelta: row.white_delta,
    blackDelta: row.black_delta,
    clock: clockOf(row),
    whiteMs: row.white_ms,
    blackMs: row.black_ms,
    deadlineAt: row.status === "active" ? row.deadline_at : null,
    serverNow: now,
    createdAt: row.created_at,
    startedAt: row.started_at,
    lastMoveAt: row.last_move_at,
    finishedAt: row.finished_at,
  };
}

async function loadGame(roomId: string, gameId: string): Promise<GameRow | null> {
  return first<GameRow>(`SELECT ${COLUMNS} FROM chess_games WHERE id = ? AND room_id = ?`, [
    gameId,
    roomId,
  ]);
}

async function payload(row: GameRow): Promise<ChessGamePayload> {
  const ids = [row.challenger_id, row.opponent_id, row.white_id, row.black_id].filter(
    (v): v is string => !!v,
  );
  return { game: toGame(row), people: await peopleById(ids, row.workspace_id) };
}

/** One guarded write: true when it changed the row (nobody else got there first). */
async function guarded(sql: string, params: unknown[]): Promise<boolean> {
  const res = await raw()
    .prepare(sql)
    .bind(...(params as never[]))
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

const isPlayer = (row: GameRow, userId: string) =>
  row.white_id === userId || row.black_id === userId;

// ---------------------------------------------------------------------------------------------
// Time: challenges lapse and long-forgotten games end, lazily, whenever someone looks.

type Actor = Pick<ChatCtx, "workspaceId"> & { user: Pick<SessionUser, "id"> };

async function settleStale(row: GameRow, actor?: Actor, now = Date.now()): Promise<GameRow> {
  if (row.status === "pending" && now - Date.parse(row.created_at) > CHALLENGE_TTL_MS) {
    const ok = await guarded(
      "UPDATE chess_games SET status = 'expired', rev = rev + 1, finished_at = ? WHERE id = ? AND rev = ? AND status = 'pending'",
      [new Date(now).toISOString(), row.id, row.rev],
    );
    const fresh = await loadGame(row.room_id, row.id);
    if (fresh) {
      if (ok) announce(fresh);
      return fresh;
    }
  }
  // A clocked game whose side to move has run out of time is over, whoever notices first.
  if (row.status === "active" && row.deadline_at !== null && flagged(stateOf(row), now)) {
    const room = await loadRoom(row.workspace_id, row.room_id);
    const toMove = turnOfPly(row.ply);
    const winner: ChessColor = toMove === "white" ? "black" : "white";
    // Nothing was played yet: no result to rate. Otherwise the side still on the clock loses,
    // unless the other side could never have mated (FIDE: that is a draw).
    const [result, reason]: [ChessResult | null, ChessReason] =
      row.ply < 2
        ? [null, "aborted"]
        : !canMate(row.fen, winner)
          ? ["1/2-1/2", "timeout"]
          : [winner === "white" ? "1-0" : "0-1", "timeout"];
    if (room) {
      const ctx = {
        user: { id: actor?.user.id ?? row.white_id ?? row.challenger_id },
        workspaceId: actor?.workspaceId ?? row.workspace_id,
        role: "member",
      } as ChatCtx;
      try {
        await finish(ctx, room, row, result, reason, async () => {
          throw new Error("raced");
        });
      } catch {
        // Somebody else settled it first; read what they left.
      }
      const fresh = await loadGame(row.room_id, row.id);
      if (fresh) return fresh;
    }
  }
  if (
    row.status === "active" &&
    row.deadline_at === null &&
    now - Date.parse(row.last_move_at ?? row.started_at ?? row.created_at) > ABANDON_AFTER_MS
  ) {
    const ok = await guarded(
      "UPDATE chess_games SET status = 'finished', reason = 'abandoned', result = NULL, draw_offer_by = NULL, rev = rev + 1, finished_at = ? WHERE id = ? AND rev = ? AND status = 'active'",
      [new Date(now).toISOString(), row.id, row.rev],
    );
    const fresh = await loadGame(row.room_id, row.id);
    if (fresh) {
      if (ok) announce(fresh);
      return fresh;
    }
  }
  return row;
}

/**
 * The ten-minute sweep: settles clocked games that ran out of time with nobody looking, so a
 * result (and its rating change) doesn't wait for someone to open the room.
 */
export async function sweepFlaggedGames(now = Date.now()): Promise<number> {
  const rows = await all<GameRow>(
    `SELECT ${COLUMNS} FROM chess_games WHERE status = 'active' AND deadline_at IS NOT NULL AND deadline_at <= ? ORDER BY deadline_at LIMIT 50`,
    [now],
  );
  let settled = 0;
  for (const row of rows) {
    try {
      const fresh = await settleStale(row, undefined, now);
      if (fresh.status !== "active") settled++;
    } catch (e) {
      console.error("chess sweep failed", (e as Error)?.message);
    }
  }
  return settled;
}

/** Tells everyone connected to the room that the game changed. Free when nobody is. */
function announce(row: GameRow, ready?: Promise<ChessGamePayload>): void {
  later(
    (async () => {
      // The caller usually has the payload in hand already (it is also the reply): reuse it
      // rather than reading the same people again.
      const p = await (ready ?? payload(row));
      await publishToRoom(row.room_id, { t: "chess", game: p.game, people: p.people });
    })(),
  );
}

/**
 * "Your move": a hub event for the opponent if Easel is open for them (a toast, and a desktop
 * notification if it is in another tab), a web push if it is not. Nothing for the player who
 * just moved, and nothing when the game is over.
 */
function notifyTurn(row: GameRow, actorId: string): void {
  if (row.status !== "active") return;
  const toMove = turnOfPly(row.ply) === "white" ? row.white_id : row.black_id;
  if (!toMove || toMove === actorId) return;
  later(
    (async () => {
      const san = movesOf(row).at(-1) ?? null;
      const from = (await peopleById([actorId]))[actorId]?.name ?? "Your opponent";
      const live = await liveMembers(row.workspace_id);
      await publishTurn(row.workspace_id, toMove, {
        t: "turn",
        roomId: row.room_id,
        gameId: row.id,
        messageId: row.message_id,
        from,
        san,
      });
      const { pushChatMessage } = await import("../../push");
      await pushChatMessage({
        workspaceId: row.workspace_id,
        roomId: row.room_id,
        messageId: row.message_id ?? row.id,
        users: [toMove],
        live,
        title: san ? `${from} played ${san}` : `${from} accepted your challenge`,
        body: "It’s your move in chess",
      });
    })(),
  );
}

// ---------------------------------------------------------------------------------------------
// Challenging

export type NewChallenge = {
  /** Who to challenge. In a DM this is ignored (it is the other person); empty is an open challenge. */
  opponentId?: string | null;
  color?: ChessColor | "random";
  rated?: boolean;
  /** A time control, by preset id (src/lib/chess/clock.ts). Default: no clock. */
  clock?: ClockPreset;
};

export async function createChallenge(ctx: ChatCtx, roomId: string, input: NewChallenge) {
  const { room, access } = await requireRoom(ctx, roomId);
  if (!access.post)
    throw forbidden(
      room.archived_at ? "This conversation is archived" : "Only admins can post in this channel",
    );
  const members = await roomMemberIds(room.id);
  let opponentId: string | null = input.opponentId ?? null;
  if (room.kind === "dm") {
    const others = members.filter((id) => id !== ctx.user.id);
    opponentId = others[0] ?? null;
    if (!opponentId) throw badRequest("There’s nobody here to play");
  } else if (opponentId) {
    if (opponentId === ctx.user.id) throw badRequest("You can’t challenge yourself");
    if (!members.includes(opponentId)) throw badRequest("They’re not in this conversation");
  }
  if (opponentId === ctx.user.id) throw badRequest("You can’t challenge yourself");
  if (opponentId && !(await activeWorkspaceMembers(ctx.workspaceId, [opponentId])).has(opponentId))
    throw badRequest("They aren’t in this workspace any more");

  const counts = await first<{ open_here: number; open_all: number; active: number }>(
    `SELECT
       (SELECT COUNT(*) FROM chess_games WHERE room_id = ? AND challenger_id = ? AND status = 'pending') AS open_here,
       (SELECT COUNT(*) FROM chess_games WHERE workspace_id = ? AND challenger_id = ? AND status = 'pending') AS open_all,
       (SELECT COUNT(*) FROM chess_games WHERE workspace_id = ? AND status = 'active' AND (white_id = ? OR black_id = ?)) AS active`,
    [room.id, ctx.user.id, ctx.workspaceId, ctx.user.id, ctx.workspaceId, ctx.user.id, ctx.user.id],
  );
  if ((counts?.open_here ?? 0) > 0)
    throw conflict("You already have a challenge open here. Cancel it first");
  if ((counts?.open_all ?? 0) >= MAX_OPEN_CHALLENGES)
    throw conflict(`You can have ${MAX_OPEN_CHALLENGES} open challenges at a time`);
  if ((counts?.active ?? 0) >= MAX_ACTIVE_GAMES)
    throw conflict(`You can play ${MAX_ACTIVE_GAMES} games at a time`);

  const color: ChessColor | "random" =
    input.color === "white" || input.color === "black" ? input.color : "random";
  const preset = input.clock ?? "none";
  if (!Object.hasOwn(CLOCK_PRESETS, preset)) throw badRequest("That isn’t a time control");
  const clock: ChessClock | null = CLOCK_PRESETS[preset];
  const gameId = newId();
  const now = nowIso();
  await raw()
    .prepare(
      `INSERT INTO chess_games (id, workspace_id, room_id, challenger_id, opponent_id, challenger_color, rated, status, fen, clock_kind, clock_base_ms, clock_inc_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    )
    .bind(
      gameId,
      ctx.workspaceId,
      room.id,
      ctx.user.id,
      opponentId,
      color,
      input.rated === false ? 0 : 1,
      START_FEN,
      clock?.kind ?? null,
      clock?.baseMs ?? null,
      clock?.incMs ?? null,
      now,
    )
    .run();

  // The challenge is a message in the room, so it is in the history, in the unread counts, and
  // reaches the person challenged like anything else they are sent.
  const row = await insertMessage({
    room,
    authorId: ctx.user.id,
    body: activityToken("chess", gameId),
    searchText: "Chess challenge",
    activity: true,
    pings: opponentId ? [opponentId] : [],
    markRead: true,
  });
  await raw()
    .prepare("UPDATE chess_games SET message_id = ? WHERE id = ?")
    .bind(row.id, gameId)
    .run();
  const hydrated = await hydrate(ctx.workspaceId, [row]);
  const message = hydrated.messages[0]!;
  fanOut({
    room,
    row,
    message,
    directory: { people: hydrated.people, agents: hydrated.agents },
    pings: opponentId ? [opponentId] : [],
    writerId: ctx.user.id,
  });
  const game = (await loadGame(room.id, gameId))!;
  const p = await payload(game);
  return { ...p, message, people: { ...hydrated.people, ...p.people }, agents: hydrated.agents };
}

// ---------------------------------------------------------------------------------------------
// Reading

/**
 * The game as it stands. A client that polls passes the `rev` it has and gets `unchanged` back
 * when nothing moved, which is one indexed read and a few bytes.
 */
export async function getGame(
  ctx: ChatCtx,
  roomId: string,
  gameId: string,
  haveRev?: number,
): Promise<ChessGamePayload | { unchanged: true; rev: number }> {
  await requireRoom(ctx, roomId);
  let row = await loadGame(roomId, gameId);
  if (!row) throw notFound("That game isn’t here");
  row = await settleStale(row, ctx);
  if (haveRev !== undefined && haveRev === row.rev) return { unchanged: true, rev: row.rev };
  return payload(row);
}

// ---------------------------------------------------------------------------------------------
// Acting

export async function actOnGame(
  ctx: ChatCtx,
  roomId: string,
  gameId: string,
  input: ChessAction,
): Promise<ChessGamePayload> {
  const { room, access } = await requireRoom(ctx, roomId);
  let row = await loadGame(room.id, gameId);
  if (!row) throw notFound("That game isn’t here");
  row = await settleStale(row, ctx);
  const me = ctx.user.id;

  const stale = async (): Promise<never> => {
    const fresh = (await loadGame(room.id, gameId)) ?? row!;
    throw Object.assign(conflict("The game just changed"), { details: await payload(fresh) });
  };

  switch (input.action) {
    case "accept":
      return accept(ctx, room, access, row, stale);
    case "decline": {
      if (row.status !== "pending") throw conflict("That challenge is over");
      if (row.opponent_id !== me) throw forbidden("That challenge isn’t for you");
      return update(row, "status = 'declined', finished_at = ?", [nowIso()], stale);
    }
    case "cancel": {
      if (row.status !== "pending") throw conflict("That challenge is over");
      if (row.challenger_id !== me) throw forbidden("Only the person who challenged can cancel");
      return update(row, "status = 'cancelled', finished_at = ?", [nowIso()], stale);
    }
  }

  // Everything else is for the two players of a game under way.
  if (row.status !== "active")
    throw Object.assign(conflict("That game isn’t being played"), { details: await payload(row) });
  if (!isPlayer(row, me)) throw forbidden("You’re watching this one");
  if (!access.post) throw forbidden("You can’t play in this conversation");

  switch (input.action) {
    case "move":
      return move(ctx, room, row, input, stale);
    case "resign": {
      // Before both sides have moved there is nothing to lose: it is an abort.
      if (row.ply < 2) return finish(ctx, room, row, null, "aborted", stale);
      const result: ChessResult = row.white_id === me ? "0-1" : "1-0";
      return finish(ctx, room, row, result, "resignation", stale);
    }
    case "abort": {
      if (row.ply >= 2) throw badRequest("It’s too late to abort. Resign instead");
      return finish(ctx, room, row, null, "aborted", stale);
    }
    case "offerDraw": {
      if (row.ply < 2) throw badRequest("Make a move each first");
      if (row.draw_offer_by === me) return payload(row);
      // The other side had already offered: agreeing to it is accepting.
      if (row.draw_offer_by) return finish(ctx, room, row, "1/2-1/2", "agreement", stale);
      return update(row, "draw_offer_by = ?", [me], stale);
    }
    case "acceptDraw": {
      if (!row.draw_offer_by || row.draw_offer_by === me)
        throw conflict("There’s no draw offer to accept");
      return finish(ctx, room, row, "1/2-1/2", "agreement", stale);
    }
    case "declineDraw": {
      // Declines theirs, or withdraws your own.
      if (!row.draw_offer_by) return payload(row);
      return update(row, "draw_offer_by = NULL", [], stale);
    }
  }
}

/** A guarded change to the row, then the new state is pushed to the room. */
async function update(
  row: GameRow,
  set: string,
  params: unknown[],
  stale: () => Promise<never>,
): Promise<ChessGamePayload> {
  const ok = await guarded(
    `UPDATE chess_games SET ${set}, rev = rev + 1 WHERE id = ? AND rev = ? AND status = ?`,
    [...params, row.id, row.rev, row.status],
  );
  if (!ok) return stale();
  const fresh = (await loadGame(row.room_id, row.id))!;
  const reply = payload(fresh);
  announce(fresh, reply);
  return reply;
}

async function accept(
  ctx: ChatCtx,
  room: RoomRow,
  access: RoomAccess,
  row: GameRow,
  stale: () => Promise<never>,
): Promise<ChessGamePayload> {
  const me = ctx.user.id;
  if (row.status !== "pending") throw conflict("That challenge is over");
  if (row.challenger_id === me) throw badRequest("You can’t accept your own challenge");
  if (row.opponent_id && row.opponent_id !== me) throw forbidden("That challenge isn’t for you");
  if (!access.post) throw forbidden("You can’t play in this conversation");
  const active = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM chess_games WHERE workspace_id = ? AND status = 'active' AND (white_id = ? OR black_id = ?)",
    [ctx.workspaceId, me, me],
  );
  if ((active?.n ?? 0) >= MAX_ACTIVE_GAMES)
    throw conflict(`You can play ${MAX_ACTIVE_GAMES} games at a time`);
  // Joining a public channel by taking a challenge in it, as posting there does.
  if (!access.member) {
    const { joinRoomRow } = await import("../messages");
    await joinRoomRow(room, me, "member");
  }

  const challengerWhite =
    row.challenger_color === "white"
      ? true
      : row.challenger_color === "black"
        ? false
        : crypto.getRandomValues(new Uint8Array(1))[0]! % 2 === 0;
  const whiteId = challengerWhite ? row.challenger_id : me;
  const blackId = challengerWhite ? me : row.challenger_id;
  const ratings = await ratingsOf(ctx.workspaceId, [whiteId, blackId]);
  const now = nowIso();
  const clock = startClock(clockOf(row), Date.now());
  const ok = await guarded(
    `UPDATE chess_games SET status = 'active', opponent_id = ?, white_id = ?, black_id = ?, white_rating = ?, black_rating = ?,
       started_at = ?, last_move_at = ?, white_ms = ?, black_ms = ?, turn_started_at = ?, deadline_at = ?, rev = rev + 1
     WHERE id = ? AND rev = ? AND status = 'pending'`,
    [
      me,
      whiteId,
      blackId,
      ratings.get(whiteId)?.rating ?? START_RATING,
      ratings.get(blackId)?.rating ?? START_RATING,
      now,
      now,
      clock.whiteMs,
      clock.blackMs,
      clock.turnStartedAt,
      clock.deadlineAt,
      row.id,
      row.rev,
    ],
  );
  if (!ok) return stale();
  const fresh = (await loadGame(row.room_id, row.id))!;
  const reply = payload(fresh);
  announce(fresh, reply);
  notifyTurn(fresh, me);
  return reply;
}

async function move(
  ctx: ChatCtx,
  room: RoomRow,
  row: GameRow,
  input: Extract<ChessAction, { action: "move" }>,
  stale: () => Promise<never>,
): Promise<ChessGamePayload> {
  const me = ctx.user.id;
  // A move names the position it was made from; if the game moved on, it is refused (with the
  // game as it now stands, so the board can catch up).
  if (input.ply !== row.ply) return stale();
  const turn = turnOfPly(row.ply);
  if ((turn === "white" ? row.white_id : row.black_id) !== me) throw conflict("It’s not your move");
  const played = play(movesOf(row), input);
  if (!played.ok) throw badRequest(played.error);
  const moves = [...movesOf(row), played.san];
  const clock = clockOf(row);
  const nowMs = Date.now();
  // Moving after the flag fell is too late: the game is over on time (settleStale has already
  // had its say for anything that fell before this request began, so this is a near miss).
  if (clock && flagged(stateOf(row), nowMs)) return stale();
  if (played.outcome.over)
    return finish(ctx, room, row, played.outcome.result, played.outcome.reason, stale, {
      moves,
      fen: played.chess.fen(),
    });
  const now = nowIso();
  const next = clock ? afterMove(clock, stateOf(row), turn, nowMs) : null;
  const ok = await guarded(
    "UPDATE chess_games SET fen = ?, moves = ?, ply = ?, draw_offer_by = NULL, last_move_at = ?, white_ms = ?, black_ms = ?, turn_started_at = ?, deadline_at = ?, rev = rev + 1 WHERE id = ? AND rev = ? AND status = 'active'",
    [
      played.chess.fen(),
      moves.join(" "),
      moves.length,
      now,
      next?.whiteMs ?? null,
      next?.blackMs ?? null,
      next?.turnStartedAt ?? null,
      next?.deadlineAt ?? null,
      row.id,
      row.rev,
    ],
  );
  if (!ok) return stale();
  // The row as the write left it, without a second read: the reply is on the critical path of
  // every move, and the guarded write above already proved nobody else changed it.
  const fresh: GameRow = {
    ...row,
    fen: played.chess.fen(),
    moves: moves.join(" "),
    ply: moves.length,
    draw_offer_by: null,
    last_move_at: now,
    white_ms: next?.whiteMs ?? null,
    black_ms: next?.blackMs ?? null,
    turn_started_at: next?.turnStartedAt ?? null,
    deadline_at: next?.deadlineAt ?? null,
    rev: row.rev + 1,
  };
  const reply = payload(fresh);
  announce(fresh, reply);
  notifyTurn(fresh, me);
  return reply;
}

// ---------------------------------------------------------------------------------------------
// Finishing, and the ratings that go with it

async function ratingsOf(
  workspaceId: string,
  ids: string[],
): Promise<Map<string, { rating: number; games: number }>> {
  const rows = await all<{ user_id: string; rating: number; games: number }>(
    `SELECT user_id, rating, games FROM chess_ratings WHERE workspace_id = ? AND user_id IN (${ids.map(() => "?").join(",")})`,
    [workspaceId, ...ids],
  );
  return new Map(rows.map((r) => [r.user_id, { rating: r.rating, games: r.games }]));
}

/**
 * Ends a game. For a rated game with a result, one batch writes the result and both ratings:
 * the rating rows are only touched `WHERE EXISTS` a game row carrying this call's `rating_token`,
 * and that token is only set by the guarded UPDATE, so if somebody else finished the game first
 * (or it already was) no rating moves, and if it succeeded they both do. Rating changes are
 * deltas added to the stored value, so two games finishing at once for the same player can't
 * overwrite each other.
 */
export async function finish(
  ctx: ChatCtx,
  room: RoomRow,
  row: GameRow,
  result: ChessResult | null,
  reason: ChessReason,
  stale: () => Promise<never>,
  position?: { moves: string[]; fen: string },
): Promise<ChessGamePayload> {
  const moves = position?.moves ?? movesOf(row);
  const fen = position?.fen ?? row.fen;
  const now = nowIso();
  const rated = !!row.rated && result !== null && !!row.white_id && !!row.black_id;
  let whiteDelta: number | null = null;
  let blackDelta: number | null = null;
  const token = shortToken(8);
  const db = raw();
  const stmts: D1PreparedStatement[] = [];
  if (rated) {
    const ratings = await ratingsOf(ctx.workspaceId, [row.white_id!, row.black_id!]);
    const white = ratings.get(row.white_id!) ?? { rating: START_RATING, games: 0 };
    const black = ratings.get(row.black_id!) ?? { rating: START_RATING, games: 0 };
    const change = ratingChanges(white, black, result!);
    whiteDelta = change.white;
    blackDelta = change.black;
  }
  stmts.push(
    db
      .prepare(
        `UPDATE chess_games SET status = 'finished', result = ?, reason = ?, fen = ?, moves = ?, ply = ?,
           draw_offer_by = NULL, deadline_at = NULL, white_delta = ?, black_delta = ?, rating_token = ?,
           last_move_at = ?, finished_at = ?, rev = rev + 1
         WHERE id = ? AND rev = ? AND status = 'active'`,
      )
      .bind(
        result,
        reason,
        fen,
        moves.join(" "),
        moves.length,
        whiteDelta,
        blackDelta,
        rated ? token : null,
        position ? now : row.last_move_at,
        now,
        row.id,
        row.rev,
      ),
  );
  if (rated) {
    const side = (userId: string, delta: number, score: 0 | 0.5 | 1) =>
      db
        .prepare(
          `INSERT INTO chess_ratings (workspace_id, user_id, rating, peak, games, wins, losses, draws, updated_at)
           SELECT ?1, ?2, MAX(?3, ?4 + ?5), MAX(?4, MAX(?3, ?4 + ?5)), 1, ?6, ?7, ?8, ?9
            WHERE EXISTS (SELECT 1 FROM chess_games WHERE id = ?10 AND rating_token = ?11)
           ON CONFLICT (workspace_id, user_id) DO UPDATE SET
             rating = MAX(?3, rating + ?5),
             peak = MAX(peak, MAX(?3, rating + ?5)),
             games = games + 1,
             wins = wins + ?6, losses = losses + ?7, draws = draws + ?8,
             updated_at = ?9`,
        )
        .bind(
          ctx.workspaceId,
          userId,
          RATING_FLOOR,
          START_RATING,
          delta,
          score === 1 ? 1 : 0,
          score === 0 ? 1 : 0,
          score === 0.5 ? 1 : 0,
          now,
          row.id,
          token,
        );
    const ws = result === "1-0" ? 1 : result === "0-1" ? 0 : 0.5;
    stmts.push(
      side(row.white_id!, whiteDelta!, ws),
      side(row.black_id!, blackDelta!, (1 - ws) as 0 | 0.5 | 1),
    );
  }
  const results = await db.batch(stmts);
  if ((results[0]?.meta?.changes ?? 0) !== 1) return stale();
  const fresh = (await loadGame(row.room_id, row.id))!;
  announce(fresh);
  later(resultLine(ctx, room, fresh));
  return payload(fresh);
}

const REASON_WORDS: Record<ChessReason, string> = {
  checkmate: "by checkmate",
  resignation: "by resignation",
  stalemate: "by stalemate",
  insufficient: "by insufficient material",
  repetition: "by repetition",
  "fifty-move": "by the fifty-move rule",
  agreement: "by agreement",
  timeout: "on time",
  aborted: "",
  abandoned: "",
};

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");

/** The line the room reads when a game ends: who won, how, and what it did to their ratings. */
export function resultText(game: ChessGame): string | null {
  if (game.status !== "finished" || !game.whiteId || !game.blackId) return null;
  const w = `<@${game.whiteId}>`;
  const b = `<@${game.blackId}>`;
  if (!game.result) return `♟ ${w} vs ${b} was called off`;
  const how = game.reason ? REASON_WORDS[game.reason] : "";
  const ratings =
    game.whiteDelta !== null && game.blackDelta !== null
      ? ` (${signed(game.whiteDelta)} / ${signed(game.blackDelta)})`
      : "";
  if (game.result === "1/2-1/2") return `♟ ${w} and ${b} drew ${how}${ratings}`.replace(/ +/g, " ");
  const [win, lose] = game.result === "1-0" ? [w, b] : [b, w];
  return `♟ ${win} beat ${lose} ${how}${ratings}`.replace(/ +/g, " ");
}

async function resultLine(ctx: ChatCtx, room: RoomRow, row: GameRow): Promise<void> {
  try {
    const body = resultText(toGame(row));
    if (!body) return;
    const inserted = await insertMessage({ room, authorId: ctx.user.id, kind: "system", body });
    const hydrated = await hydrate(ctx.workspaceId, [inserted]);
    fanOut({
      room,
      row: inserted,
      message: hydrated.messages[0]!,
      directory: { people: hydrated.people, agents: hydrated.agents },
      pings: [],
      writerId: ctx.user.id,
    });
  } catch (e) {
    console.error("chess result line failed", (e as Error)?.message);
  }
}

// ---------------------------------------------------------------------------------------------
// Your games under way

/** The games this person is playing, and whose move each is, for the "Your move" list and badge. */
export async function myGames(ctx: ChatCtx): Promise<ChessTurns> {
  const now = Date.now();
  let rows = await all<GameRow>(
    `SELECT ${COLUMNS} FROM chess_games
      WHERE workspace_id = ? AND status = 'active' AND (white_id = ? OR black_id = ?)
      ORDER BY COALESCE(deadline_at, 9007199254740991), last_move_at DESC LIMIT ?`,
    [ctx.workspaceId, ctx.user.id, ctx.user.id, MAX_ACTIVE_GAMES],
  );
  // Settle what has run out of time, so it isn't listed as still to play.
  rows = (await Promise.all(rows.map((r) => settleStale(r, ctx, now)))).filter(
    (r) => r.status === "active",
  );
  // A room this person can no longer read isn't theirs to see.
  const seen = new Set<string>();
  const visible: GameRow[] = [];
  for (const r of rows) {
    try {
      if (!seen.has(r.room_id)) {
        await requireRoom(ctx, r.room_id);
        seen.add(r.room_id);
      }
      visible.push(r);
    } catch {
      // not visible
    }
  }
  const games: ChessTurn[] = visible.map((r) => {
    const mine = r.white_id === ctx.user.id ? "white" : "black";
    return {
      gameId: r.id,
      roomId: r.room_id,
      messageId: r.message_id,
      opponentId: (mine === "white" ? r.black_id : r.white_id) ?? "",
      yourMove: turnOfPly(r.ply) === mine,
      deadlineAt: r.deadline_at,
      clock: clockOf(r),
      serverNow: now,
    };
  });
  const people = await peopleById(
    games.map((g) => g.opponentId),
    ctx.workspaceId,
  );
  return { games, people };
}

// ---------------------------------------------------------------------------------------------
// Rankings

const LEADERBOARD_SIZE = 50;

export async function leaderboard(ctx: ChatCtx): Promise<ChessLeaderboard> {
  const rows = await all<{
    user_id: string;
    rating: number;
    peak: number;
    games: number;
    wins: number;
    losses: number;
    draws: number;
  }>(
    `SELECT r.user_id, r.rating, r.peak, r.games, r.wins, r.losses, r.draws
       FROM chess_ratings r
       JOIN workspace_members m ON m.workspace_id = r.workspace_id AND m.user_id = r.user_id AND m.status = 'active' AND m.role <> 'guest'
      WHERE r.workspace_id = ? AND r.games > 0
      ORDER BY r.rating DESC, r.games DESC, r.user_id`,
    [ctx.workspaceId],
  );
  const standings: ChessStanding[] = rows.map((r, i) => ({
    userId: r.user_id,
    rank: i + 1,
    rating: r.rating,
    peak: r.peak,
    games: r.games,
    wins: r.wins,
    losses: r.losses,
    draws: r.draws,
    provisional: r.games < PROVISIONAL_GAMES,
  }));
  const me = standings.find((s) => s.userId === ctx.user.id) ?? null;
  const top = standings.slice(0, LEADERBOARD_SIZE);
  const people = await peopleById(
    [...top.map((s) => s.userId), ...(me ? [me.userId] : [])],
    ctx.workspaceId,
  );
  return { standings: top, me, people };
}

export const _test = { settleStale, ratingsOf, REASON_WORDS };
export { lastMoveOf, outcomeOf, replay };
