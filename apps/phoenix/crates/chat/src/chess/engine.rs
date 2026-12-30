//! A small chess engine for looking back at games. It runs on this device, off the main thread,
//! and is never offered to someone in the middle of a game.
//!
//! The usual parts: a deepening alpha-beta search with a table of positions it has already seen,
//! captures followed until things are quiet, and the well known PeSTO tables for what a piece is
//! worth on each square.

use super::review::{Score, Scored};
use super::rules::{Board, Color, GameStatus, Move, PIECES, Piece, Square, too_little};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const MATE: i32 = 30_000;
/// Scores past this are a forced mate.
const MATING: i32 = MATE - 200;
const DEEPEST: usize = 64;
const TABLE: usize = 1 << 18;

/// How long to think about one position.
#[derive(Clone, Copy)]
pub(crate) struct Limit {
    pub depth: u8,
    pub time: Duration,
}

#[derive(Clone, Copy, PartialEq)]
enum Bound {
    Exact,
    AtLeast,
    AtMost,
}

#[derive(Clone, Copy)]
struct Seen {
    key: u64,
    best: Option<Move>,
    worth: i16,
    depth: u8,
    bound: Bound,
}

pub(crate) struct Engine<'a> {
    table: Vec<Option<Seen>>,
    killers: [[Option<Move>; 2]; DEEPEST],
    history: [[[i32; 64]; 64]; 2],
    nodes: u64,
    until: Instant,
    /// Someone doesn't want the answer any more.
    stop: &'a AtomicBool,
    out: bool,
}

impl<'a> Engine<'a> {
    pub fn new(stop: &'a AtomicBool) -> Self {
        Self {
            table: vec![None; TABLE],
            killers: [[None; 2]; DEEPEST],
            history: [[[0; 64]; 64]; 2],
            nodes: 0,
            until: Instant::now(),
            stop,
            out: false,
        }
    }

    /// Thinks about a position, telling `progress` each time it has looked a move deeper.
    pub fn think(
        &mut self,
        board: &Board,
        limit: Limit,
        mut progress: impl FnMut(Scored),
    ) -> Scored {
        if let Some(over) = over(board) {
            return over;
        }
        self.until = Instant::now() + limit.time;
        (self.out, self.nodes) = (false, 0);
        self.killers = [[None; 2]; DEEPEST];
        for side in &mut self.history {
            side.iter_mut().flatten().for_each(|worth| *worth /= 8);
        }
        let mut found = Scored { score: Score::Pawns(0), best: None, depth: 0 };
        let mut worth = 0;
        for depth in 1..=limit.depth {
            // Most scores move little from one depth to the next, so look near the last one.
            let mut margin = if depth > 4 { 40 } else { MATE };
            let (mut low, mut high) = (worth - margin, worth + margin);
            let mut best = None;
            loop {
                let now = self.search(board, depth as i32, low.max(-MATE), high.min(MATE), 0, true);
                if self.out {
                    break;
                }
                if now <= low && low > -MATE {
                    (low, margin) = (now - margin * 4, margin * 4);
                } else if now >= high && high < MATE {
                    (high, margin) = (now + margin * 4, margin * 4);
                } else {
                    worth = now;
                    best = self.table[slot(board)]
                        .filter(|seen| seen.key == board.hash())
                        .and_then(|seen| seen.best);
                    break;
                }
            }
            if self.out {
                break;
            }
            let score = for_white(worth, board.side_to_move());
            found = Scored { score, best: best.or(found.best), depth };
            progress(found);
            if worth.abs() >= MATING && depth as i32 > MATE - worth.abs() {
                break;
            }
        }
        // Even the first look can run out of time; any legal move beats none.
        if found.best.is_none() {
            found.best = super::rules::legal(board).first().copied();
        }
        found
    }

