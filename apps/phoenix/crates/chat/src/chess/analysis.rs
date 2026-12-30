//! The engine's side of a game card: the position on screen as it thinks about it, a review of
//! the whole game, and how both are drawn.

use super::GameCard;
use super::board::{grade_color, grade_mark};
use super::engine::{Engine, Limit};
use super::review::{Grade, Review, Score, Scored};
use super::rules::{self, Board, Color, Square};
use futures::StreamExt;
use futures::channel::mpsc;
use gpui_kit::{
    AnyElement, AsyncApp, BorderStyle, Bounds, Context, Div, FontWeight, Hsla, InteractiveElement,
    IntoElement, MouseButton, MouseDownEvent, MouseMoveEvent, ParentElement, PathBuilder, Pixels,
    Role, SharedString, StatefulInteractiveElement, Styled, Task, canvas, div, fill, point,
    prelude::FluentBuilder, px, relative, rgb, size,
};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, icon};
use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// Watching one position: deep, but it gives up after a few seconds.
const LIVE: Limit = Limit { depth: 18, time: Duration::from_secs(4) };
/// Reviewing: every position of a game, so each gets a moment.
const EACH: Limit = Limit { depth: 14, time: Duration::from_millis(300) };
const GRAPH_HEIGHT: f32 = 60.;

/// Stops the engine when it's dropped.
#[derive(Default)]
struct Stop(Arc<AtomicBool>);

impl Drop for Stop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

#[derive(Default)]
struct Live {
    /// Which position, by its hash.
    of: u64,
    scored: Option<Scored>,
    done: bool,
    _stop: Stop,
    _task: Option<Task<()>>,
}

#[derive(Default)]
enum Reviewing {
    #[default]
    Not,
    Running {
        done: usize,
        total: usize,
        _stop: Stop,
        _task: Task<()>,
    },
    Done(Rc<Review>),
}

#[derive(Default)]
pub(super) struct Analysis {
    pub on: bool,
    live: Live,
    review: Reviewing,
}

impl Analysis {
    /// The game moved on.
    pub fn forget(&mut self) {
        self.live = Live::default();
        self.review = Reviewing::Not;
    }

    pub fn review(&self) -> Option<&Rc<Review>> {
        match &self.review {
            Reviewing::Done(review) => Some(review),
            _ => None,
        }
    }

    pub fn showing(&self, analysable: bool) -> bool {
        analysable && (self.on || self.review().is_some())
    }

    /// What the engine makes of the position after `at` moves.
    pub fn scored(&self, at: usize, board: &Board) -> Option<Scored> {
        match self.review() {
            Some(review) => review.scored.get(at).copied(),
            None => self.live.scored.filter(|_| self.live.of == board.hash()),
        }
    }

    /// The arrow for its choice here, and the mark for the move that led here.
    #[allow(clippy::type_complexity)]
    pub fn marks(
        &self,
        at: usize,
        board: &Board,
        last: Option<(Square, Square)>,
        analysable: bool,
    ) -> (Option<(Square, Square)>, Option<(Square, Grade)>) {
        if !self.showing(analysable) {
            return (None, None);
        }
        let best = self.scored(at, board).and_then(|scored| scored.best);
        let arrow = best.map(|best| rules::squares(board, best));
        let graded = self.review().zip(at.checked_sub(1)).and_then(|(review, before)| {
            let (_, to) = last?;
            review.moves.get(before).map(|play| (to, play.grade))
        });
        (arrow, graded)
    }

    fn thinking(&self) -> bool {
        self.review().is_none() && !self.live.done
    }
}

