//! A game of chess, in the message that started it: a challenge to answer, a board to play or
//! watch, a result, and a look back over it with the engine.

mod analysis;
mod board;
mod engine;
mod pieces;
mod review;
mod rules;
mod view;

pub(crate) use rules::{CLOCKS, clock_words};

use crate::rooms::{Rooms, RoomsEvent};
use board::{BoardView, Played, Shows};
use gpui_kit::{AppContext, AsyncApp, Context, Entity, EventEmitter, Subscription, Task, Window};
use phoenix_client::Error;
use phoenix_core::store;
use phoenix_model::{ChessGame, ChessReply, ChessStatus, ClockKind, Directory};
use phoenix_ui::{LayerId, Toast, open_cover};
use rules::{Board, Color, Frame, Piece, Square};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub(crate) struct Resized;

/// The move just made, shown at once while the server confirms it.
struct Pending {
    ply: usize,
    board: Board,
    last: (Square, Square),
    /// When it was made, on the server's clock.
    at: i64,
}

pub(crate) struct GameCard {
    room: Arc<str>,
    id: Arc<str>,
    rooms: Entity<Rooms>,
    game: Option<ChessGame>,
    missing: bool,
    /// How far the server's clock is ahead of this one, in milliseconds.
    skew: i64,
    /// Every position of the game so far.
    frames: Vec<Frame>,
    board: Entity<BoardView>,
    /// `None` is the live position, a number is "after that many moves".
    at: Option<usize>,
    flipped: bool,
    pending: Option<Pending>,
    /// What's on its way to the server, apart from moves.
    acting: Option<&'static str>,
    confirm_resign: bool,
    full: Option<LayerId>,
    engine: analysis::Analysis,
    /// Whether it has been drawn since it was last looked at. Off screen it stops asking.
    seen: bool,
    watching: bool,
    window_active: bool,
    pushed: Option<Instant>,
    poll: Task<()>,
    ticking: bool,
    tick: Task<()>,
    request: Task<()>,
    _board: Subscription,
}

impl EventEmitter<Resized> for GameCard {}

pub(super) fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}

impl GameCard {
    pub fn new(room: Arc<str>, id: Arc<str>, rooms: Entity<Rooms>, cx: &mut Context<Self>) -> Self {
        let start = Shows {
            board: Board::default(),
            seat: Color::White,
            mover: None,
            last: None,
            ply: 0,
            arrow: None,
            grade: None,
        };
        let board = cx.new(|cx| BoardView::new(start, cx));
        let played = cx.subscribe(&board, |this, _, play: &Played, cx| {
            this.play(play.from, play.to, play.promotion, cx);
        });
        let known = rooms.read(cx).games.get(&id).cloned();
        let mut this = Self {
            room,
            id,
            rooms,
            game: None,
            missing: false,
            skew: 0,
            frames: rules::timeline(&[]),
            board,
            at: None,
            flipped: false,
            pending: None,
            acting: None,
            confirm_resign: false,
            full: None,
            engine: analysis::Analysis::default(),
            seen: false,
            watching: false,
            window_active: true,
            pushed: None,
            poll: Task::ready(()),
            ticking: false,
            tick: Task::ready(()),
            request: Task::ready(()),
            _board: played,
        };
        if let Some(game) = known {
            this.accept(game, false, cx);
        }
        this
    }

    /// A game the room's socket brought.
    pub fn take(&mut self, game: ChessGame, cx: &mut Context<Self>) {
        self.pushed = Some(Instant::now());
        self.accept(game, true, cx);
    }

    /// The newest revision wins, however it got here.
    fn accept(&mut self, game: ChessGame, fresh: bool, cx: &mut Context<Self>) {
        // A game kept from before says nothing about the server's clock now.
        if fresh && game.server_now > 0 {
            self.skew = game.server_now - now_ms();
        }
        if self.game.as_ref().is_some_and(|have| have.rev >= game.rev) {
            return;
        }
        if self.pending.as_ref().is_some_and(|pending| pending.ply != game.ply) {
            self.pending = None;
        }
        if self.game.as_ref().is_none_or(|have| have.moves != game.moves) {
            self.frames = rules::timeline(&game.moves);
            self.engine.forget();
        }
        if self.at.is_some_and(|at| at >= game.moves.len()) {
            self.at = None;
        }
        if game.status != ChessStatus::Active {
            self.confirm_resign = false;
        }
        self.missing = false;
        self.game = Some(game.clone());
        self.rooms.update(cx, |rooms, cx| {
            rooms.games.insert(game.id.clone(), game.clone());
            let me = rooms.me().clone();
            crate::activities::turns(cx).update(cx, |turns, cx| turns.note(&game, &me, cx));
        });
        self.sync(cx);
        cx.emit(Resized);
        cx.notify();
    }

