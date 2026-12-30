//! What the app needs of the rules: where a piece may go, how a game got here, and what its
//! clocks say. The server has the last word on every move.

use cozy_chess::util::{display_san_move, parse_san_move, parse_uci_move};
pub(crate) use cozy_chess::{Board, Color, File, GameStatus, Move, Piece, Rank, Square};
use phoenix_model::{ChessClock, ClockKind};
use std::sync::Arc;

pub(crate) const PIECES: [Piece; 6] =
    [Piece::Pawn, Piece::Knight, Piece::Bishop, Piece::Rook, Piece::Queen, Piece::King];

pub(crate) fn board(fen: &str) -> Option<Board> {
    Board::from_fen(fen, false).ok()
}

/// The two squares a move is drawn between. Castling is the king's two steps, not its rook.
pub(crate) fn squares(board: &Board, play: Move) -> (Square, Square) {
    let own = board.colors(board.side_to_move());
    if board.piece_on(play.from) != Some(Piece::King) || !own.has(play.to) {
        return (play.from, play.to);
    }
    let file = if play.to.file() > play.from.file() { File::G } else { File::C };
    (play.from, Square::new(file, play.from.rank()))
}

pub(crate) fn legal(board: &Board) -> Vec<Move> {
    let mut all = Vec::with_capacity(48);
    board.generate_moves(|moves| {
        all.extend(moves);
        false
    });
    all
}

/// Only two kings, or a king and one light piece against a king, or bishops that never meet.
pub(crate) fn too_little(board: &Board) -> bool {
    let heavy = board.pieces(Piece::Pawn) | board.pieces(Piece::Rook) | board.pieces(Piece::Queen);
    if !heavy.is_empty() {
        return false;
    }
    let (knights, bishops) = (board.pieces(Piece::Knight), board.pieces(Piece::Bishop));
    if knights.len() + bishops.len() <= 1 {
        return true;
    }
    let shade = |square: Square| (square.file() as u8 + square.rank() as u8) % 2;
    let mut shades = bishops.iter().map(shade);
    let first = shades.next();
    knights.is_empty() && shades.all(|other| Some(other) == first)
}

/// Whether the side to move has been mated.
pub(crate) fn mated(board: &Board) -> bool {
    board.status() == GameStatus::Won
}

/// The position after some of a game's moves, and the move that led there.
#[derive(Clone, Debug)]
pub(crate) struct Frame {
    pub board: Board,
    pub last: Option<(Square, Square)>,
}

/// Every position of a game: `[n]` is after `n` moves. A move that can't be read ends it early.
pub(crate) fn timeline(moves: &[Arc<str>]) -> Vec<Frame> {
    let mut board = Board::default();
    let mut frames = vec![Frame { board: board.clone(), last: None }];
    for san in moves {
        let Ok(play) = parse_san_move(&board, san) else {
            break;
        };
        let last = Some(squares(&board, play));
        board.play_unchecked(play);
        frames.push(Frame { board: board.clone(), last });
    }
    frames
}

/// The position after moving from one square to another, if that's allowed.
pub(crate) fn play(
    board: &Board,
    from: Square,
    to: Square,
    promotion: Option<Piece>,
) -> Option<Board> {
    let mut play = Move { from, to, promotion };
    if let Ok(read) = parse_uci_move(board, &play.to_string()) {
        play = read;
    }
    let mut after = board.clone();
    after.try_play(play).ok()?;
    Some(after)
}

pub(crate) fn san(board: &Board, play: Move) -> String {
    display_san_move(board, play).to_string()
}

pub(crate) fn letter(piece: Piece) -> &'static str {
    match piece {
        Piece::Pawn => "p",
        Piece::Knight => "n",
        Piece::Bishop => "b",
        Piece::Rook => "r",
        Piece::Queen => "q",
        Piece::King => "k",
    }
}

