import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { d1 } from "./_d1-sqlite";

const h = vi.hoisted(() => ({
  db: null as unknown as import("node:sqlite").DatabaseSync,
  d1: null as unknown as D1Database,
  members: ["ADA", "GRACE", "LINUS"] as string[],
  kind: "channel" as "channel" | "dm",
  canPost: new Set<string>(),
  events: [] as { roomId: string; event: any }[],
  messages: [] as { kind: string; body: string; author: string }[],
}));

vi.mock("@/server/db/client", () => ({
  raw: () => h.d1,
  all: async (sql: string, p: unknown[] = []) =>
    (
      await h.d1
        .prepare(sql)
        .bind(...p)
        .all()
    ).results,
  first: async (sql: string, p: unknown[] = []) =>
    h.d1
      .prepare(sql)
      .bind(...p)
      .first(),
}));
vi.mock("@/server/chat/realtime", () => ({
  // Run background work straight away so tests can look at what it did.
  later: (p: Promise<unknown>) => void p.catch(() => {}),
  publishToRoom: async (roomId: string, event: unknown) => {
    h.events.push({ roomId, event });
  },
}));
vi.mock("@/server/chat/directory", () => ({
  peopleById: async (ids: Iterable<string>) =>
    Object.fromEntries(
      [...new Set(ids)].map((id) => [id, { id, name: id, avatarUrl: null, color: "x" }]),
    ),
  activeWorkspaceMembers: async (_w: string, ids: string[]) =>
    new Set(ids.filter((i) => i !== "GONE")),
}));
vi.mock("@/server/chat/access", () => ({
  requireRoom: async (ctx: { user: { id: string } }, roomId: string) => {
    if (!h.members.includes(ctx.user.id) && h.kind === "dm") throw new Error("not found");
    return {
      room: { id: roomId, workspace_id: "W", kind: h.kind, name: "general", archived_at: null },
      access: {
        see: true,
        post: !h.canPost.size || h.canPost.has(ctx.user.id),
        manage: false,
        moderate: false,
        member: h.members.includes(ctx.user.id) ? { role: "member" } : null,
      },
    };
  },
}));
vi.mock("@/server/chat/messages", () => ({
  roomMemberIds: async () => h.members,
  joinRoomRow: async (_room: unknown, userId: string) => {
    if (!h.members.includes(userId)) h.members.push(userId);
  },
  insertMessage: async (input: { kind?: string; body: string; authorId: string }) => {
    h.messages.push({ kind: input.kind ?? "text", body: input.body, author: input.authorId });
    return { id: `M${h.messages.length}`, room_id: "R", seq: h.messages.length };
  },
  hydrate: async () => ({ messages: [{ id: "M", seq: 1 }], people: {}, agents: {} }),
  fanOut: () => {},
}));

import {
  actOnGame,
  createChallenge,
  getGame,
  leaderboard,
  resultText,
  toGame,
} from "@/server/chat/activities/chess";

const ctx = (id: string) =>
  ({ user: { id }, workspaceId: "W", role: "member" }) as unknown as Parameters<
    typeof actOnGame
  >[0];
const ADA = ctx("ADA");
const GRACE = ctx("GRACE");
const LINUS = ctx("LINUS");
const ROOM = "R00000000000000000000000AA";

const GAME_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Wait for background work (result lines, events) to settle. */
const settle = () => new Promise((r) => setTimeout(r, 30));

async function newGame(
  opts: { color?: "white" | "black"; rated?: boolean; opponent?: string | null } = {},
) {
  const created = await createChallenge(ADA, ROOM, {
    opponentId: opts.opponent === undefined ? "GRACE" : opts.opponent,
    color: opts.color ?? "white",
    rated: opts.rated,
  });
  const id = created.game.id;
  const accepted = await actOnGame(GRACE, ROOM, id, { action: "accept" });
  return { id, game: accepted.game };
}

