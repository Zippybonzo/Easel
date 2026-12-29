//! What a game card looks like, in the conversation and filling the window.

use super::analysis::{mini, swatch};
use super::board::taken_picture;
use super::rules::{self, Color, Piece};
use super::{GameCard, now_ms};
use crate::bits::person_avatar;
use crate::dialogs::{ChatDialog, open_dialog};
use gpui_kit::{
    AnyElement, App, Context, DismissEvent, Div, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, Hsla, InteractiveElement, IntoElement, KeyDownEvent, ParentElement, Pixels, Render,
    Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Subscription, Window,
    div, prelude::FluentBuilder, px,
};
use phoenix_model::{ChessGame, ChessStatus, ClockKind};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, IconButton, Skeleton};
use std::sync::Arc;

const CARD: f32 = 392.;

fn reason(word: Option<&str>) -> &str {
    match word.unwrap_or_default() {
        "insufficient" => "insufficient material",
        "repetition" => "threefold repetition",
        "fifty-move" => "the fifty-move rule",
        "timeout" => "time",
        "aborted" => "called off",
        other => other,
    }
}

/// The knight on its tile, which stands for chess everywhere.
fn chess_mark(side: Pixels, cx: &App) -> Div {
    crate::activities::chess_mark(side, cx)
}

fn pill(text: impl Into<SharedString>, ink: Hsla, wash: Hsla) -> Div {
    div()
        .h(px(18.))
        .px(px(7.))
        .flex_none()
        .flex()
        .items_center()
        .rounded(px(9.))
        .bg(wash)
        .text_color(ink)
        .text_size(px(11.))
        .font_weight(FontWeight::MEDIUM)
        .child(text.into())
}

impl GameCard {
    fn name(&self, id: Option<&Arc<str>>, me: &str, cx: &Context<Self>) -> SharedString {
        match id {
            Some(id) if id.as_ref() == me => "You".into(),
            id => {
                let person = id.and_then(|id| self.rooms.read(cx).person(id));
                person.map_or("Someone".into(), |person| person.name.to_string().into())
            }
        }
    }

    fn card() -> Div {
        div()
            .w(px(CARD))
            .max_w_full()
            .p(px(12.))
            .flex()
            .flex_col()
            .rounded(px(12.))
            .text_size(px(13.))
            .line_height(px(19.5))
    }

    fn filled(cx: &App) -> Div {
        let theme = cx.theme();
        Self::card().bg(theme.bg_secondary).border_1().border_color(theme.border)
    }