pub(crate) fn piece_name(piece: Piece) -> &'static str {
    match piece {
        Piece::Pawn => "pawn",
        Piece::Knight => "knight",
        Piece::Bishop => "bishop",
        Piece::Rook => "rook",
        Piece::Queen => "queen",
        Piece::King => "king",
    }
}

/// What a side has taken, read off the board, and how far ahead it is in material.
pub(crate) fn captured(board: &Board, by: Color) -> (Vec<Piece>, i32) {
    let worth =
        [(Piece::Queen, 1, 9), (Piece::Rook, 2, 5), (Piece::Bishop, 2, 3), (Piece::Knight, 2, 3)];
    let worth = worth.into_iter().chain([(Piece::Pawn, 8, 1)]);
    let (mut taken, mut lead) = (Vec::new(), 0);
    for (piece, start, value) in worth {
        let has = |side| board.colored_pieces(side, piece).len() as i32;
        lead += value * (has(by) - has(!by));
        taken.extend((has(!by)..start).map(|_| piece));
    }
    (taken, lead)
}

/// "9." before White's move, "9…" before Black's.
pub(crate) fn move_number(ply: usize) -> String {
    format!("{}{}", ply.div_ceil(2), if ply % 2 == 1 { "." } else { "…" })
}

/// A game in the format other chess programs read.
pub(crate) fn pgn(
    moves: &[Arc<str>],
    white: &str,
    black: &str,
    result: Option<&str>,
    day: &str,
) -> String {
    let result = result.unwrap_or("*");
    let day = day.get(..10).unwrap_or(day).replace('-', ".");
    let name = |name: &str| name.replace('\\', "\\\\").replace('"', "\\\"");
    let mut text = format!(
        "[Event \"Easel Chat\"]\n[Site \"Easel\"]\n[Date \"{day}\"]\n[White \"{}\"]\n[Black \
         \"{}\"]\n[Result \"{result}\"]\n\n",
        name(white),
        name(black),
    );
    for (at, san) in moves.iter().enumerate() {
        if at % 2 == 0 {
            text += &format!("{}. ", at / 2 + 1);
        }
        text += &format!("{san} ");
    }
    text + result
}

// ----- Clocks ----------------------------------------------------------------------------------------

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

/// The clocks a game can have: the server's name for it, the words for it, and what's on it.
pub(crate) const CLOCKS: [(&str, &str, Option<(ClockKind, i64, i64)>); 7] = [
    ("none", "No clock", None),
    ("10+0", "Rapid · 10 minutes", Some((ClockKind::Fischer, 10 * MINUTE, 0))),
    ("15+10", "Rapid · 15 minutes + 10 s", Some((ClockKind::Fischer, 15 * MINUTE, 10_000))),
    ("30+0", "Classical · 30 minutes", Some((ClockKind::Fischer, 30 * MINUTE, 0))),
    ("1d", "Daily · 1 day per move", Some((ClockKind::Daily, DAY, 0))),
    ("3d", "Daily · 3 days per move", Some((ClockKind::Daily, 3 * DAY, 0))),
    ("7d", "Daily · 7 days per move", Some((ClockKind::Daily, 7 * DAY, 0))),
];

/// A clock's name and words.
pub(crate) fn clock_of(clock: Option<&ChessClock>) -> (&'static str, &'static str) {
    let same = |(_, _, on): &&(&str, &str, Option<(ClockKind, i64, i64)>)| {
        on.zip(clock).is_some_and(|((kind, base, more), clock)| {
            kind == clock.kind && base == clock.base_ms && more == clock.inc_ms
        })
    };
    let (id, words, _) = CLOCKS.iter().find(same).unwrap_or(&CLOCKS[0]);
    (id, words)
}