    fn search(
        &mut self,
        board: &Board,
        mut depth: i32,
        mut low: i32,
        high: i32,
        ply: usize,
        may_pass: bool,
    ) -> i32 {
        self.nodes += 1;
        if self.nodes.is_multiple_of(1024)
            && (self.stop.load(Ordering::Relaxed) || Instant::now() >= self.until)
        {
            self.out = true;
        }
        if self.out {
            return 0;
        }
        if ply > 0 && (board.halfmove_clock() >= 100 || too_little(board)) {
            return 0;
        }
        let checked = !board.checkers().is_empty();
        if checked {
            depth += 1;
        }
        if depth <= 0 || ply >= DEEPEST - 1 {
            return self.settle(board, low, high, ply);
        }
        let key = board.hash();
        let seen = self.table[slot(board)].filter(|seen| seen.key == key);
        let open = high - low > 1;
        if let Some(seen) = seen
            && !open
            && ply > 0
            && seen.depth as i32 >= depth
        {
            let worth = from_table(seen.worth as i32, ply);
            let cut = match seen.bound {
                Bound::Exact => true,
                Bound::AtLeast => worth >= high,
                Bound::AtMost => worth <= low,
            };
            if cut {
                return worth;
            }
        }
        let still = worth(board);
        if !open && !checked {
            // So far ahead that a shallow look won't change it.
            if depth <= 6 && still - 85 * depth >= high && still < MATING {
                return still;
            }
            // Ahead even after giving the other side a free move. Not with only pawns, where
            // having to move can be what loses.
            let us = board.side_to_move();
            let pawns = board.pieces(Piece::Pawn) | board.pieces(Piece::King);
            let has_more = !(board.colors(us) & !pawns).is_empty();
            if may_pass
                && depth >= 3
                && still >= high
                && has_more
                && let Some(passed) = board.null_move()
            {
                let less = 3 + depth / 4;
                let now = -self.search(&passed, depth - 1 - less, -high, 1 - high, ply + 1, false);
                if self.out {
                    return 0;
                }
                if now >= high {
                    return if now >= MATING { high } else { now };
                }
            }
        }

        let first = seen.and_then(|seen| seen.best);
        let mut moves = self.ordered(board, first, ply);
        if moves.is_empty() {
            return if checked { ply as i32 - MATE } else { 0 };
        }
        let side = board.side_to_move() as usize;
        let start = low;
        let (mut best, mut choice) = (-MATE, None);
        for at in 0..moves.len() {
            let (play, _) = next(&mut moves, at);
            let quiet = play.promotion.is_none() && board.piece_on(play.to).is_none();
            let mut after = board.clone();
            after.play_unchecked(play);
            let checks = !after.checkers().is_empty();
            // Late quiet moves near the end of a losing line won't save it.
            if quiet
                && !open
                && !checked
                && !checks
                && best > -MATING
                && ((depth <= 3 && at as i32 >= 4 + depth * depth * 2)
                    || (depth <= 5 && still + 100 + 90 * depth <= low))
            {
                continue;
            }
            let mut now;
            if at == 0 {
                now = -self.search(&after, depth - 1, -high, -low, ply + 1, true);
            } else {
                // The rest probably aren't better, so prove that cheaply first.
                let mut less = 0;
                if depth >= 3 && at >= 3 && quiet && !checked && !checks {
                    let (depth, at) = (depth as f32, at as f32);
                    less = (0.5 + depth.ln() * at.ln() / 2.2) as i32;
                    if open {
                        less -= 1;
                    }
                    less = less.clamp(0, depth as i32 - 2);
                }
                now = -self.search(&after, depth - 1 - less, -low - 1, -low, ply + 1, true);
                if now > low && less > 0 {
                    now = -self.search(&after, depth - 1, -low - 1, -low, ply + 1, true);
                }
                if now > low && now < high {
                    now = -self.search(&after, depth - 1, -high, -low, ply + 1, true);
                }
            }
            if self.out {
                return 0;
            }
            if now > best {
                (best, choice) = (now, Some(play));
            }
            low = low.max(now);
            if low >= high {
                if quiet {
                    let killers = &mut self.killers[ply];
                    if killers[0] != Some(play) {
                        *killers = [Some(play), killers[0]];
                    }
                    let known = &mut self.history[side][play.from as usize][play.to as usize];
                    *known = (*known + depth * depth).min(1 << 20);
                }
                break;
            }
        }
        let bound = match best {
            _ if best >= high => Bound::AtLeast,
            _ if best > start => Bound::Exact,
            _ => Bound::AtMost,
        };
        self.table[slot(board)] = Some(Seen {
            key,
            // A move that didn't help says little, so keep what was known.
            best: if bound == Bound::AtMost { first.or(choice) } else { choice },
            worth: to_table(best, ply) as i16,
            depth: depth.clamp(0, 255) as u8,
            bound,
        });
        best
    }