    /// A game that never got going says so in one line.
    fn quiet(words: impl Into<SharedString>, cx: &App) -> Div {
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(12.))
            .py(px(8.))
            .text_size(px(13.))
            .text_color(cx.theme().text_tertiary)
            .child(chess_mark(px(22.), cx))
            .child(words.into())
    }

    fn challenge(&self, game: &ChessGame, me: &str, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme().clone();
        let mine = game.challenger_id.as_ref() == me;
        let for_me = game.opponent_id.as_deref() == Some(me);
        let can_accept = !mine && (game.opponent_id.is_none() || for_me) && self.can_play(cx);
        let challenger = self.name(Some(&game.challenger_id), me, cx);
        let opponent = self.name(game.opponent_id.as_ref(), me, cx);
        let title = match (mine, game.opponent_id.is_some()) {
            (true, true) => format!("You challenged {opponent} to chess"),
            (true, false) => "You opened a chess challenge".into(),
            (false, false) => format!("{challenger} opened a challenge to play chess"),
            (false, true) if for_me => format!("{challenger} challenged you to chess"),
            (false, true) => format!("{challenger} challenged {opponent} to chess"),
        };
        let (_, clock) = rules::clock_of(game.clock.as_ref());
        let colors = match game.challenger_color.as_ref() {
            "white" | "black" => format!("{challenger} plays {}", game.challenger_color),
            _ => "random colours".into(),
        };
        let mut detail = String::from(if game.rated { "Rated" } else { "Casual" });
        if game.clock.is_some() {
            detail += &format!(" · {clock}");
        }
        detail += &format!(" · {colors}");
        if game.opponent_id.is_none() {
            detail += " · anyone here can take it";
        }
        let busy = self.acting.is_some();
        let button = |id: &'static str, label: &'static str, kind, cx: &mut Context<Self>| {
            Button::new(id, label)
                .kind(kind)
                .small()
                .busy(self.acting == Some(id))
                .disabled(busy)
                .on_click(cx.listener(move |this, _, _, cx| this.simple(id, cx)))
        };
        let buttons = div()
            .mt(px(10.))
            .flex()
            .flex_wrap()
            .items_center()
            .gap(px(6.))
            .when(can_accept, |row| row.child(button("accept", "Accept", ButtonKind::Primary, cx)))
            .when(for_me, |row| row.child(button("decline", "Decline", ButtonKind::Subtle, cx)))
            .when(mine, |row| {
                row.child(button("cancel", "Cancel challenge", ButtonKind::Subtle, cx))
            })
            .children((mine || !can_accept && !for_me).then(|| {
                div().text_size(px(12.5)).text_color(theme.text_tertiary).child(if mine {
                    "Waiting for a reply…".into()
                } else {
                    format!("Waiting for {opponent}")
                })
            }));
        Self::filled(cx).w(px(460.)).flex_row().gap(px(12.)).child(chess_mark(px(36.), cx)).child(
            div()
                .flex_1()
                .min_w_0()
                .child(div().text_size(px(14.)).font_weight(FontWeight::SEMIBOLD).child(title))
                .child(
                    div()
                        .mt(px(2.))
                        .text_size(px(12.5))
                        .text_color(theme.text_tertiary)
                        .child(detail),
                )
                .child(buttons),
        )
    }

    /// One player: who, what they've taken, their clock and how it ended for them.
    fn side(&self, game: &ChessGame, color: Color, big: bool, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme().clone();
        let me = self.me(cx);
        let white = color == Color::White;
        let id = if white { &game.white_id } else { &game.black_id };
        let person = id.as_ref().and_then(|id| self.rooms.read(cx).person(id)).cloned();
        let name = self.name(id.as_ref(), &me, cx);
        let rating = if white { game.white_rating } else { game.black_rating };
        let delta = if white { game.white_delta } else { game.black_delta };
        let finished = game.status == ChessStatus::Finished;
        let outcome = game.result.as_deref().map(|result| match result {
            "1/2-1/2" => "Draw",
            "1-0" if white => "Won",
            "0-1" if !white => "Won",
            _ => "Lost",
        });
        let delta = delta.filter(|_| finished && game.rated).map(|delta| {
            let (text, color) = match delta {
                1.. => (format!("+{delta}"), theme.success),
                0 => ("±0".into(), theme.text_tertiary),
                _ => (format!("−{}", delta.abs()), theme.danger_text),
            };
            div().text_size(px(12.)).text_color(color).child(text)
        });
        let (board, _) = self.shown();
        let (taken, lead) = rules::captured(&board, color);
        let taken_row = (!taken.is_empty() || lead > 0).then(|| {
            div()
                .flex()
                .items_center()
                .h(px(15.))
                .children(taken.into_iter().map(|piece: Piece| taken_picture(piece, !color)))
                .children((lead > 0).then(|| {
                    div()
                        .ml(px(8.))
                        .text_size(px(12.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(theme.text_tertiary)
                        .child(format!("+{lead}"))
                }))
        });
        let turn = self.turn();
        let clock =
            game.clock.zip(game.deadline_at).filter(|_| !finished).and_then(|(clock, deadline)| {
                // A move on its way has already stopped one clock and started the other.
                let (deadline, moved) = match self.sending() {
                    Some(pending) => {
                        let left = (deadline - pending.at).max(0) + clock.inc_ms;
                        let next = match clock.kind {
                            ClockKind::Daily => clock.base_ms,
                            ClockKind::Fischer => {
                                let theirs = if turn == Color::White {
                                    game.white_ms
                                } else {
                                    game.black_ms
                                };
                                theirs.unwrap_or(clock.base_ms)
                            }
                        };
                        (pending.at + next, Some(left))
                    }
                    None => (deadline, None),
                };
                if color == turn {
                    Some((clock, (deadline - (now_ms() + self.skew)).max(0)))
                } else if clock.kind == ClockKind::Daily {
                    Some((clock, clock.base_ms))
                } else {
                    let bank = if white { game.white_ms } else { game.black_ms };
                    moved.or(bank).map(|ms| (clock, ms))
                }
            });
        let clock = clock.map(|(clock, ms)| {
            let running = color == turn;
            let low = running && rules::is_low(&clock, ms);
            let (ink, wash) = match (low, running) {
                (true, _) => (theme.danger_text, theme.danger_text.opacity(0.14)),
                (false, true) => (theme.accent_text, theme.accent_bg),
                (false, false) => (theme.text_tertiary, theme.bg_hover),
            };
            div()
                .min_w(px(46.))
                .px(px(7.))
                .py(px(1.))
                .flex()
                .justify_center()
                .rounded(px(6.))
                .bg(wash)
                .text_color(ink)
                .text_size(px(12.5))
                .when(running, |clock| clock.font_weight(FontWeight::SEMIBOLD))
                .child(rules::clock_words(ms))
        });
        let won = outcome.filter(|_| finished).map(|outcome| match outcome {
            "Won" => pill(outcome, theme.success, theme.success.opacity(0.18)),
            _ => pill(outcome, theme.text_secondary, theme.bg_hover),
        });
        let to_move = (!finished && turn == color)
            .then(|| crate::activities::turn_dot(cx).into_any_element());
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .min_h(px(36.))
            .px(px(2.))
            .child(person_avatar(person.as_ref(), px(if big { 34. } else { 28. })))
            .child(
                div()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .flex()
                            .items_baseline()
                            .gap(px(6.))
                            .child(
                                div()
                                    .min_w_0()
                                    .truncate()
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(name),
                            )
                            .children(rating.filter(|_| game.rated).map(|rating| {
                                div()
                                    .text_size(px(12.))
                                    .text_color(theme.text_tertiary)
                                    .child(rating.to_string())
                            }))
                            .children(delta),
                    )
                    .children(taken_row),
            )
            .child(
                div()
                    .ml_auto()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .children(clock)
                    .children(won)
                    .children(to_move)
                    .child(swatch(color, cx)),
            )
    }

    fn status(
        &self,
        game: &ChessGame,
        me: &str,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let finished = game.status == ChessStatus::Finished;
        let player = Self::mine(game, me);
        let turn = self.turn();
        let (board, _) = self.shown();
        let check = !finished && !board.checkers().is_empty();
        let mine = !finished
            && player == Some(turn)
            && self.sending().is_none()
            && self.reviewing().is_none();
        let words = if let Some(at) = self.reviewing() {
            format!("Reviewing move {at} of {}", self.total())
        } else if finished {
            let by = if game.reason.as_deref() == Some("timeout") { "on" } else { "by" };
            match game.result.as_deref() {
                Some("1/2-1/2") => format!("Draw {by} {}", reason(game.reason.as_deref())),
                Some(result) => {
                    let winner = if result == "1-0" { &game.white_id } else { &game.black_id };
                    let why = game.reason.as_deref().unwrap_or("checkmate");
                    format!("{} won {by} {}", self.name(winner.as_ref(), me, cx), reason(Some(why)))
                }
                None if game.reason.as_deref() == Some("abandoned") => "Game abandoned".into(),
                None => "Game called off".into(),
            }
        } else if player.is_some() {
            let next = if turn == Color::White { &game.white_id } else { &game.black_id };
            if self.sending().is_some() && rules::mated(&board) {
                "Checkmate".into()
            } else if mine && check {
                "Your move. You’re in check".into()
            } else if mine {
                "Your move".into()
            } else {
                format!("Waiting for {}", self.name(next.as_ref(), me, cx))
            }
        } else {
            let next = if turn == Color::White { "White" } else { "Black" };
            let check = if check { ", in check" } else { "" };
            format!("Watching · {next} to move{check}")
        };
        div()
            .id("status")
            .role(Role::Status)
            .flex_1()
            .min_w_0()
            .when(mine, |s| s.font_weight(FontWeight::SEMIBOLD).text_color(theme.accent_text))
            .when(finished, |s| s.font_weight(FontWeight::SEMIBOLD))
            .when(!mine && !finished, |s| s.text_color(theme.text_secondary))
            .child(words)
    }

    /// First, back, forward and latest.
    fn nav(&self, cx: &mut Context<Self>) -> Option<Div> {
        let total = self.total();
        if total == 0 {
            return None;
        }
        let at = self.reviewing().unwrap_or(total);
        let button = |id, icon, label, to: usize, off: bool, cx: &mut Context<Self>| {
            IconButton::new(id, icon, label)
                .size(px(26.), px(14.))
                .disabled(off)
                .on_click(cx.listener(move |this, _, _, cx| this.go_to(to, cx)))
        };
        Some(
            div()
                .flex()
                .items_center()
                .gap(px(1.))
                .child(button("first", "ChevronsLeft", "First move", 0, at == 0, cx))
                .child(button(
                    "back",
                    "ChevronLeft",
                    "Previous move",
                    at.saturating_sub(1),
                    at == 0,
                    cx,
                ))
                .child(button("on", "ChevronRight", "Next move", at + 1, at == total, cx))
                .child(button("latest", "ChevronsRight", "Latest move", total, at == total, cx)),
        )
    }

    fn san_button(&self, ply: usize, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let at = self.reviewing().unwrap_or(self.total());
        let san = self.game.as_ref().and_then(|game| game.moves.get(ply - 1));
        let san = san.map_or_else(String::new, |san| san.to_string());
        let grade = self.engine.review().and_then(|review| review.moves.get(ply - 1));
        let grade = grade.map(|play| play.grade).filter(|grade| !grade.mark().is_empty());
        div()
            .id(("san", ply))
            .role(Role::Button)
            .flex_none()
            .flex()
            .items_center()
            .px(px(4.))
            .rounded(px(4.))
            .cursor_pointer()
            .when(at == ply, |s| {
                s.bg(theme.bg_active)
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(theme.text_primary)
            })
            .hover(|s| s.bg(theme.bg_hover))
            .child(san)
            .children(grade.map(|grade| {
                div()
                    .ml(px(1.))
                    .font_weight(FontWeight::BOLD)
                    .text_color(super::board::grade_color(grade))
                    .child(grade.mark())
            }))
            .on_click(cx.listener(move |this, _, _, cx| this.go_to(ply, cx)))
    }

    /// The moves in a line under the board, the latest in sight.
    fn strip(&self, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        let total = self.total();
        if total == 0 || self.game.is_none() {
            return None;
        }
        let scroll = ScrollHandle::new();
        let at = self.reviewing().unwrap_or(total);
        scroll.scroll_to_item(at.saturating_sub(1));
        let faint = cx.theme().text_tertiary;
        let ink = cx.theme().text_secondary;
        let mut moves = Vec::with_capacity(total);
        for ply in 1..=total {
            let number = (ply % 2 == 1)
                .then(|| div().mr(px(2.)).text_color(faint).child(format!("{}.", ply.div_ceil(2))));
            moves.push(
                div()
                    .flex_none()
                    .flex()
                    .mr(px(if ply % 2 == 0 { 8. } else { 2. }))
                    .children(number)
                    .child(self.san_button(ply, cx)),
            );
        }
        Some(
            div()
                .id("strip")
                .mt(px(6.))
                .flex()
                .w_full()
                .overflow_x_scroll()
                .track_scroll(&scroll)
                .text_size(px(12.))
                .line_height(px(18.))
                .text_color(ink)
                .children(moves),
        )
    }

    /// The full move list: two columns of numbered moves.
    fn list(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme().clone();
        let total = self.total();
        let scroll = ScrollHandle::new();
        let at = self.reviewing().unwrap_or(total);
        scroll.scroll_to_item(at.saturating_sub(1) / 2);
        let mut rows = Vec::new();
        for first in (1..=total).step_by(2) {
            let second = (first < total).then(|| self.san_button(first + 1, cx));
            rows.push(
                div()
                    .flex()
                    .flex_none()
                    .items_center()
                    .py(px(2.))
                    .when(first % 4 == 3, |row| row.bg(theme.bg_hover.opacity(0.5)))
                    .child(
                        div()
                            .w(px(34.))
                            .pl(px(8.))
                            .text_color(theme.text_tertiary)
                            .child(format!("{}", first.div_ceil(2))),
                    )
                    .child(div().flex_1().flex().child(self.san_button(first, cx)))
                    .child(div().flex_1().flex().children(second)),
            );
        }
        let empty = rows.is_empty().then(|| {
            div().px(px(8.)).py(px(12.)).text_color(theme.text_tertiary).child("No moves yet")
        });
        div()
            .id("moves")
            .flex()
            .flex_col()
            .flex_1()
            .min_h(px(110.))
            .overflow_y_scroll()
            .track_scroll(&scroll)
            .children(rows)
            .children(empty)
    }

    fn actions(&self, game: &ChessGame, me: &str, cx: &mut Context<Self>) -> Option<Div> {
        let theme = cx.theme().clone();
        let finished = game.status == ChessStatus::Finished;
        let player = Self::mine(game, me).is_some();
        let busy = self.acting.is_some();
        let row = div().mt(px(8.)).flex().flex_wrap().items_center().gap(px(6.));
        let button = |action: &'static str, label: &'static str, kind, cx: &mut Context<Self>| {
            Button::new(action, label)
                .kind(kind)
                .small()
                .disabled(busy)
                .on_click(cx.listener(move |this, _, _, cx| this.simple(action, cx)))
        };
        let words =
            |text: String| div().text_size(px(12.5)).text_color(theme.text_secondary).child(text);
        if finished {
            let rematch = player && self.can_play(cx) && game.result.is_some();
            let review =
                game.moves.len() >= 2 && self.engine.review().is_none() && self.full.is_none();
            return Some(
                row.when(rematch, |row| {
                    row.child(
                        Button::new("rematch", "Rematch")
                            .kind(ButtonKind::SoftPrimary)
                            .small()
                            .busy(self.acting == Some("rematch"))
                            .on_click(cx.listener(|this, _, _, cx| this.rematch(cx))),
                    )
                })
                .when(review, |row| {
                    row.child(
                        Button::new("review-game", "Review game")
                            .kind(ButtonKind::Subtle)
                            .small()
                            .icon("Sparkles")
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.start_review(cx);
                                this.open_full(window, cx);
                            })),
                    )
                })
                .when(!game.moves.is_empty(), |row| {
                    row.child(
                        Button::new("pgn", "Copy PGN")
                            .kind(ButtonKind::Subtle)
                            .small()
                            .on_click(cx.listener(|this, _, _, cx| this.copy_game(cx))),
                    )
                }),
            );
        }
        if !player || !self.can_play(cx) {
            return None;
        }
        let offer = game.draw_offer_by.as_deref();
        // What was just asked shows before the server answers.
        let offered = match self.acting {
            Some("offerDraw") => Some(me),
            Some("declineDraw") => None,
            _ => offer,
        };
        let row = match offered {
            Some(by) if by != me => {
                let name = self.name(game.draw_offer_by.as_ref(), me, cx);
                row.child(words(format!("{name} offers a draw")))
                    .child(button("acceptDraw", "Accept", ButtonKind::SoftPrimary, cx))
                    .child(button("declineDraw", "Decline", ButtonKind::Subtle, cx))
            }
            Some(_) => row.child(words("Draw offered".into())).child(button(
                "declineDraw",
                "Withdraw",
                ButtonKind::Subtle,
                cx,
            )),
            None if game.ply >= 2 => {
                row.child(button("offerDraw", "Offer draw", ButtonKind::Subtle, cx))
            }
            None => row.child(button("abort", "Abort", ButtonKind::Subtle, cx)),
        };
        let resign = div().ml_auto().flex().gap(px(6.));
        let resign = if self.confirm_resign {
            resign
                .child(
                    Button::new("keep", "Keep playing").kind(ButtonKind::Subtle).small().on_click(
                        cx.listener(|this, _, _, cx| {
                            this.confirm_resign = false;
                            cx.notify();
                        }),
                    ),
                )
                .child(
                    Button::new("confirm-resign", "Confirm resign")
                        .kind(ButtonKind::DangerFill)
                        .small()
                        .icon("Flag")
                        .busy(self.acting == Some("resign"))
                        .on_click(cx.listener(|this, _, _, cx| this.simple("resign", cx))),
                )
        } else {
            resign.child(
                Button::new("resign", "Resign")
                    .kind(ButtonKind::Danger)
                    .small()
                    .icon("Flag")
                    .disabled(busy)
                    .on_click(cx.listener(|this, _, _, cx| {
                        // A game barely begun costs nothing to give up.
                        if this.game.as_ref().is_some_and(|game| game.ply < 2) {
                            this.simple("resign", cx);
                        } else {
                            this.confirm_resign = true;
                            cx.notify();
                        }
                    })),
            )
        };
        Some(row.child(resign))
    }

    fn chips(&self, game: &ChessGame, me: &str, cx: &App) -> Div {
        let theme = cx.theme();
        let plain = |text: SharedString| pill(text, theme.text_secondary, theme.bg_hover);
        let (clock, _) = rules::clock_of(game.clock.as_ref());
        let live = game.status == ChessStatus::Active && Self::mine(game, me).is_none();
        div()
            .flex()
            .items_center()
            .gap(px(6.))
            .min_w_0()
            .child(plain(if game.rated { "Rated".into() } else { "Casual".into() }))
            .children(game.clock.map(|_| {
                plain(
                    if clock.ends_with('d') { format!("{clock}/move") } else { clock.into() }
                        .into(),
                )
            }))
            .when(live, |chips| {
                chips.child(pill("Live", theme.danger_text, theme.danger_text.opacity(0.14)))
            })
    }

    /// The engine's switch and the board's own buttons.
    fn tools(&self, me: &str, cx: &mut Context<Self>) -> Div {
        let analysable = self.analysable(me);
        let reviewed = self.engine.review().is_some();
        let engine = analysable.then(|| {
            IconButton::new("engine", "LineChart", "Engine evaluation")
                .size(px(26.), px(14.))
                .open(self.engine.on || reviewed)
                .disabled(reviewed)
                .on_click(cx.listener(|this, _, _, cx| this.toggle_engine(cx)))
        });
        div().ml_auto().flex().flex_none().items_center().gap(px(2.)).children(engine).child(
            IconButton::new("flip", "RotateCw", "Flip board")
                .size(px(26.), px(14.))
                .on_click(cx.listener(|this, _, _, cx| this.flip(cx))),
        )
    }

    fn board_row(&self, me: &str, cx: &mut Context<Self>) -> Div {
        let showing = self.engine.showing(self.analysable(me));
        let seat = self.game.as_ref().and_then(|game| Self::mine(game, me)).unwrap_or(Color::White);
        let seat = if self.flipped { !seat } else { seat };
        div()
            .flex()
            .w_full()
            .gap(px(6.))
            .children(showing.then(|| self.eval_bar(seat, px(20.), cx)))
            .child(div().flex_1().min_w_0().child(self.board.clone()))
    }

    fn seats(&self, game: &ChessGame, me: &str) -> (Color, Color) {
        let bottom = Self::mine(game, me).unwrap_or(Color::White);
        let bottom = if self.flipped { !bottom } else { bottom };
        (!bottom, bottom)
    }

    fn in_line(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let me = self.me(cx);
        let Some(game) = self.game.clone() else {
            if self.missing {
                return Self::quiet("This game isn’t available", cx).into_any_element();
            }
            return Self::card()
                .child(Skeleton::new("chess-loading", px(CARD - 24.), px(120.)))
                .into_any_element();
        };
        match game.status {
            ChessStatus::Pending => return self.challenge(&game, &me, cx).into_any_element(),
            ChessStatus::Declined => {
                let who = self.name(game.opponent_id.as_ref(), &me, cx);
                return Self::quiet(format!("{who} declined the chess challenge"), cx)
                    .into_any_element();
            }
            ChessStatus::Cancelled => {
                let who = self.name(Some(&game.challenger_id), &me, cx);
                return Self::quiet(format!("{who} cancelled the chess challenge"), cx)
                    .into_any_element();
            }
            ChessStatus::Expired => {
                return Self::quiet("The chess challenge ran out of time", cx).into_any_element();
            }
            ChessStatus::Active | ChessStatus::Finished => {}
        }
        if self.full.is_some() {
            return Self::quiet("Open in full screen", cx).into_any_element();
        }
        let (top, bottom) = self.seats(&game, &me);
        let header = div()
            .flex()
            .items_center()
            .gap(px(8.))
            .mb(px(8.))
            .child(chess_mark(px(22.), cx))
            .child(div().font_weight(FontWeight::SEMIBOLD).child("Chess"))
            .child(self.chips(&game, &me, cx))
            .child(
                self.tools(&me, cx)
                    .child(
                        IconButton::new("full", "Maximize2", "Full screen")
                            .size(px(26.), px(14.))
                            .on_click(
                                cx.listener(|this, _, window, cx| this.open_full(window, cx)),
                            ),
                    )
                    .child(
                        IconButton::new("rankings", "Medal", "Chess rankings")
                            .size(px(26.), px(14.))
                            .on_click(cx.listener(|_, _, window, cx| {
                                open_dialog(ChatDialog::ChessRankings, window, cx);
                            })),
                    ),
            );
        Self::filled(cx)
            .child(header)
            .child(self.side(&game, top, false, cx))
            .child(div().my(px(6.)).child(self.board_row(&me, cx)))
            .child(self.side(&game, bottom, false, cx))
            .child(
                div()
                    .mt(px(6.))
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(self.status(&game, &me, cx))
                    .children(self.nav(cx)),
            )
            .children(self.strip(cx))
            .children(mini(self, cx).map(|row| div().mt(px(8.)).child(row)))
            .children(self.actions(&game, &me, cx))
            .into_any_element()
    }

    /// The board as big as the window allows, with everything else beside it.
    fn full_view(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let me = self.me(cx);
        let Some(game) = self.game.clone() else {
            return div().into_any_element();
        };
        let theme = cx.theme().clone();
        let view = window.viewport_size();
        let narrow = view.width < px(760.);
        let bar = if self.engine.showing(self.analysable(&me)) { px(26.) } else { px(0.) };
        let tall = view.height - px(40. + 2. * 44. + 12.);
        let wide = if narrow {
            (view.width - px(20.)).min(view.height - px(300.)).min(px(640.))
        } else {
            tall.min(view.width - px(388.) - bar).min(px(920.))
        };
        let wide = wide.max(px(240.));
        let (top, bottom) = self.seats(&game, &me);
        let stage = div()
            .w(wide + bar)
            .flex_none()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(self.side(&game, top, true, cx).pl(bar))
            .child(self.board_row(&me, cx))
            .child(self.side(&game, bottom, true, cx).pl(bar));
        let head = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(8.))
            .child(chess_mark(px(22.), cx))
            .child(div().text_size(px(14.)).font_weight(FontWeight::SEMIBOLD).child("Chess"))
            .child(self.chips(&game, &me, cx))
            .child(
                self.tools(&me, cx).child(
                    IconButton::new("close", "X", "Exit full screen")
                        .size(px(26.), px(15.))
                        .keys("escape")
                        .on_click(cx.listener(|this, _, window, cx| this.close_full(window, cx))),
                ),
            );
        let engine = self.engine.showing(self.analysable(&me)).then(|| self.engine_panel(cx));
        let panel = div()
            .id("panel")
            .w(if narrow { wide + bar } else { px(320.) })
            .when(!narrow, |panel| panel.max_h(view.height - px(40.)))
            .flex_none()
            .flex()
            .flex_col()
            .gap(px(8.))
            .p(px(14.))
            .rounded(px(14.))
            .bg(theme.bg_secondary)
            .border_1()
            .border_color(theme.border)
            .overflow_y_scroll()
            .child(head)
            .child(div().flex().flex_none().child(self.status(&game, &me, cx)))
            .children(engine)
            .child(self.list(cx))
            .child(div().flex_none().children(self.nav(cx)).children(self.actions(&game, &me, cx)));
        div()
            .id("chess-full")
            .size_full()
            .flex()
            .when(narrow, |full| full.flex_col().overflow_y_scroll())
            .items_center()
            .justify_center()
            .gap(px(if narrow { 10. } else { 28. }))
            .p(px(if narrow { 10. } else { 20. }))
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .text_size(px(13.))
            .line_height(px(19.5))
            .child(stage)
            .child(panel)
            .into_any_element()
    }
}