/// "9:41", "0:07.4" under ten seconds, "2d 4h", "5h 12m".
pub(crate) fn clock_words(ms: i64) -> String {
    let left = ms.max(0);
    let two = |big: i64, one: &str, small: i64, two: &str| match small {
        0 => format!("{big}{one}"),
        small => format!("{big}{one} {small}{two}"),
    };
    match left {
        DAY.. => two(left / DAY, "d", left % DAY / HOUR, "h"),
        HOUR.. => two(left / HOUR, "h", left % HOUR / MINUTE, "m"),
        10_000.. => format!("{}:{:02}", left / MINUTE, left % MINUTE / 1000),
        _ => format!("0:{:02}.{}", left / 1000, left % 1000 / 100),
    }
}

pub(crate) fn is_low(clock: &ChessClock, ms: i64) -> bool {
    match clock.kind {
        ClockKind::Fischer => ms < 30_000,
        ClockKind::Daily => ms < HOUR,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn moves(text: &str) -> Vec<Arc<str>> {
        text.split_whitespace().map(Arc::from).collect()
    }

    #[test]
    fn follows_a_game() {
        let frames = timeline(&moves("e4 e5 Nf3 Nc6 Bb5 a6 O-O"));
        assert_eq!(frames.len(), 8);
        assert_eq!(frames[7].last, Some((Square::E1, Square::G1)));
        assert_eq!(frames[7].board.piece_on(Square::F1), Some(Piece::Rook));
        // It stops at what it can't read.
        assert_eq!(timeline(&moves("e4 Qh5")).len(), 2);
    }

    #[test]
    fn plays_and_names_moves() {
        let frames = timeline(&moves("e4 e5 Nf3 Nc6 Bb5 a6"));
        let castled = play(&frames[6].board, Square::E1, Square::G1, None).unwrap();
        assert_eq!(castled.piece_on(Square::G1), Some(Piece::King));
        assert!(play(&frames[6].board, Square::E1, Square::E3, None).is_none());
        let board = board("8/4P2k/8/8/8/8/8/K7 w - - 0 1").unwrap();
        let queen = Move { from: Square::E7, to: Square::E8, promotion: Some(Piece::Queen) };
        assert_eq!(san(&board, queen), "e8=Q");
    }

    #[test]
    fn knows_the_end() {
        let frames = timeline(&moves("f3 e5 g4 Qh4#"));
        assert!(mated(&frames[4].board));
        assert!(!mated(&frames[3].board));
        assert!(too_little(&board("8/6k1/8/8/8/8/8/KB6 w - - 0 1").unwrap()));
        assert!(!too_little(&board("8/7k/8/8/8/8/P7/K7 w - - 0 1").unwrap()));
    }

    #[test]
    fn counts_what_was_taken() {
        let frames = timeline(&moves("e4 d5 exd5 Qxd5 Nc3 Qxg2 Bxg2"));
        let (white, lead) = captured(&frames[7].board, Color::White);
        assert_eq!((white, lead), (vec![Piece::Queen, Piece::Pawn], 8));
        assert_eq!(captured(&frames[7].board, Color::Black).0, vec![Piece::Pawn; 2]);
    }

    #[test]
    fn reads_clocks() {
        assert_eq!(clock_words(9 * MINUTE + 41_000), "9:41");
        assert_eq!(clock_words(7_450), "0:07.4");
        assert_eq!(clock_words(2 * DAY + 4 * HOUR), "2d 4h");
        assert_eq!(clock_words(5 * HOUR + 12 * MINUTE), "5h 12m");
        assert_eq!(clock_words(-5), "0:00.0");
        let clock = ChessClock { kind: ClockKind::Daily, base_ms: 3 * DAY, inc_ms: 0 };
        assert_eq!(clock_of(Some(&clock)).0, "3d");
        assert_eq!(clock_of(None).0, "none");
    }

    #[test]
    fn writes_a_game() {
        let text = pgn(&moves("e4 e5 Nf3"), "A \"B\"", "C", Some("1-0"), "2026-12-29T10:00:00Z");
        assert!(text.contains("[White \"A \\\"B\\\"\"]"));
        assert!(text.contains("[Date \"2026.12.29\"]"));
        assert!(text.ends_with("1. e4 e5 2. Nf3 1-0"));
    }
}