const mv = (
  who: ReturnType<typeof ctx>,
  id: string,
  from: string,
  to: string,
  ply: number,
  promotion?: "q",
) =>
  actOnGame(who, ROOM, id, { action: "move", from, to, ply, ...(promotion ? { promotion } : {}) });

const FOOLS = [
  [ADA, "f2", "f3"],
  [GRACE, "e7", "e5"],
  [ADA, "g2", "g4"],
  [GRACE, "d8", "h4"],
] as const;

async function play(
  id: string,
  line: readonly (readonly [ReturnType<typeof ctx>, string, string])[],
  from = 0,
) {
  let last: Awaited<ReturnType<typeof mv>> | undefined;
  for (const [i, [who, a, b]] of line.entries()) last = await mv(who, id, a, b, from + i);
  return last!;
}

const rating = (user: string) =>
  h.db.prepare("SELECT * FROM chess_ratings WHERE user_id = ?").get(user) as
    | { rating: number; games: number; wins: number; losses: number; draws: number; peak: number }
    | undefined;

beforeEach(() => {
  h.db = new DatabaseSync(":memory:");
  h.d1 = d1(h.db);
  const sql = readFileSync(resolve(__dirname, "../../drizzle/0046_chess.sql"), "utf8");
  for (const part of sql.split("--> statement-breakpoint")) h.db.exec(part);
  h.db.exec(
    "CREATE TABLE workspace_members (workspace_id TEXT, user_id TEXT, status TEXT, role TEXT)",
  );
  for (const u of ["ADA", "GRACE", "LINUS"])
    h.db.exec(`INSERT INTO workspace_members VALUES ('W', '${u}', 'active', 'member')`);
  h.members = ["ADA", "GRACE", "LINUS"];
  h.kind = "channel";
  h.canPost = new Set();
  h.events = [];
  h.messages = [];
});