impl GameCard {
    /// Thinks about the position on screen, if the engine is on and may be.
    pub(super) fn look(&mut self, cx: &mut Context<Self>) {
        let me = self.me(cx);
        if !self.engine.on || !self.analysable(&me) || self.engine.review().is_some() {
            return;
        }
        let (board, _) = self.shown();
        let of = board.hash();
        if self.engine.live.of == of && self.engine.live._task.is_some() {
            return;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let (tell, mut hear) = mpsc::unbounded();
        let flag = stop.clone();
        let thinking = cx.background_executor().spawn(async move {
            let mut engine = Engine::new(&flag);
            let last = engine.think(&board, LIVE, |found| {
                let _ = tell.unbounded_send(found);
            });
            let _ = tell.unbounded_send(last);
        });
        let task = cx.spawn(async move |this, cx: &mut AsyncApp| {
            while let Some(found) = hear.next().await {
                let heard = this.update(cx, |this, cx| {
                    this.engine.live.scored = Some(found);
                    this.sync(cx);
                    cx.notify();
                });
                if heard.is_err() {
                    return;
                }
            }
            thinking.await;
            let _ = this.update(cx, |this, cx| {
                this.engine.live.done = true;
                cx.notify();
            });
        });
        self.engine.live =
            Live { of, scored: None, done: false, _stop: Stop(stop), _task: Some(task) };
    }

    pub(super) fn toggle_engine(&mut self, cx: &mut Context<Self>) {
        self.engine.on = !self.engine.on;
        self.engine.live = Live::default();
        self.look(cx);
        self.sync(cx);
        cx.emit(super::Resized);
        cx.notify();
    }

    /// Goes through every position, then grades each move.
    pub(super) fn start_review(&mut self, cx: &mut Context<Self>) {
        self.engine.on = true;
        if !matches!(self.engine.review, Reviewing::Not) || self.frames.len() < 2 {
            return;
        }
        let frames = self.frames.clone();
        let total = frames.len();
        let played: Vec<_> = frames.iter().filter_map(|frame| frame.last).collect();
        let stop = Arc::new(AtomicBool::new(false));
        let (tell, mut hear) = mpsc::unbounded();
        let flag = stop.clone();
        let thinking = cx.background_executor().spawn(async move {
            let mut engine = Engine::new(&flag);
            for frame in &frames {
                if flag.load(Ordering::Relaxed) {
                    return;
                }
                let _ = tell.unbounded_send(engine.think(&frame.board, EACH, |_| {}));
            }
        });
        let task = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let mut scored = Vec::with_capacity(total);
            while let Some(found) = hear.next().await {
                scored.push(found);
                let heard = this.update(cx, |this, cx| {
                    if let Reviewing::Running { done, .. } = &mut this.engine.review {
                        *done = scored.len();
                        cx.notify();
                    }
                });
                if heard.is_err() {
                    return;
                }
            }
            thinking.await;
            if scored.len() < total {
                return;
            }
            let _ = this.update(cx, |this, cx| {
                this.engine.review = Reviewing::Done(Rc::new(Review::new(scored, &played)));
                this.engine.live = Live::default();
                this.sync(cx);
                cx.emit(super::Resized);
                cx.notify();
            });
        });
        self.engine.live = Live::default();
        self.engine.review = Reviewing::Running { done: 0, total, _stop: Stop(stop), _task: task };
        self.sync(cx);
        cx.notify();
    }

    fn stop_review(&mut self, cx: &mut Context<Self>) {
        self.engine.review = Reviewing::Not;
        self.look(cx);
        cx.notify();
    }

    /// White's share of the board's side, with the score at its end.
    pub(super) fn eval_bar(&self, seat: Color, wide: Pixels, cx: &Context<Self>) -> Div {
        let (board, _) = self.shown();
        let at = self.reviewing().unwrap_or(self.total());
        let score = self.engine.scored(at, &board).map(|scored| scored.score);
        // A sliver of each colour, so neither side ever disappears.
        let share = score.map_or(50., Score::chance).clamp(2.5, 97.5) / 100.;
        let ahead = score.is_none_or(Score::white_ahead);
        // The end the number sits on already says who is ahead.
        let words = score.map(Score::words);
        let words = words.map(|words| words.trim_start_matches(['+', '−']).to_string());
        let (light, dark): (Hsla, Hsla) = (
            rgb(0xf4f3ee).into(),
            if cx.theme().dark { rgb(0x1d1c1a).into() } else { rgb(0x2e2d2a).into() },
        );
        let white_below = seat == Color::White;
        let white = div()
            .absolute()
            .left_0()
            .right_0()
            .h(relative(share))
            .bg(light)
            .map(|fill| if white_below { fill.bottom_0() } else { fill.top_0() });
        let number = words.map(|words| {
            let at_foot = ahead == white_below;
            div()
                .absolute()
                .left_0()
                .right_0()
                .map(|n| if at_foot { n.bottom(px(6.)) } else { n.top(px(6.)) })
                .flex()
                .justify_center()
                .text_size(px(9.))
                .line_height(px(10.))
                .font_weight(FontWeight::BOLD)
                .text_color(if ahead { dark } else { light })
                .when(self.engine.thinking(), |n| n.opacity(0.55))
                .child(words)
        });
        div()
            .relative()
            .w(wide)
            .flex_none()
            .rounded(px(6.))
            .overflow_hidden()
            .bg(dark)
            .child(white)
            .children(number)
    }

    /// The score and the engine's choice, then the review.
    pub(super) fn engine_panel(&self, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme().clone();
        let (board, _) = self.shown();
        let at = self.reviewing().unwrap_or(self.total());
        let scored = self.engine.scored(at, &board);
        let moves = self.game.as_ref().map(|game| game.moves.as_slice()).unwrap_or_default();
        let label = scored.map_or("–".to_string(), |scored| scored.score.words());
        let ahead = scored.is_none_or(|scored| scored.score.white_ahead());
        let (chip, ink): (Hsla, Hsla) = match (scored.is_some(), ahead) {
            (false, _) => (theme.bg_hover, theme.text_tertiary),
            (true, true) => (rgb(0xf4f3ee).into(), rgb(0x2e2d2a).into()),
            (true, false) => (rgb(0x2e2d2a).into(), rgb(0xefeee8).into()),
        };
        let depth = scored.filter(|_| self.engine.review().is_none()).map(|one| one.depth);
        let status = if self.engine.thinking() { "Thinking" } else { "On this device" };
        let status = match depth.filter(|&depth| depth > 0) {
            Some(depth) => format!("{status} · depth {depth}"),
            None => status.to_string(),
        };
        let head = div()
            .flex()
            .items_center()
            .gap(px(10.))
            .child(
                div()
                    .min_w(px(54.))
                    .px(px(8.))
                    .py(px(4.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(theme.border)
                    .bg(chip)
                    .text_color(ink)
                    .text_size(px(15.))
                    .font_weight(FontWeight::BOLD)
                    .flex()
                    .justify_center()
                    .child(label),
            )
            .child(
                div()
                    .child(div().font_weight(FontWeight::MEDIUM).child("Easel’s engine"))
                    .child(div().text_size(px(12.)).text_color(theme.text_tertiary).child(status)),
            );
        let fact = |mark: AnyElement, main: String, small: Option<String>| {
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(div().w(px(16.)).flex_none().flex().justify_center().child(mark))
                .child(div().font_weight(FontWeight::MEDIUM).child(main))
                .children(small.map(|small| {
                    div().text_size(px(12.)).text_color(theme.text_tertiary).child(small)
                }))
        };
        let graded = self.engine.review().zip(at.checked_sub(1)).and_then(|(review, before)| {
            let play = *review.moves.get(before)?;
            let san = moves.get(before)?;
            let better = play
                .better
                .zip(self.frames.get(before))
                .map(|(best, frame)| format!("Best was {}", rules::san(&frame.board, best)));
            let main = format!("{} {san} · {}", rules::move_number(at), play.grade.label());
            Some(fact(grade_mark(play.grade, px(16.)).into_any_element(), main, better))
        });
        let pick = scored.and_then(|scored| scored.best).filter(|_| {
            // The pick is for this position, so it has to be playable in it.
            self.engine.review().is_some() || self.engine.live.of == board.hash()
        });
        let pick = pick.map(|best| {
            let arrow = div().w(px(12.)).h(px(3.)).rounded(px(2.)).bg(rgb(0x2678d8));
            let main = format!("{} {}", rules::move_number(at + 1), rules::san(&board, best));
            fact(arrow.into_any_element(), main, Some("Best here".into()))
        });
        let review: Option<AnyElement> = match &self.engine.review {
            Reviewing::Not if moves.len() >= 2 => Some(
                self.section(cx)
                    .gap(px(8.))
                    .items_start()
                    .child(div().text_size(px(12.5)).text_color(theme.text_secondary).child(
                        "See each player’s accuracy, every mistake and where the game \
                                 turned.",
                    ))
                    .child(
                        Button::new("review", "Review game")
                            .kind(ButtonKind::SoftPrimary)
                            .small()
                            .icon("Sparkles")
                            .on_click(cx.listener(|this, _, _, cx| this.start_review(cx))),
                    )
                    .into_any_element(),
            ),
            Reviewing::Not => None,
            Reviewing::Running { done, total, .. } => {
                let share = *done as f32 / (*total).max(1) as f32;
                let row = div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .text_size(px(12.5))
                    .text_color(theme.text_secondary)
                    .child(format!("Reviewing the game · {done} / {total}"))
                    .child(
                        Button::new("stop-review", "Stop")
                            .kind(ButtonKind::Subtle)
                            .small()
                            .on_click(cx.listener(|this, _, _, cx| this.stop_review(cx))),
                    );
                let track =
                    div().h(px(4.)).w_full().rounded_full().bg(theme.bg_hover).child(
                        div().h_full().w(relative(share)).rounded_full().bg(theme.accent_fill),
                    );
                Some(self.section(cx).gap(px(8.)).child(row).child(track).into_any_element())
            }
            Reviewing::Done(review) => {
                Some(self.summary(review.clone(), at, cx).into_any_element())
            }
        };
        div()
            .flex()
            .flex_col()
            .flex_none()
            .gap(px(10.))
            .child(head)
            .children(graded)
            .children(pick)
            .children(review)
    }

    fn section(&self, cx: &Context<Self>) -> Div {
        div().pt(px(12.)).border_t_1().border_color(cx.theme().border).flex().flex_col()
    }

    pub(super) fn names(&self, cx: &Context<Self>) -> [SharedString; 2] {
        let rooms = self.rooms.read(cx);
        let game = self.game.as_ref();
        let name = |id: Option<&Option<Arc<str>>>, or: &'static str| -> SharedString {
            let person = id.and_then(|id| id.as_ref()).and_then(|id| rooms.person(id));
            person.map_or(or.into(), |person| person.name.to_string().into())
        };
        [
            name(game.map(|game| &game.white_id), "White"),
            name(game.map(|game| &game.black_id), "Black"),
        ]
    }

    fn heading(&self, text: &'static str, cx: &Context<Self>) -> Div {
        div()
            .text_size(px(11.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(cx.theme().text_tertiary)
            .child(text)
    }

    /// Accuracy, the graph, how each side's moves were graded, and where it turned.
    fn summary(&self, review: Rc<Review>, at: usize, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme().clone();
        let names = self.names(cx);
        let sides = [Color::White, Color::Black];
        let accuracy = div().flex().gap(px(8.)).children(sides.map(|side| {
            div()
                .flex_1()
                .min_w_0()
                .px(px(10.))
                .py(px(8.))
                .rounded(px(8.))
                .bg(theme.bg_hover)
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .text_size(px(12.))
                        .text_color(theme.text_secondary)
                        .child(swatch(side, cx))
                        .child(div().min_w_0().truncate().child(names[side as usize].clone())),
                )
                .child(
                    div()
                        .text_size(px(22.))
                        .line_height(px(28.))
                        .font_weight(FontWeight::BOLD)
                        .child(format!("{:.1}", review.accuracy(side))),
                )
        }));
        let cell = |text: String, faint: bool| {
            div()
                .w(px(40.))
                .flex()
                .justify_end()
                .font_weight(FontWeight::SEMIBOLD)
                .when(faint, |cell| cell.text_color(theme.text_quaternary))
                .child(text)
        };
        let header = div()
            .flex()
            .items_center()
            .child(div().flex_1().child(self.heading("MOVES", cx)))
            .children(
                sides.map(|side| div().w(px(40.)).flex().justify_end().child(swatch(side, cx))),
            );
        let grades = [Grade::Best, Grade::Inaccuracy, Grade::Mistake, Grade::Blunder];
        let counts = grades.map(|grade| {
            div()
                .flex()
                .items_center()
                .py(px(3.))
                .gap(px(0.))
                .text_size(px(12.5))
                .child(div().mr(px(8.)).child(grade_mark(grade, px(16.))))
                .child(div().flex_1().text_color(theme.text_secondary).child(grade.label()))
                .children(sides.map(|side| {
                    let count = review.count(side, grade);
                    cell(count.to_string(), count == 0)
                }))
        });
        let moves = self.game.as_ref().map(|game| game.moves.as_slice()).unwrap_or_default();
        let moments = review.moments(5);
        let turned: Vec<AnyElement> =
            moments
                .iter()
                .map(|play| {
                    let ply = play.ply;
                    let who = format!(
                        "{} · {}",
                        names[play.side as usize],
                        play.grade.label().to_lowercase()
                    );
                    div()
                        .id(("moment", ply))
                        .role(Role::Button)
                        .tab_index(0)
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .px(px(6.))
                        .py(px(5.))
                        .rounded(px(6.))
                        .cursor_pointer()
                        .text_size(px(12.5))
                        .when(ply == at, |row| row.bg(theme.accent_bg))
                        .hover(|row| row.bg(theme.bg_hover))
                        .child(grade_mark(play.grade, px(16.)))
                        .child(div().text_color(theme.text_tertiary).child(rules::move_number(ply)))
                        .child(div().font_weight(FontWeight::SEMIBOLD).child(
                            moves.get(ply - 1).map_or_else(String::new, |san| san.to_string()),
                        ))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .truncate()
                                .text_color(theme.text_secondary)
                                .child(who),
                        )
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(theme.text_tertiary)
                                .child(format!("−{}%", play.loss.round())),
                        )
                        .on_click(cx.listener(move |this, _, _, cx| this.go_to(ply, cx)))
                        .into_any_element()
                })
                .collect();
        let clean = turned.is_empty().then(|| {
            div()
                .text_size(px(12.5))
                .text_color(theme.text_tertiary)
                .child("A clean game: no mistakes or blunders.")
        });
        self.section(cx)
            .gap(px(12.))
            .child(div().child(self.heading("ACCURACY", cx)).child(accuracy.mt(px(6.))))
            .child(graph(review.clone(), at, cx))
            .child(div().child(header).children(counts))
            .child(
                div()
                    .child(self.heading("TURNING POINTS", cx))
                    .child(div().mt(px(4.)).children(turned))
                    .children(clean),
            )
    }
}