    /// Follows captures until nothing is hanging, so a trade isn't judged halfway through.
    fn settle(&mut self, board: &Board, mut low: i32, high: i32, ply: usize) -> i32 {
        self.nodes += 1;
        let checked = !board.checkers().is_empty();
        let mut best = -MATE;
        if !checked {
            best = worth(board);
            if best >= high || ply >= DEEPEST - 1 {
                return best;
            }
            low = low.max(best);
        } else if ply >= DEEPEST - 1 {
            return worth(board);
        }
        let mut moves = self.ordered(board, None, ply.min(DEEPEST - 1));
        if moves.is_empty() {
            return if checked { ply as i32 - MATE } else { 0 };
        }
        for at in 0..moves.len() {
            let (play, _) = next(&mut moves, at);
            if !checked {
                let taken = takes(board, play);
                if taken.is_none() && play.promotion != Some(Piece::Queen) {
                    // Captures come first, so the rest are quiet.
                    if play.promotion.is_none() {
                        break;
                    }
                    continue;
                }
                let gain = taken.map_or(0, |piece| VALUE[1][piece as usize]);
                if best + gain + 200 <= low && play.promotion.is_none() {
                    continue;
                }
            }
            let mut after = board.clone();
            after.play_unchecked(play);
            let now = -self.settle(&after, -high, -low, ply + 1);
            if self.out {
                return 0;
            }
            best = best.max(now);
            low = low.max(now);
            if low >= high {
                break;
            }
        }
        best
    }

    /// The moves, each with how promising it looks.
    fn ordered(&self, board: &Board, first: Option<Move>, ply: usize) -> Vec<(Move, i32)> {
        let side = board.side_to_move() as usize;
        let mut all = Vec::with_capacity(48);
        board.generate_moves(|set| {
            for play in set {
                let hope = if Some(play) == first {
                    1 << 30
                } else if let Some(taken) = takes(board, play) {
                    (1 << 28) + VALUE[0][taken as usize] * 16 - VALUE[0][set.piece as usize]
                } else if play.promotion.is_some() {
                    (1 << 27) + play.promotion.map_or(0, |piece| VALUE[0][piece as usize])
                } else if self.killers[ply][0] == Some(play) {
                    1 << 26
                } else if self.killers[ply][1] == Some(play) {
                    1 << 25
                } else {
                    self.history[side][play.from as usize][play.to as usize]
                };
                all.push((play, hope));
            }
            false
        });
        all
    }
}

fn slot(board: &Board) -> usize {
    board.hash() as usize & (TABLE - 1)
}

/// Brings the most promising of the moves left to `at`.
fn next(moves: &mut [(Move, i32)], at: usize) -> (Move, i32) {
    let mut best = at;
    for other in at + 1..moves.len() {
        if moves[other].1 > moves[best].1 {
            best = other;
        }
    }
    moves.swap(at, best);
    moves[at]
}

fn takes(board: &Board, play: Move) -> Option<Piece> {
    let them = !board.side_to_move();
    if board.color_on(play.to) == Some(them) {
        return board.piece_on(play.to);
    }
    let aside = play.from.file() != play.to.file();
    (aside && board.piece_on(play.from) == Some(Piece::Pawn)).then_some(Piece::Pawn)
}

/// Mates are counted from the position they're found in, but kept as counted from this one.
fn to_table(worth: i32, ply: usize) -> i32 {
    match worth {
        MATING.. => worth + ply as i32,
        ..=-29_800 => worth - ply as i32,
        _ => worth,
    }
}