describe("challenging", () => {
  it("posts the challenge as a message in the room and starts pending", async () => {
    const res = await createChallenge(ADA, ROOM, { opponentId: "GRACE", color: "white" });
    expect(res.game.id).toMatch(GAME_ID);
    expect(res.game).toMatchObject({
      status: "pending",
      challengerId: "ADA",
      opponentId: "GRACE",
      rated: true,
    });
    expect(h.messages).toEqual([
      { kind: "text", body: `<activity:chess:${res.game.id}>`, author: "ADA" },
    ]);
    expect(res.game.messageId).toBe("M1");
    expect(res.people.ADA?.name).toBe("ADA");
  });

  it("in a DM challenges the other person whatever it is asked", async () => {
    h.kind = "dm";
    h.members = ["ADA", "GRACE"];
    const res = await createChallenge(ADA, ROOM, { opponentId: "LINUS" });
    expect(res.game.opponentId).toBe("GRACE");
  });

  it("refuses yourself, strangers, people who left, and a second open challenge in the room", async () => {
    await expect(createChallenge(ADA, ROOM, { opponentId: "ADA" })).rejects.toThrow(/yourself/);
    await expect(createChallenge(ADA, ROOM, { opponentId: "NOBODY" })).rejects.toThrow(
      /not in this/,
    );
    h.members.push("GONE");
    await expect(createChallenge(ADA, ROOM, { opponentId: "GONE" })).rejects.toThrow(/workspace/);
    await createChallenge(ADA, ROOM, { opponentId: null });
    await expect(createChallenge(ADA, ROOM, { opponentId: null })).rejects.toThrow(
      /already have a challenge/,
    );
  });

  it("needs permission to post", async () => {
    h.canPost = new Set(["GRACE"]);
    await expect(createChallenge(ADA, ROOM, {})).rejects.toThrow(/Only admins/);
  });

  it("caps open challenges and active games", async () => {
    for (let i = 0; i < 5; i++)
      h.db
        .prepare(
          "INSERT INTO chess_games (id, workspace_id, room_id, challenger_id, challenger_color, status, fen, created_at) VALUES (?, 'W', ?, 'ADA', 'white', 'pending', 'x', ?)",
        )
        .run(`OPEN${i}`, `OTHER${i}`, new Date().toISOString());
    await expect(createChallenge(ADA, ROOM, {})).rejects.toThrow(/5 open challenges/);
  });

  it("lets only the person challenged decline, and only the challenger cancel", async () => {
    const { game } = await createChallenge(ADA, ROOM, { opponentId: "GRACE" });
    await expect(actOnGame(LINUS, ROOM, game.id, { action: "accept" })).rejects.toThrow(
      /isn’t for you/,
    );
    await expect(actOnGame(LINUS, ROOM, game.id, { action: "decline" })).rejects.toThrow(
      /isn’t for you/,
    );
    await expect(actOnGame(GRACE, ROOM, game.id, { action: "cancel" })).rejects.toThrow(
      /Only the person/,
    );
    await expect(actOnGame(ADA, ROOM, game.id, { action: "accept" })).rejects.toThrow(/your own/);
    expect((await actOnGame(GRACE, ROOM, game.id, { action: "decline" })).game.status).toBe(
      "declined",
    );
    await expect(actOnGame(GRACE, ROOM, game.id, { action: "accept" })).rejects.toThrow(/over/);
  });

  it("lets anyone in the room take an open challenge, and puts the challenger on the colour they chose", async () => {
    const { game } = await createChallenge(ADA, ROOM, { opponentId: null, color: "black" });
    const taken = await actOnGame(LINUS, ROOM, game.id, { action: "accept" });
    expect(taken.game).toMatchObject({
      status: "active",
      blackId: "ADA",
      whiteId: "LINUS",
      opponentId: "LINUS",
    });
    expect(taken.game.whiteRating).toBe(1200);
  });

  it("deals random colours both ways", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40 && seen.size < 2; i++) {
      h.db.exec("DELETE FROM chess_games");
      const { game } = await createChallenge(ADA, ROOM, { opponentId: "GRACE", color: "random" });
      const started = await actOnGame(GRACE, ROOM, game.id, { action: "accept" });
      seen.add(started.game.whiteId!);
    }
    expect(seen).toEqual(new Set(["ADA", "GRACE"]));
  });

  it("joins a public channel by accepting a challenge in it", async () => {
    h.members = ["ADA", "GRACE"];
    const { game } = await createChallenge(ADA, ROOM, { opponentId: null });
    await actOnGame(LINUS, ROOM, game.id, { action: "accept" });
    expect(h.members).toContain("LINUS");
  });

  it("lets a challenge lapse after a day", async () => {
    const { game } = await createChallenge(ADA, ROOM, { opponentId: "GRACE" });
    h.db
      .prepare("UPDATE chess_games SET created_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 25 * 3600_000).toISOString(), game.id);
    const seen = (await getGame(GRACE, ROOM, game.id)) as { game: { status: string } };
    expect(seen.game.status).toBe("expired");
    await expect(actOnGame(GRACE, ROOM, game.id, { action: "accept" })).rejects.toThrow(/over/);
  });
});