    fn me(&self, cx: &Context<Self>) -> Arc<str> {
        self.rooms.read(cx).me().clone()
    }

    /// The colour this person plays, if they're in it.
    fn mine(game: &ChessGame, me: &str) -> Option<Color> {
        if game.white_id.as_deref() == Some(me) {
            Some(Color::White)
        } else {
            (game.black_id.as_deref() == Some(me)).then_some(Color::Black)
        }
    }

    /// Moves made, counting one still on its way.
    fn total(&self) -> usize {
        self.frames.len() - 1
    }

    /// The move being looked back at, if it isn't the latest.
    fn reviewing(&self) -> Option<usize> {
        self.at.filter(|&at| at < self.total())
    }

    fn sending(&self) -> Option<&Pending> {
        let ply = self.game.as_ref()?.ply;
        self.pending.as_ref().filter(|pending| pending.ply == ply)
    }

    /// The position on the board, and the move that led there.
    fn shown(&self) -> (Board, Option<(Square, Square)>) {
        if let Some(at) = self.reviewing() {
            let frame = &self.frames[at];
            return (frame.board.clone(), frame.last);
        }
        if let Some(pending) = self.sending() {
            return (pending.board.clone(), Some(pending.last));
        }
        let live = &self.frames[self.total()];
        let board = self.game.as_ref().and_then(|game| rules::board(&game.fen));
        (board.unwrap_or_else(|| live.board.clone()), live.last)
    }

    /// Whose move it is, counting one still on its way.
    fn turn(&self) -> Color {
        let ply = self.game.as_ref().map_or(0, |game| game.ply);
        match (ply + self.sending().is_some() as usize) % 2 {
            0 => Color::White,
            _ => Color::Black,
        }
    }

    fn can_play(&self, cx: &Context<Self>) -> bool {
        self.rooms.read(cx).room(&self.room).is_none_or(|room| room.can_post)
    }

    /// Puts the board in step with everything else.
    fn sync(&mut self, cx: &mut Context<Self>) {
        let me = self.me(cx);
        let can_play = self.can_play(cx);
        let Some(game) = &self.game else {
            return;
        };
        let mine = Self::mine(game, &me);
        let seat = mine.unwrap_or(Color::White);
        let seat = if self.flipped { !seat } else { seat };
        let (board, last) = self.shown();
        let turn = self.turn();
        let may_move = game.status == ChessStatus::Active
            && mine == Some(turn)
            && self.sending().is_none()
            && self.reviewing().is_none()
            && self.acting.is_none()
            && can_play;
        let at = self.reviewing().unwrap_or(self.total());
        let (arrow, grade) = self.engine.marks(at, &board, last, self.analysable(&me));
        let ply = at + (self.sending().is_some() && self.reviewing().is_none()) as usize;
        let shows = Shows { board, seat, mover: may_move.then_some(turn), last, ply, arrow, grade };
        self.board.update(cx, |board, cx| board.show(shows, cx));
    }

    /// The engine is for looking back: a finished game, or one this person is only watching. It
    /// is never offered to a player mid-game.
    fn analysable(&self, me: &str) -> bool {
        self.game.as_ref().is_some_and(|game| match game.status {
            ChessStatus::Finished => true,
            ChessStatus::Active => Self::mine(game, me).is_none(),
            _ => false,
        })
    }

    // ----- Keeping up -----------------------------------------------------------------------

