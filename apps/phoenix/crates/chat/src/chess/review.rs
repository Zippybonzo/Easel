//! Looking back at a game: what each position was worth, how good each move was, and how
//! accurate each side played. Scores are always from White's side.

use super::rules::{Color, Move, Square};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Score {
    /// Hundredths of a pawn.
    Pawns(i32),
    /// Mate in this many moves, below zero when Black gives it.
    Mate(i32),
    /// The game is over, and this side won.
    Won(Color),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Grade {
    Best,
    Excellent,
    Good,
    Inaccuracy,
    Mistake,
    Blunder,
}

impl Grade {
    pub fn label(self) -> &'static str {
        match self {
            Self::Best => "Best",
            Self::Excellent => "Excellent",
            Self::Good => "Good",
            Self::Inaccuracy => "Inaccuracy",
            Self::Mistake => "Mistake",
            Self::Blunder => "Blunder",
        }
    }

    /// What chess notation writes after a move like this.
    pub fn mark(self) -> &'static str {
        match self {
            Self::Best | Self::Excellent | Self::Good => "",
            Self::Inaccuracy => "?!",
            Self::Mistake => "?",
            Self::Blunder => "??",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Scored {
    pub score: Score,
    /// The engine's choice here.
    pub best: Option<Move>,
    pub depth: u8,
}

impl Score {
    /// White's chance of winning, 0 to 100. Lichess's curve, which matches how people play.
    pub fn chance(self) -> f32 {
        match self {
            Self::Won(side) => {
                if side == Color::White {
                    100.
                } else {
                    0.
                }
            }
            Self::Mate(moves) => {
                if moves > 0 {
                    100.
                } else {
                    0.
                }
            }
            Self::Pawns(worth) => {
                let worth = worth.clamp(-1000, 1000) as f32;
                50. + 50. * (2. / (1. + (-0.00368208 * worth).exp()) - 1.)
            }
        }
    }

    pub fn white_ahead(self) -> bool {
        match self {
            Self::Won(side) => side == Color::White,
            Self::Mate(moves) => moves > 0,
            Self::Pawns(worth) => worth >= 0,
        }
    }

    /// "+1.4", "−0.3", "M3", "−M2" or "1-0".
    pub fn words(self) -> String {
        match self {
            Self::Won(Color::White) => "1-0".into(),
            Self::Won(Color::Black) => "0-1".into(),
            Self::Mate(moves) => format!("{}M{}", if moves < 0 { "−" } else { "" }, moves.abs()),
            Self::Pawns(worth) => {
                let pawns = worth.abs() as f32 / 100.;
                let text =
                    if pawns >= 9.95 { format!("{pawns:.0}") } else { format!("{pawns:.1}") };
                match text.as_str() {
                    "0.0" => text,
                    _ => format!("{}{text}", if worth < 0 { "−" } else { "+" }),
                }
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct MoveReview {
    /// How many moves had been made once this one was.
    pub ply: usize,
    pub side: Color,
    pub grade: Grade,
    /// The winning chances it gave away.
    pub loss: f32,
    /// What would have been better.
    pub better: Option<Move>,
}

#[derive(Clone, Debug)]
pub(crate) struct Review {
    pub scored: Vec<Scored>,
    pub moves: Vec<MoveReview>,
    accuracy: [f32; 2],
}

fn grade(loss: f32, best: bool) -> Grade {
    match loss {
        _ if best => Grade::Best,
        ..2. => Grade::Excellent,
        ..5. => Grade::Good,
        ..10. => Grade::Inaccuracy,
        ..20. => Grade::Mistake,
        _ => Grade::Blunder,
    }
}

impl Review {
    /// `scored[n]` is the position after `n` moves, and `played[n]` the move made from it.
    pub fn new(scored: Vec<Scored>, played: &[(Square, Square)]) -> Self {
        let mut moves = Vec::with_capacity(played.len());
        let (mut sums, mut counts) = ([0.; 2], [0; 2]);
        for (at, (pair, &(from, to))) in scored.windows(2).zip(played).enumerate() {
            let side = if at % 2 == 0 { Color::White } else { Color::Black };
            // Castling is written as the king taking its own rook, so the start is enough to
            // tell with the direction.
            let castles = |best: Move| {
                best.from == from
                    && best.to.rank() == to.rank()
                    && from.file() as i8 == 4
                    && (to.file() as i8 - from.file() as i8).abs() == 2
                    && (best.to.file() as i8 > 4) == (to.file() as i8 > 4)
            };
            let best = pair[0]
                .best
                .is_some_and(|best| (best.from, best.to) == (from, to) || castles(best));
            let fell = pair[0].score.chance() - pair[1].score.chance();
            let loss =
                if best { 0. } else { (if side == Color::White { fell } else { -fell }).max(0.) };
            sums[side as usize] += accuracy(loss);
            counts[side as usize] += 1;
            moves.push(MoveReview {
                ply: at + 1,
                side,
                grade: grade(loss, best),
                loss,
                better: pair[0].best.filter(|_| !best),
            });
        }
        let accuracy = [0, 1].map(|side| match counts[side] {
            0 => 100.,
            count => sums[side] / count as f32,
        });
        Self { scored, moves, accuracy }
    }

    pub fn accuracy(&self, side: Color) -> f32 {
        self.accuracy[side as usize]
    }

    pub fn count(&self, side: Color, grade: Grade) -> usize {
        self.moves.iter().filter(|play| play.side == side && play.grade == grade).count()
    }

    /// Where the game turned: the worst few moves, in the order they were made.
    pub fn moments(&self, most: usize) -> Vec<MoveReview> {
        let bad = |play: &&MoveReview| play.grade >= Grade::Mistake;
        let mut worst: Vec<_> = self.moves.iter().filter(bad).copied().collect();
        worst.sort_by(|a, b| b.loss.total_cmp(&a.loss));
        worst.truncate(most);
        worst.sort_by_key(|play| play.ply);
        worst
    }
}

/// How accurate one move was, from the chances it gave away.
fn accuracy(loss: f32) -> f32 {
    (103.1668 * (-0.04354 * loss).exp() - 3.1669 + 1.).clamp(0., 100.)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(worth: i32, best: Option<(Square, Square)>) -> Scored {
        let best = best.map(|(from, to)| Move { from, to, promotion: None });
        Scored { score: Score::Pawns(worth), best, depth: 8 }
    }

    #[test]
    fn writes_scores() {
        let words = |score: Score| score.words();
        assert_eq!(words(Score::Pawns(140)), "+1.4");
        assert_eq!(words(Score::Pawns(-31)), "−0.3");
        assert_eq!(words(Score::Pawns(-3)), "0.0");
        assert_eq!(words(Score::Pawns(1234)), "+12");
        assert_eq!(words(Score::Mate(-2)), "−M2");
        assert_eq!(words(Score::Won(Color::Black)), "0-1");
    }

    #[test]
    fn grades_moves() {
        let played = [(Square::E2, Square::E4), (Square::E7, Square::E5), (Square::E1, Square::G1)];
        let scored = vec![
            at(20, Some(played[0])),
            at(20, Some((Square::C7, Square::C5))),
            // Black gave away three pawns.
            at(320, Some((Square::E1, Square::H1))),
            at(320, None),
        ];
        let review = Review::new(scored, &played);
        let grades: Vec<_> = review.moves.iter().map(|play| play.grade).collect();
        assert_eq!(grades, [Grade::Best, Grade::Blunder, Grade::Best]);
        assert_eq!(review.accuracy(Color::White), 100.);
        assert!(review.accuracy(Color::Black) < 40.);
        assert_eq!(review.moments(5).len(), 1);
        assert_eq!(review.count(Color::Black, Grade::Blunder), 1);
    }
}