pub(super) fn swatch(side: Color, cx: &gpui_kit::App) -> Div {
    let color = if side == Color::White { rgb(0xf6f6f3) } else { rgb(0x262522) };
    div()
        .size(px(12.))
        .flex_none()
        .rounded(px(3.))
        .border_1()
        .border_color(cx.theme().border_strong)
        .bg(color)
}

/// White's winning chances over every move. Pressing or dragging goes to one.
fn graph(review: Rc<Review>, at: usize, cx: &mut Context<GameCard>) -> impl IntoElement + use<> {
    let theme = cx.theme().clone();
    let bounds: Rc<Cell<Bounds<Pixels>>> = Rc::default();
    let last = review.scored.len().saturating_sub(1).max(1);
    let under = bounds.clone();
    let to = move |x: Pixels| {
        let bounds = under.get();
        let share = ((x - bounds.left()) / bounds.size.width).clamp(0., 1.);
        (share * last as f32).round() as usize
    };
    let dragged = to.clone();
    let (light, ground): (Hsla, Hsla) = match theme.dark {
        true => (rgb(0xa9a9a6).into(), rgb(0x161615).into()),
        false => (Hsla::white(), theme.bg_active),
    };
    let (line, cursor) = (theme.text_tertiary, theme.accent_fill);
    let picture = canvas(
        move |at, _, _| bounds.set(at),
        move |area, _, window, _| {
            window.paint_quad(fill(area, ground).corner_radii(px(8.)));
            let place = |ply: usize| {
                let chance = review.scored[ply.min(review.scored.len() - 1)].score.chance();
                point(
                    area.left() + area.size.width * (ply as f32 / last as f32),
                    area.top() + area.size.height * (1. - chance / 100.),
                )
            };
            let mut shade = PathBuilder::fill();
            shade.move_to(place(0));
            for ply in 1..=last {
                shade.line_to(place(ply));
            }
            shade.line_to(point(area.right(), area.bottom()));
            shade.line_to(point(area.left(), area.bottom()));
            shade.close();
            if let Ok(shade) = shade.build() {
                window.paint_path(shade, light);
            }
            let middle = point(area.left(), area.center().y);
            window.paint_quad(fill(
                Bounds::new(middle, size(area.size.width, px(1.))),
                line.opacity(0.35),
            ));
            let mut stroke = PathBuilder::stroke(px(1.25));
            stroke.move_to(place(0));
            for ply in 1..=last {
                stroke.line_to(place(ply));
            }
            if let Ok(stroke) = stroke.build() {
                window.paint_path(stroke, line);
            }
            let dot = |center, wide: f32, color: Hsla| {
                gpui_kit::quad(
                    Bounds::centered_at(center, size(px(wide), px(wide))),
                    px(wide / 2.),
                    color,
                    px(0.),
                    Hsla::transparent_black(),
                    BorderStyle::Solid,
                )
            };
            for play in &review.moves {
                if play.grade >= Grade::Mistake {
                    window.paint_quad(dot(place(play.ply), 7., grade_color(play.grade)));
                }
            }
            let here = place(at);
            window.paint_quad(fill(
                Bounds::new(point(here.x - px(0.75), area.top()), size(px(1.5), area.size.height)),
                cursor,
            ));
            window.paint_quad(dot(here, 9., cursor));
        },
    )
    .size_full();
    div()
        .id("graph")
        .role(Role::Slider)
        .aria_label("Game graph: White’s winning chances, move by move")
        .h(px(GRAPH_HEIGHT))
        .flex_none()
        .cursor_crosshair()
        .child(picture)
        .on_mouse_down(
            MouseButton::Left,
            cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                this.go_to(to(event.position.x), cx);
            }),
        )
        .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
            if event.pressed_button == Some(MouseButton::Left) {
                this.go_to(dragged(event.position.x), cx);
            }
        }))
}