    fn delay(&self) -> Option<Duration> {
        let secs = |secs| Some(Duration::from_secs(secs));
        let game = match &self.game {
            None if self.missing => return None,
            None => return secs(5),
            Some(game) => game,
        };
        match game.status {
            ChessStatus::Pending if self.window_active => secs(5),
            ChessStatus::Active if self.window_active => {
                if game.clock.is_some_and(|clock| clock.kind == ClockKind::Daily) {
                    secs(6)
                } else if self.pushed.is_some_and(|at| at.elapsed() < Duration::from_secs(20)) {
                    secs(10)
                } else {
                    secs(2)
                }
            }
            ChessStatus::Pending | ChessStatus::Active => secs(20),
            _ => None,
        }
    }

    /// Asks after the game for as long as the card is on screen.
    fn watch(&mut self, cx: &mut Context<Self>) {
        if self.watching || self.delay().is_none() {
            return;
        }
        self.watching = true;
        self.poll = cx.spawn(async move |this, cx: &mut AsyncApp| {
            loop {
                let Ok(reply) = this.update(cx, |this, cx| {
                    let rev = this.game.as_ref().map(|game| game.rev);
                    store(cx).read(cx).client.chess_game(&this.room, &this.id, rev)
                }) else {
                    return;
                };
                let answer = reply.await;
                let Ok(Some(wait)) = this.update(cx, |this, cx| {
                    this.heard(answer, cx);
                    this.delay()
                }) else {
                    break;
                };
                cx.background_executor().timer(wait).await;
                // Draw again: a card that isn't drawn by the next look is off screen.
                if this
                    .update(cx, |this, cx| {
                        this.seen = false;
                        cx.notify();
                    })
                    .is_err()
                {
                    return;
                }
                cx.background_executor().timer(Duration::from_millis(100)).await;
                if !matches!(this.update(cx, |this, _| this.seen), Ok(true)) {
                    break;
                }
            }
            let _ = this.update(cx, |this, _| this.watching = false);
        });
    }

    fn heard(&mut self, answer: phoenix_client::Result<ChessReply>, cx: &mut Context<Self>) {
        match answer {
            Ok(ChessReply::Game { game, people }) => {
                let learned = Directory { people, ..Default::default() };
                self.rooms.update(cx, |rooms, cx| rooms.learn(learned, cx));
                self.accept(*game, true, cx);
            }
            Err(Error::Refused { status: 404, .. }) if self.game.is_none() => {
                self.missing = true;
                cx.emit(Resized);
                cx.notify();
            }
            _ => {}
        }
    }

    /// Redraws as a running clock counts down.
    fn count_down(&mut self, cx: &mut Context<Self>) {
        let running = self.game.as_ref().filter(|game| game.status == ChessStatus::Active);
        let Some((deadline, clock)) = running.and_then(|game| game.deadline_at.zip(game.clock))
        else {
            return;
        };
        if self.ticking {
            return;
        }
        self.ticking = true;
        let left = deadline - (now_ms() + self.skew);
        let gap = match (left, clock.kind) {
            (..=0, _) => 3000,
            (..10_000, _) => 100,
            (_, ClockKind::Daily) => 30_000.min(left + 20),
            _ => (left % 1000 + 20).min(1000),
        };
        self.tick = cx.spawn(async move |this, cx: &mut AsyncApp| {
            cx.background_executor().timer(Duration::from_millis(gap.max(50) as u64)).await;
            let _ = this.update(cx, |this, cx| {
                this.ticking = false;
                // Out of time: the server settles it when it's asked.
                if left <= 0 {
                    this.ask_again(cx);
                }
                cx.notify();
            });
        });
    }