fn from_table(worth: i32, ply: usize) -> i32 {
    match worth {
        MATING.. => worth - ply as i32,
        ..=-29_800 => worth + ply as i32,
        _ => worth,
    }
}

fn for_white(worth: i32, side: Color) -> Score {
    let sign = if side == Color::White { 1 } else { -1 };
    if worth.abs() >= MATING {
        let moves = (MATE - worth.abs() + 1) / 2;
        return Score::Mate(sign * worth.signum() * moves.max(1));
    }
    Score::Pawns(sign * worth)
}

/// The score of a finished position, which needs no thought.
fn over(board: &Board) -> Option<Scored> {
    let score = match board.status() {
        GameStatus::Won => Score::Won(!board.side_to_move()),
        GameStatus::Drawn => Score::Pawns(0),
        GameStatus::Ongoing if too_little(board) => Score::Pawns(0),
        GameStatus::Ongoing => return None,
    };
    Some(Scored { score, best: None, depth: 0 })
}

/// What a position is worth to the side to move, without looking ahead.
fn worth(board: &Board) -> i32 {
    let mut early = 0;
    let mut late = 0;
    let mut phase = 0;
    for (color, sign) in [(Color::White, 1), (Color::Black, -1)] {
        for piece in PIECES {
            let kind = piece as usize;
            for square in board.colored_pieces(color, piece) {
                let at = place(square, color);
                early += sign * (VALUE[0][kind] + EARLY[kind][at] as i32);
                late += sign * (VALUE[1][kind] + LATE[kind][at] as i32);
                phase += PHASE[kind];
            }
        }
        if board.colored_pieces(color, Piece::Bishop).len() >= 2 {
            early += sign * 25;
            late += sign * 45;
        }
    }
    let phase = phase.min(24);
    let worth = (early * phase + late * (24 - phase)) / 24;
    // Whoever is to move has a little in hand.
    worth * if board.side_to_move() == Color::White { 1 } else { -1 } + 10
}

/// A square's place in the tables, which are written as White sees the board.
fn place(square: Square, color: Color) -> usize {
    let square = square as usize;
    if color == Color::White { square ^ 56 } else { square }
}

const PHASE: [i32; 6] = [0, 1, 1, 2, 4, 0];
const VALUE: [[i32; 6]; 2] = [[82, 337, 365, 477, 1025, 0], [94, 281, 297, 512, 936, 0]];

