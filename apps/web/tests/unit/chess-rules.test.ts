import { lastMoveOf, outcomeOf, play, replay, toPgn, turnOfPly } from "@/lib/chess/rules";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

/** Plays "e2e4"-style moves from the start, failing the test if any is refused. */
function game(...coords: string[]) {
  const moves: string[] = [];
  let last: ReturnType<typeof play> | null = null;
  for (const c of coords) {
    last = play(moves, { from: c.slice(0, 2), to: c.slice(2, 4), promotion: c[4] });
    if (!last.ok) throw new Error(`${c} refused: ${last.error}`);
    moves.push(last.san);
  }
  return { moves, last: last! };
}

const perft = (chess: Chess, depth: number): number => {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of chess.moves({ verbose: true })) {
    chess.move(m);
    n += perft(chess, depth - 1);
    chess.undo();
  }
  return n;
};

describe("move generation", () => {
  it("matches the published perft counts", () => {
    // https://www.chessprogramming.org/Perft_Results
    expect(perft(new Chess(), 1)).toBe(20);
    expect(perft(new Chess(), 2)).toBe(400);
    expect(perft(new Chess(), 3)).toBe(8902);
    const kiwipete = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
    expect(perft(new Chess(kiwipete), 1)).toBe(48);
    expect(perft(new Chess(kiwipete), 2)).toBe(2039);
    const endgame = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
    expect(perft(new Chess(endgame), 3)).toBe(2812);
  });
});

describe("play", () => {
  it("accepts legal moves and refuses illegal ones", () => {
    expect(play([], { from: "e2", to: "e4" }).ok).toBe(true);
    expect(play([], { from: "e2", to: "e5" })).toEqual({
      ok: false,
      error: "That move isn’t legal",
    });
    expect(play([], { from: "e7", to: "e5" }).ok).toBe(false); // not black's turn
    expect(play([], { from: "a1", to: "a3" }).ok).toBe(false); // through its own pawn
    expect(play([], { from: "e9", to: "e4" }).ok).toBe(false);
    expect(play([], { from: "E2", to: "E4" }).ok).toBe(false);
    expect(play([], { from: "e2", to: "e4", promotion: "z" }).ok).toBe(false);
  });

  it("refuses a move that leaves your king in check (a pinned piece)", () => {
    // ...Nbd7 blocks Bb5+ and is now pinned to its king: moving it would expose the king.
    const { moves } = game("e2e4", "d7d5", "g1f3", "g8f6", "f1b5", "b8d7", "a2a3");
    expect(play(moves, { from: "d7", to: "b6" })).toEqual({
      ok: false,
      error: "That move isn’t legal",
    });
    expect(play(moves, { from: "d7", to: "b8" }).ok).toBe(false);
    // The king can't walk into check either.
    expect(play(moves, { from: "e8", to: "d7" }).ok).toBe(false);
    // But a legal reply is fine.
    expect(play(moves, { from: "c7", to: "c6" }).ok).toBe(true);
  });

  it("recognises checkmate (fool's mate) for black", () => {
    const { last } = game("f2f3", "e7e5", "g2g4", "d8h4");
    expect(last.ok && last.outcome).toEqual({ over: true, result: "0-1", reason: "checkmate" });
  });

  it("recognises checkmate (scholar's mate) for white", () => {
    const { last } = game("e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7");
    expect(last.ok && last.outcome).toEqual({ over: true, result: "1-0", reason: "checkmate" });
  });

  it("recognises stalemate", () => {
    const chess = new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(outcomeOf(chess)).toEqual({ over: true, result: "1/2-1/2", reason: "stalemate" });
  });

  it("recognises insufficient material", () => {
    expect(outcomeOf(new Chess("8/8/8/4k3/8/3K4/8/8 w - - 0 1"))).toEqual({
      over: true,
      result: "1/2-1/2",
      reason: "insufficient",
    });
    expect(outcomeOf(new Chess("8/8/8/4k3/8/3KB3/8/8 w - - 0 1"))).toMatchObject({
      reason: "insufficient",
    });
    expect(outcomeOf(new Chess("8/8/8/4k3/8/3KR3/8/8 w - - 0 1"))).toEqual({ over: false });
  });

  it("draws on threefold repetition", () => {
    const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    const { last, moves } = game(...shuffle, ...shuffle);
    expect(moves.length).toBe(8);
    expect(last.ok && last.outcome).toEqual({
      over: true,
      result: "1/2-1/2",
      reason: "repetition",
    });
    // After one shuffle the position has occurred twice: still going.
    const once = game(...shuffle);
    expect(once.last.ok && once.last.outcome).toEqual({ over: false });
  });

  it("draws by the fifty-move rule", () => {
    const chess = new Chess("4k3/8/8/8/8/8/8/R3K3 w - - 99 80");
    expect(outcomeOf(chess)).toEqual({ over: false });
    const fifty = new Chess("4k3/8/8/8/8/8/8/R3K3 w - - 100 80");
    expect(outcomeOf(fifty)).toEqual({ over: true, result: "1/2-1/2", reason: "fifty-move" });
  });

  it("handles castling, en passant and promotion", () => {
    const castle = game("e2e4", "e7e5", "g1f3", "g8f6", "f1e2", "f8e7", "e1g1");
    expect(castle.moves.at(-1)).toBe("O-O");
    const ep = game("e2e4", "a7a6", "e4e5", "d7d5", "e5d6");
    expect(ep.moves.at(-1)).toBe("exd6");
    // Promotion needs the piece named; without one chess.js refuses.
    const setup = ["a2a4", "b7b5", "a4b5", "a7a6", "b5a6", "c8b7", "a6b7", "g8f6", "b7a8q"];
    const promoted = game(...setup);
    expect(promoted.moves.at(-1)).toBe("bxa8=Q");
    const noPiece = game(...setup.slice(0, 8));
    expect(play(noPiece.moves, { from: "b7", to: "a8" }).ok).toBe(false);
    expect(play(noPiece.moves, { from: "b7", to: "a8", promotion: "n" }).ok).toBe(true);
  });

  it("replays a stored record and rejects a corrupt one", () => {
    const { moves } = game("e2e4", "e7e5", "g1f3");
    expect(replay(moves).fen()).toContain("rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b");
    expect(() => replay(["e4", "e4"])).toThrow();
    expect(play(["Zz9"], { from: "e2", to: "e4" })).toEqual({
      ok: false,
      error: "This game’s record is damaged",
    });
  });

  it("knows whose turn it is and the last move", () => {
    expect(turnOfPly(0)).toBe("white");
    expect(turnOfPly(1)).toBe("black");
    expect(turnOfPly(7)).toBe("black");
    expect(lastMoveOf([])).toBeNull();
    expect(lastMoveOf(game("e2e4", "e7e5").moves)).toEqual({ from: "e7", to: "e5" });
  });

  it("writes a PGN", () => {
    const { moves } = game("e2e4", "e7e5");
    const pgn = toPgn({
      moves,
      white: "Ada",
      black: "Grace",
      result: "1-0",
      date: "2026-12-14T10:00:00Z",
    });
    expect(pgn).toContain('[White "Ada"]');
    expect(pgn).toContain('[Date "2026.12.14"]');
    expect(pgn).toContain("1. e4 e5 1-0");
  });
});