/// Offered on the card once a game has been reviewed.
pub(super) fn mini(card: &GameCard, cx: &mut Context<GameCard>) -> Option<AnyElement> {
    let review = card.engine.review()?.clone();
    let theme = cx.theme().clone();
    let number = |side| {
        div().flex().items_center().gap(px(6.)).child(swatch(side, cx)).child(
            div()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(theme.text_primary)
                .child(format!("{:.1}", review.accuracy(side))),
        )
    };
    let row = div()
        .id("open-review")
        .role(Role::Button)
        .aria_label("Open the game review")
        .tab_index(0)
        .flex()
        .items_center()
        .gap(px(10.))
        .px(px(8.))
        .py(px(6.))
        .rounded(px(8.))
        .bg(theme.bg_primary)
        .border_1()
        .border_color(theme.border)
        .cursor_pointer()
        .text_size(px(12.))
        .text_color(theme.text_secondary)
        .hover(|row| row.bg(theme.bg_hover))
        .child("Accuracy")
        .child(number(Color::White))
        .child(number(Color::Black))
        .child(
            div()
                .ml_auto()
                .flex()
                .items_center()
                .gap(px(4.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(theme.accent_text)
                .child("Open review")
                .child(icon("Maximize2").size(px(12.)).color(theme.accent_text)),
        )
        .on_click(cx.listener(|this, _, window, cx| this.open_full(window, cx)));
    Some(row.into_any_element())
}