#[rustfmt::skip]
const EARLY: [[i16; 64]; 6] = [
    [
           0,    0,    0,    0,    0,    0,    0,    0,
          98,  134,   61,   95,   68,  126,   34,  -11,
          -6,    7,   26,   31,   65,   56,   25,  -20,
         -14,   13,    6,   21,   23,   12,   17,  -23,
         -27,   -2,   -5,   12,   17,    6,   10,  -25,
         -26,   -4,   -4,  -10,    3,    3,   33,  -12,
         -35,   -1,  -20,  -23,  -15,   24,   38,  -22,
           0,    0,    0,    0,    0,    0,    0,    0,
    ],
    [
        -167,  -89,  -34,  -49,   61,  -97,  -15, -107,
         -73,  -41,   72,   36,   23,   62,    7,  -17,
         -47,   60,   37,   65,   84,  129,   73,   44,
          -9,   17,   19,   53,   37,   69,   18,   22,
         -13,    4,   16,   13,   28,   19,   21,   -8,
         -23,   -9,   12,   10,   19,   17,   25,  -16,
         -29,  -53,  -12,   -3,   -1,   18,  -14,  -19,
        -105,  -21,  -58,  -33,  -17,  -28,  -19,  -23,
    ],
    [
         -29,    4,  -82,  -37,  -25,  -42,    7,   -8,
         -26,   16,  -18,  -13,   30,   59,   18,  -47,
         -16,   37,   43,   40,   35,   50,   37,   -2,
          -4,    5,   19,   50,   37,   37,    7,   -2,
          -6,   13,   13,   26,   34,   12,   10,    4,
           0,   15,   15,   15,   14,   27,   18,   10,
           4,   15,   16,    0,    7,   21,   33,    1,
         -33,   -3,  -14,  -21,  -13,  -12,  -39,  -21,
    ],
    [
          32,   42,   32,   51,   63,    9,   31,   43,
          27,   32,   58,   62,   80,   67,   26,   44,
          -5,   19,   26,   36,   17,   45,   61,   16,
         -24,  -11,    7,   26,   24,   35,   -8,  -20,
         -36,  -26,  -12,   -1,    9,   -7,    6,  -23,
         -45,  -25,  -16,  -17,    3,    0,   -5,  -33,
         -44,  -16,  -20,   -9,   -1,   11,   -6,  -71,
         -19,  -13,    1,   17,   16,    7,  -37,  -26,
    ],
    [
         -28,    0,   29,   12,   59,   44,   43,   45,
         -24,  -39,   -5,    1,  -16,   57,   28,   54,
         -13,  -17,    7,    8,   29,   56,   47,   57,
         -27,  -27,  -16,  -16,   -1,   17,   -2,    1,
          -9,  -26,   -9,  -10,   -2,   -4,    3,   -3,
         -14,    2,  -11,   -2,   -5,    2,   14,    5,
         -35,   -8,   11,    2,    8,   15,   -3,    1,
          -1,  -18,   -9,   10,  -15,  -25,  -31,  -50,
    ],
    [
         -65,   23,   16,  -15,  -56,  -34,    2,   13,
          29,   -1,  -20,   -7,   -8,   -4,  -38,  -29,
          -9,   24,    2,  -16,  -20,    6,   22,  -22,
         -17,  -20,  -12,  -27,  -30,  -25,  -14,  -36,
         -49,   -1,  -27,  -39,  -46,  -44,  -33,  -51,
         -14,  -14,  -22,  -46,  -44,  -30,  -15,  -27,
           1,    7,   -8,  -64,  -43,  -16,    9,    8,
         -15,   36,   12,  -54,    8,  -28,   24,   14,
    ],
];

#[rustfmt::skip]
const LATE: [[i16; 64]; 6] = [
    [
           0,    0,    0,    0,    0,    0,    0,    0,
         178,  173,  158,  134,  147,  132,  165,  187,
          94,  100,   85,   67,   56,   53,   82,   84,
          32,   24,   13,    5,   -2,    4,   17,   17,
          13,    9,   -3,   -7,   -7,   -8,    3,   -1,
           4,    7,   -6,    1,    0,   -5,   -1,   -8,
          13,    8,    8,   10,   13,    0,    2,   -7,
           0,    0,    0,    0,    0,    0,    0,    0,
    ],
    [
         -58,  -38,  -13,  -28,  -31,  -27,  -63,  -99,
         -25,   -8,  -25,   -2,   -9,  -25,  -24,  -52,
         -24,  -20,   10,    9,   -1,   -9,  -19,  -41,
         -17,    3,   22,   22,   22,   11,    8,  -18,
         -18,   -6,   16,   25,   16,   17,    4,  -18,
         -23,   -3,   -1,   15,   10,   -3,  -20,  -22,
         -42,  -20,  -10,   -5,   -2,  -20,  -23,  -44,
         -29,  -51,  -23,  -15,  -22,  -18,  -50,  -64,
    ],
    [
         -14,  -21,  -11,   -8,   -7,   -9,  -17,  -24,
          -8,   -4,    7,  -12,   -3,  -13,   -4,  -14,
           2,   -8,    0,   -1,   -2,    6,    0,    4,
          -3,    9,   12,    9,   14,   10,    3,    2,
          -6,    3,   13,   19,    7,   10,   -3,   -9,
         -12,   -3,    8,   10,   13,    3,   -7,  -15,
         -14,  -18,   -7,   -1,    4,   -9,  -15,  -27,
         -23,   -9,  -23,   -5,   -9,  -16,   -5,  -17,
    ],
    [
          13,   10,   18,   15,   12,   12,    8,    5,
          11,   13,   13,   11,   -3,    3,    8,    3,
           7,    7,    7,    5,    4,   -3,   -5,   -3,
           4,    3,   13,    1,    2,    1,   -1,    2,
           3,    5,    8,    4,   -5,   -6,   -8,  -11,
          -4,    0,   -5,   -1,   -7,  -12,   -8,  -16,
          -6,   -6,    0,    2,   -9,   -9,  -11,   -3,
          -9,    2,    3,   -1,   -5,  -13,    4,  -20,
    ],
    [
          -9,   22,   22,   27,   27,   19,   10,   20,
         -17,   20,   32,   41,   58,   25,   30,    0,
         -20,    6,    9,   49,   47,   35,   19,    9,
           3,   22,   24,   45,   57,   40,   57,   36,
         -18,   28,   19,   47,   31,   34,   39,   23,
         -16,  -27,   15,    6,    9,   17,   10,    5,
         -22,  -23,  -30,  -16,  -16,  -23,  -36,  -32,
         -33,  -28,  -22,  -43,   -5,  -32,  -20,  -41,
    ],
    [
         -74,  -35,  -18,  -18,  -11,   15,    4,  -17,
         -12,   17,   14,   17,   17,   38,   23,   11,
          10,   17,   23,   15,   20,   45,   44,   13,
          -8,   22,   24,   27,   26,   33,   26,    3,
         -18,   -4,   21,   24,   27,   23,    9,  -11,
         -19,   -3,   11,   21,   23,   16,    7,   -9,
         -27,  -11,    4,   13,   14,    4,   -5,  -17,
         -53,  -34,  -21,  -11,  -28,  -14,  -24,  -43,
    ],
];