impl Render for GameCard {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.seen = true;
        self.window_active = window.is_window_active();
        self.watch(cx);
        self.count_down(cx);
        // The board is one view, so it's in the card or in the full screen, never both.
        self.in_line(cx)
    }
}

/// The game filling the window.
pub(super) struct FullScreen {
    card: Entity<GameCard>,
    focus: FocusHandle,
    _subscription: Subscription,
}

impl EventEmitter<DismissEvent> for FullScreen {}

impl Focusable for FullScreen {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl FullScreen {
    pub fn new(card: Entity<GameCard>, cx: &mut Context<Self>) -> Self {
        let subscription = cx.observe(&card, |_, _, cx| cx.notify());
        Self { card, focus: cx.focus_handle(), _subscription: subscription }
    }
}

impl Render for FullScreen {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = self.card.update(cx, |card, cx| {
            card.seen = true;
            card.window_active = window.is_window_active();
            card.watch(cx);
            card.count_down(cx);
            card.full_view(window, cx)
        });
        div()
            .track_focus(&self.focus)
            .size_full()
            .occlude()
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                let key = event.keystroke.key.as_str();
                // A cover doesn't close by itself.
                if key == "escape" {
                    cx.emit(DismissEvent);
                    return;
                }
                this.card.update(cx, |card, cx| match key {
                    "left" => card.step(-1, cx),
                    "right" => card.step(1, cx),
                    "home" => card.go_to(0, cx),
                    "end" => card.go_to(card.total(), cx),
                    _ => cx.propagate(),
                });
            }))
            .child(view)
    }
}