    fn ask_again(&mut self, cx: &mut Context<Self>) {
        let rev = self.game.as_ref().map(|game| game.rev);
        let reply = store(cx).read(cx).client.chess_game(&self.room, &self.id, rev);
        self.request = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let answer = reply.await;
            let _ = this.update(cx, |this, cx| this.heard(answer, cx));
        });
    }

    // ----- Doing things ---------------------------------------------------------------------

    fn act(&mut self, action: &'static str, body: Value, cx: &mut Context<Self>) {
        let moving = action == "move";
        if !moving {
            self.acting = Some(action);
        }
        let reply = store(cx).read(cx).client.play_chess(&self.room, &self.id, &body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let answer = reply.await;
            let _ = this.update(cx, |this, cx| {
                if !moving {
                    this.acting = None;
                    this.confirm_resign = false;
                }
                match answer {
                    Ok(reply) => this.heard(Ok(reply), cx),
                    Err(error) => {
                        this.pending = None;
                        Toast::new(error.to_string()).error().show(cx);
                        this.ask_again(cx);
                    }
                }
                this.sync(cx);
                cx.notify();
            });
        })
        .detach();
        self.sync(cx);
        cx.notify();
    }

    fn simple(&mut self, action: &'static str, cx: &mut Context<Self>) {
        self.act(action, json!({ "action": action }), cx);
    }

    fn play(&mut self, from: Square, to: Square, promotion: Option<Piece>, cx: &mut Context<Self>) {
        let Some(game) = &self.game else {
            return;
        };
        let ply = game.ply;
        let (before, _) = self.shown();
        let Some(after) = rules::play(&before, from, to, promotion) else {
            return;
        };
        self.pending =
            Some(Pending { ply, board: after, last: (from, to), at: now_ms() + self.skew });
        let mut body = json!({
            "action": "move",
            "from": from.to_string(),
            "to": to.to_string(),
            "ply": ply,
        });
        if let Some(piece) = promotion {
            body["promotion"] = rules::letter(piece).into();
        }
        self.act("move", body, cx);
    }

    fn rematch(&mut self, cx: &mut Context<Self>) {
        let me = self.me(cx);
        let Some(game) = &self.game else {
            return;
        };
        let white = game.white_id.as_ref() == Some(&me);
        let other = if white { &game.black_id } else { &game.white_id };
        let challenge = json!({
            "opponentId": other.as_deref(),
            // Swap sides, the usual courtesy.
            "color": if white { "black" } else { "white" },
            "rated": game.rated,
            "clock": rules::clock_of(game.clock.as_ref()).0,
        });
        self.acting = Some("rematch");
        let reply = store(cx).read(cx).client.start_chess(&self.room, &challenge);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let answer = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.acting = None;
                match answer {
                    Ok(sent) => this.rooms.update(cx, |rooms, cx| {
                        if let Some(game) = &sent.game {
                            rooms.games.insert(game.id.clone(), (**game).clone());
                        }
                        cx.emit(RoomsEvent::Started(Box::new(sent)));
                    }),
                    Err(error) => Toast::new(error.to_string()).error().show(cx),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    fn go_to(&mut self, ply: usize, cx: &mut Context<Self>) {
        self.at = (ply < self.total()).then_some(ply);
        self.look(cx);
        self.sync(cx);
        cx.notify();
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        let at = self.reviewing().unwrap_or(self.total());
        self.go_to(at.saturating_add_signed(by), cx);
    }

    fn flip(&mut self, cx: &mut Context<Self>) {
        self.flipped = !self.flipped;
        self.sync(cx);
        cx.notify();
    }

    fn open_full(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.full.is_some() {
            return;
        }
        let card = cx.entity();
        let cover = cx.new(|cx| view::FullScreen::new(card, cx));
        cx.observe_release(&cover, |this, _, cx| {
            this.full = None;
            cx.emit(Resized);
            cx.notify();
        })
        .detach();
        // Opening draws the cover, which reads this card, so it waits until this update is over.
        let this = cx.weak_entity();
        window.defer(cx, move |window, cx| {
            let layer = open_cover(cover, window, cx);
            let _ = this.update(cx, |this, cx| {
                this.full = Some(layer);
                cx.emit(Resized);
                cx.notify();
            });
        });
    }

    fn close_full(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(layer) = self.full {
            window.defer(cx, move |window, cx| layer.close(window, cx));
        }
    }

    fn copy_game(&self, cx: &mut Context<Self>) {
        let Some(game) = &self.game else {
            return;
        };
        let rooms = self.rooms.read(cx);
        let name = |id: &Option<Arc<str>>, or: &str| {
            let person = id.as_ref().and_then(|id| rooms.person(id));
            person.map_or_else(|| or.to_string(), |person| person.name.to_string())
        };
        let (white, black) = (name(&game.white_id, "White"), name(&game.black_id, "Black"));
        let text =
            rules::pgn(&game.moves, &white, &black, game.result.as_deref(), &game.created_at);
        cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(text));
        Toast::new("PGN copied").success().show(cx);
    }
}