#[cfg(test)]
mod tests {
    use super::super::rules::board;
    use super::*;

    fn think(fen: &str, depth: u8) -> Scored {
        let stop = AtomicBool::new(false);
        let limit = Limit { depth, time: Duration::from_secs(20) };
        Engine::new(&stop).think(&board(fen).unwrap(), limit, |_| {})
    }

    fn best(found: &Scored) -> String {
        found.best.unwrap().to_string()
    }

    #[test]
    fn sees_mates() {
        let back_rank = think("6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 1", 4);
        assert_eq!((back_rank.score, best(&back_rank).as_str()), (Score::Mate(1), "e1e8"));
        // Two rooks walk the king off the board, and Black is the one being mated here too.
        let ladder = think("7k/8/8/8/8/8/R7/1R5K w - - 0 1", 6);
        assert_eq!(ladder.score, Score::Mate(2));
        let black = think("k3r3/8/8/8/8/8/5PPP/6K1 b - - 0 1", 4);
        assert_eq!(black.score, Score::Mate(-1));
        assert_eq!(think("R5k1/5ppp/8/8/8/8/8/K7 b - - 0 1", 4).score, Score::Won(Color::White));
        assert_eq!(think("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", 4).score, Score::Pawns(0));
    }

    #[test]
    fn finds_tactics() {
        // The queen on d5 is there for the taking.
        assert_eq!(best(&think("4k3/8/8/3q4/8/2N5/8/4K3 w - - 0 1", 5)), "c3d5");
        // A knight fork of king and queen.
        assert_eq!(best(&think("q3k3/8/8/1N6/8/8/8/4K3 w - - 0 1", 5)), "b5c7");
        // Bobby Fischer's 21...Bxe5 kind of thing is beyond a unit test; this one is a classic
        // smothered mate in two: Qg8+ Rxg8, Nf7#.
        let smothered = think("5r1k/6pp/7N/8/8/1Q6/8/6K1 w - - 0 1", 5);
        assert_eq!((smothered.score, best(&smothered).as_str()), (Score::Mate(2), "b3g8"));
    }

    #[test]
    fn starts_level() {
        let Score::Pawns(worth) =
            think("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 8).score
        else {
            panic!("no mate from the start");
        };
        assert!(worth.abs() < 80, "{worth}");
    }

    #[test]
    fn both_sides_are_the_same() {
        let white = board("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3");
        let black = board("rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 2 3");
        assert_eq!(worth(&white.unwrap()), worth(&black.unwrap()));
    }
}