describe("playing", () => {
  it("plays fool's mate to a rated result and moves both ratings", async () => {
    const { id } = await newGame();
    const end = await play(id, FOOLS);
    expect(end.game).toMatchObject({
      status: "finished",
      result: "0-1",
      reason: "checkmate",
      whiteDelta: -20,
      blackDelta: 20,
      ply: 4,
    });
    expect(rating("ADA")).toMatchObject({ rating: 1180, games: 1, losses: 1, wins: 0, peak: 1200 });
    expect(rating("GRACE")).toMatchObject({ rating: 1220, games: 1, wins: 1, peak: 1220 });
    await settle();
    expect(h.messages.at(-1)).toEqual({
      kind: "system",
      body: "♟ <@GRACE> beat <@ADA> by checkmate (−20 / +20)",
      author: "GRACE",
    });
  });

  it("pushes every change to the room", async () => {
    const { id } = await newGame();
    h.events = [];
    await mv(ADA, id, "e2", "e4", 0);
    await settle();
    expect(h.events).toHaveLength(1);
    expect(h.events[0]!.event).toMatchObject({ t: "chess", game: { id, ply: 1, moves: ["e4"] } });
    expect(h.events[0]!.event.people.GRACE).toBeTruthy();
  });

  it("refuses moves out of turn, by spectators, illegal ones, and from a stale position", async () => {
    const { id } = await newGame();
    await expect(mv(GRACE, id, "e7", "e5", 0)).rejects.toThrow(/not your move/);
    await expect(mv(LINUS, id, "e2", "e4", 0)).rejects.toThrow(/watching/);
    await expect(mv(ADA, id, "e2", "e5", 0)).rejects.toThrow(/isn’t legal/);
    await mv(ADA, id, "e2", "e4", 0);
    // A retry of the same move after it already landed is a stale one, with the game attached.
    const err = await mv(ADA, id, "e2", "e4", 0).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.details.game.ply).toBe(1);
    await expect(mv(GRACE, id, "e7", "e5", 0)).rejects.toMatchObject({ status: 409 });
    expect((await mv(GRACE, id, "e7", "e5", 1)).game.moves).toEqual(["e4", "e5"]);
  });

  it("lets exactly one of two simultaneous moves through", async () => {
    const { id } = await newGame();
    const results = await Promise.allSettled([
      mv(ADA, id, "e2", "e4", 0),
      mv(ADA, id, "d2", "d4", 0),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason.status).toBe(409);
    const row = h.db.prepare("SELECT ply, moves, rev FROM chess_games WHERE id = ?").get(id) as {
      ply: number;
      moves: string;
    };
    expect(row.ply).toBe(1);
    expect(row.moves.split(" ")).toHaveLength(1);
  });

  it("counts a finished rated game once however many people try to finish it", async () => {
    const { id } = await newGame();
    await play(id, FOOLS.slice(0, 2));
    // Ada resigns twice at once, and Grace resigns at the same moment.
    const results = await Promise.allSettled([
      actOnGame(ADA, ROOM, id, { action: "resign" }),
      actOnGame(ADA, ROOM, id, { action: "resign" }),
      actOnGame(GRACE, ROOM, id, { action: "resign" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(rating("ADA")!.games).toBe(1);
    expect(rating("GRACE")!.games).toBe(1);
    expect(rating("ADA")!.rating - 1200 + (rating("GRACE")!.rating - 1200)).toBe(0);
  });

  it("only takes one of two simultaneous accepts", async () => {
    const { game } = await createChallenge(ADA, ROOM, { opponentId: null, color: "white" });
    const results = await Promise.allSettled([
      actOnGame(GRACE, ROOM, game.id, { action: "accept" }),
      actOnGame(LINUS, ROOM, game.id, { action: "accept" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const row = h.db
      .prepare("SELECT status, black_id FROM chess_games WHERE id = ?")
      .get(game.id) as {
      status: string;
      black_id: string;
    };
    expect(row.status).toBe("active");
    expect(["GRACE", "LINUS"]).toContain(row.black_id);
  });

  it("keeps ratings straight when one player finishes two games at the same moment", async () => {
    const g1 = await createChallenge(ADA, `${ROOM}1`, { opponentId: "GRACE", color: "white" });
    await actOnGame(GRACE, `${ROOM}1`, g1.game.id, { action: "accept" });
    const g2 = await createChallenge(ADA, `${ROOM}2`, { opponentId: "LINUS", color: "white" });
    await actOnGame(LINUS, `${ROOM}2`, g2.game.id, { action: "accept" });
    for (const [room, g, other] of [
      [`${ROOM}1`, g1.game.id, GRACE],
      [`${ROOM}2`, g2.game.id, LINUS],
    ] as const) {
      await actOnGame(ADA, room, g, { action: "move", from: "e2", to: "e4", ply: 0 });
      await actOnGame(other, room, g, { action: "move", from: "e7", to: "e5", ply: 1 });
    }
    await Promise.all([
      actOnGame(ADA, `${ROOM}1`, g1.game.id, { action: "resign" }),
      actOnGame(ADA, `${ROOM}2`, g2.game.id, { action: "resign" }),
    ]);
    // Two losses at K 40 from 1200 each: −20, then −20 again (the second was worked out from
    // the first's rating or from before it; deltas add either way, so nothing is lost).
    expect(rating("ADA")).toMatchObject({ games: 2, losses: 2 });
    expect(rating("ADA")!.rating).toBe(1200 + (g1Delta() + g2Delta()));
    expect(rating("GRACE")!.games + rating("LINUS")!.games).toBe(2);
    function g1Delta() {
      return (
        h.db.prepare("SELECT white_delta d FROM chess_games WHERE id = ?").get(g1.game.id) as {
          d: number;
        }
      ).d;
    }
    function g2Delta() {
      return (
        h.db.prepare("SELECT white_delta d FROM chess_games WHERE id = ?").get(g2.game.id) as {
          d: number;
        }
      ).d;
    }
  });

  it("plays out a draw by agreement, rated, and treats mutual offers as agreement", async () => {
    const { id } = await newGame();
    await play(id, FOOLS.slice(0, 2));
    expect((await actOnGame(ADA, ROOM, id, { action: "offerDraw" })).game.drawOfferBy).toBe("ADA");
    await expect(actOnGame(ADA, ROOM, id, { action: "acceptDraw" })).rejects.toThrow(
      /no draw offer/,
    );
    // A move declines the offer.
    expect((await mv(ADA, id, "g2", "g4", 2)).game.drawOfferBy).toBeNull();
    await actOnGame(GRACE, ROOM, id, { action: "offerDraw" });
    const declined = await actOnGame(ADA, ROOM, id, { action: "declineDraw" });
    expect(declined.game.drawOfferBy).toBeNull();
    await actOnGame(GRACE, ROOM, id, { action: "offerDraw" });
    const drawn = await actOnGame(ADA, ROOM, id, { action: "offerDraw" });
    expect(drawn.game).toMatchObject({
      status: "finished",
      result: "1/2-1/2",
      reason: "agreement",
    });
    // White (Ada) is level with black here (1200 each, 0 games): a draw moves nothing but counts.
    expect(rating("ADA")).toMatchObject({ rating: 1200, games: 1, draws: 1 });
    expect(rating("GRACE")).toMatchObject({ rating: 1200, games: 1, draws: 1 });
    await settle();
    expect(h.messages.at(-1)!.body).toBe("♟ <@ADA> and <@GRACE> drew by agreement (±0 / ±0)");
  });

  it("can't offer a draw before each side has moved, and an offer can be withdrawn", async () => {
    const { id } = await newGame();
    await expect(actOnGame(ADA, ROOM, id, { action: "offerDraw" })).rejects.toThrow(/move each/);
    await play(id, FOOLS.slice(0, 2));
    await actOnGame(ADA, ROOM, id, { action: "offerDraw" });
    const withdrawn = await actOnGame(ADA, ROOM, id, { action: "declineDraw" });
    expect(withdrawn.game.drawOfferBy).toBeNull();
  });

  it("calls a resignation before both have moved an unrated abort", async () => {
    const { id } = await newGame();
    const res = await actOnGame(ADA, ROOM, id, { action: "resign" });
    expect(res.game).toMatchObject({
      status: "finished",
      result: null,
      reason: "aborted",
      whiteDelta: null,
    });
    expect(rating("ADA")).toBeUndefined();
  });

  it("can abort only at the start", async () => {
    const { id } = await newGame();
    await play(id, FOOLS.slice(0, 2));
    await expect(actOnGame(ADA, ROOM, id, { action: "abort" })).rejects.toThrow(/too late/);
  });

  it("changes no ratings in a casual game", async () => {
    const { id } = await newGame({ rated: false });
    const end = await play(id, FOOLS);
    expect(end.game).toMatchObject({ status: "finished", result: "0-1", whiteDelta: null });
    expect(rating("ADA")).toBeUndefined();
    expect(rating("GRACE")).toBeUndefined();
    await settle();
    expect(h.messages.at(-1)!.body).toBe("♟ <@GRACE> beat <@ADA> by checkmate");
  });

  it("scores upsets with the rating each side had, and floors at 100", async () => {
    h.db.exec(
      "INSERT INTO chess_ratings (workspace_id, user_id, rating, peak, games, wins, losses, draws, updated_at) VALUES ('W','ADA',1600,1650,100,0,0,0,'x'), ('W','GRACE',1200,1200,100,0,0,0,'x'), ('W','LINUS',105,105,5,0,0,0,'x')",
    );
    const { id } = await newGame();
    const end = await play(id, FOOLS); // black (Grace) mates white (Ada)
    expect(end.game).toMatchObject({
      whiteRating: 1600,
      blackRating: 1200,
      whiteDelta: -18,
      blackDelta: 18,
    });
    expect(rating("ADA")).toMatchObject({ rating: 1582, peak: 1650, games: 101 });
    expect(rating("GRACE")).toMatchObject({ rating: 1218, peak: 1218, games: 101, wins: 1 });
    // Linus (105, new) loses to an equal: K 40 would take 20, but the floor is 100, so only 5.
    h.db.exec("DELETE FROM chess_games");
    h.db.exec("UPDATE chess_ratings SET rating = 105, games = 5 WHERE user_id = 'ADA'");
    const g = await createChallenge(LINUS, ROOM, { opponentId: "ADA", color: "white" });
    await actOnGame(ADA, ROOM, g.game.id, { action: "accept" });
    const resigned = await (async () => {
      await mv(LINUS, g.game.id, "e2", "e4", 0);
      await mv(ADA, g.game.id, "e7", "e5", 1);
      return actOnGame(LINUS, ROOM, g.game.id, { action: "resign" });
    })();
    expect(resigned.game.whiteDelta).toBe(-5);
    expect(rating("LINUS")!.rating).toBe(100);
  });

  it("plays from the stored move list, not the stored fen", async () => {
    const { id } = await newGame();
    // Load a near-stalemate position directly, then play into it through the service.
    const moves = ["e4", "e5"];
    h.db
      .prepare("UPDATE chess_games SET moves = ?, ply = 2, fen = ? WHERE id = ?")
      .run(moves.join(" "), "x", id);
    await mv(ADA, id, "d1", "h5", 2);
    expect(((await getGame(GRACE, ROOM, id)) as any).game.moves.at(-1)).toBe("Qh5");
  });

  it("abandons a game nobody has moved in for two weeks, unrated", async () => {
    const { id } = await newGame();
    await play(id, FOOLS.slice(0, 2));
    h.db
      .prepare("UPDATE chess_games SET last_move_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 15 * 86_400_000).toISOString(), id);
    const seen = (await getGame(ADA, ROOM, id)) as {
      game: { status: string; reason: string; result: null };
    };
    expect(seen.game).toMatchObject({ status: "finished", reason: "abandoned", result: null });
    expect(rating("ADA")).toBeUndefined();
    await expect(mv(GRACE, id, "d7", "d5", 2)).rejects.toThrow(/isn’t being played/);
  });

  it("won't let a game be read through another room", async () => {
    const { id } = await newGame();
    await expect(getGame(ADA, "OTHERROOM", id)).rejects.toThrow(/isn’t here/);
  });

  it("answers a poll with 'unchanged' until the game changes", async () => {
    const { id, game } = await newGame();
    expect(await getGame(GRACE, ROOM, id, game.rev)).toEqual({ unchanged: true, rev: game.rev });
    await mv(ADA, id, "e2", "e4", 0);
    const changed = (await getGame(GRACE, ROOM, id, game.rev)) as {
      game: { rev: number; ply: number };
    };
    expect(changed.game.ply).toBe(1);
    expect(changed.game.rev).toBeGreaterThan(game.rev);
  });

  it("keeps spectators out of the controls", async () => {
    const { id } = await newGame();
    await play(id, FOOLS.slice(0, 2));
    for (const action of ["resign", "abort", "offerDraw", "acceptDraw", "declineDraw"] as const)
      await expect(actOnGame(LINUS, ROOM, id, { action })).rejects.toThrow(/watching/);
  });
});

describe("rankings", () => {
  it("lists players by rating with records, hides unrated players and people who left", async () => {
    const a = await newGame();
    await play(a.id, FOOLS); // Grace beats Ada
    h.db.exec("DELETE FROM chess_games");
    const b = await createChallenge(LINUS, ROOM, { opponentId: "GRACE", color: "white" });
    await actOnGame(GRACE, ROOM, b.game.id, { action: "accept" });
    await mv(LINUS, b.game.id, "e2", "e4", 0);
    await mv(GRACE, b.game.id, "e7", "e5", 1);
    await actOnGame(GRACE, ROOM, b.game.id, { action: "resign" }); // Linus beats Grace
    const board = await leaderboard(ADA);
    expect(board.standings.map((s) => [s.userId, s.rank, s.games])).toEqual([
      ["LINUS", 1, 1],
      ["GRACE", 2, 2],
      ["ADA", 3, 1],
    ]);
    expect(board.me).toMatchObject({
      userId: "ADA",
      rank: 3,
      rating: 1180,
      losses: 1,
      provisional: true,
    });
    expect(board.people.LINUS?.name).toBe("LINUS");
    h.db.exec("UPDATE workspace_members SET status = 'removed' WHERE user_id = 'LINUS'");
    expect((await leaderboard(ADA)).standings.map((s) => s.userId)).toEqual(["GRACE", "ADA"]);
  });

  it("keeps each workspace's ratings apart", async () => {
    const { id } = await newGame();
    await play(id, FOOLS);
    expect(
      h.db
        .prepare("SELECT workspace_id FROM chess_ratings")
        .all()
        .every((r) => (r as { workspace_id: string }).workspace_id === "W"),
    ).toBe(true);
    const other = {
      user: { id: "ADA" },
      workspaceId: "ELSEWHERE",
      role: "member",
    } as unknown as Parameters<typeof leaderboard>[0];
    expect((await leaderboard(other)).standings).toEqual([]);
  });
});

describe("result lines", () => {
  const base = { status: "finished", whiteId: "A", blackId: "B" } as unknown as Parameters<
    typeof resultText
  >[0];
  it("words each ending", () => {
    expect(
      resultText({
        ...base,
        result: "1-0",
        reason: "resignation",
        whiteDelta: 12,
        blackDelta: -12,
      }),
    ).toBe("♟ <@A> beat <@B> by resignation (+12 / −12)");
    expect(
      resultText({
        ...base,
        result: "1/2-1/2",
        reason: "stalemate",
        whiteDelta: null,
        blackDelta: null,
      }),
    ).toBe("♟ <@A> and <@B> drew by stalemate");
    expect(resultText({ ...base, result: null, reason: "aborted" })).toBe(
      "♟ <@A> vs <@B> was called off",
    );
    expect(resultText({ ...base, status: "active" })).toBeNull();
  });
});

describe("storage", () => {
  it("round-trips a row to the shape the client gets", async () => {
    const { id } = await newGame();
    await mv(ADA, id, "e2", "e4", 0);
    const row = h.db.prepare("SELECT * FROM chess_games WHERE id = ?").get(id) as never;
    expect(toGame(row)).toMatchObject({
      moves: ["e4"],
      ply: 1,
      rated: true,
      whiteId: "ADA",
      blackId: "GRACE",
    });
    expect(toGame(row).fen).toContain("4P3");
  });
});
