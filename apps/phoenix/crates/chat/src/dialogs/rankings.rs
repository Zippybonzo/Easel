//! Who's good at chess here.

use super::answer_quietly;
use crate::activities::chess_mark;
use crate::bits::person_avatar;
use crate::rooms::rooms;
use gpui_kit::{
    AnyElement, App, Context, DismissEvent, Div, EventEmitter, FocusHandle, Focusable, FontWeight,
    IntoElement, ParentElement, Render, Styled, Window, div, prelude::FluentBuilder, px, relative,
};
use phoenix_core::store;
use phoenix_model::{ChessLeaderboard, ChessStanding, Directory};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, DialogFrame, Skeleton};

pub(super) struct Rankings {
    board: Option<ChessLeaderboard>,
    failed: bool,
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Rankings {}

impl Focusable for Rankings {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// How wide each column after the name is.
const COLUMNS: [f32; 3] = [40., 84., 96.];

fn line(cells: [AnyElement; 4]) -> Div {
    let [rank, name, rating, record] = cells;
    let side = |width: f32, cell| div().w(px(width)).px(px(8.)).flex().justify_end().child(cell);
    div()
        .flex()
        .items_center()
        .child(side(COLUMNS[0], rank).flex_none())
        .child(div().flex_1().min_w_0().px(px(8.)).child(name))
        .child(side(COLUMNS[1], rating).flex_none())
        .child(side(COLUMNS[2], record).flex_none())
}

impl Rankings {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let mut this = Self { board: None, failed: false, focus: cx.focus_handle() };
        this.load(cx);
        this
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        self.failed = false;
        let reply = store(cx).read(cx).client.chess_leaderboard();
        answer_quietly(reply, cx, |this: &mut Self, board, cx| {
            this.failed = board.is_none();
            let Some(board) = board else { return };
            let learned = Directory { people: board.people.clone(), ..Default::default() };
            rooms(cx).update(cx, |rooms, cx| rooms.learn(learned, cx));
            this.board = Some(board);
        });
    }

    fn standing(&self, one: &ChessStanding, cx: &mut Context<Self>) -> Div {
        let rooms = rooms(cx);
        let rooms = rooms.read(cx);
        let theme = cx.theme();
        let me = one.user_id == *rooms.me();
        let person = rooms.person(&one.user_id);
        let name = person.map_or("Someone", |person| person.name.as_ref());
        let name = if me { format!("{name} (you)") } else { name.to_string() };
        let faint = theme.text_tertiary;
        let rank = match one.rank {
            1 => "🥇".to_string(),
            2 => "🥈".into(),
            3 => "🥉".into(),
            rank => rank.to_string(),
        };
        line([
            div().text_color(faint).child(rank).into_any_element(),
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(person_avatar(person, px(22.)))
                .child(div().min_w_0().truncate().font_weight(FontWeight::MEDIUM).child(name))
                .into_any_element(),
            div()
                .flex()
                .child(div().font_weight(FontWeight::SEMIBOLD).child(one.rating.to_string()))
                // Fewer than ten games, so it's still settling.
                .when(one.provisional, |rating| {
                    rating.child(div().ml(px(2.)).text_color(faint).child("?"))
                })
                .into_any_element(),
            div()
                .text_color(theme.text_secondary)
                .child(format!("{}–{}–{}", one.wins, one.draws, one.losses))
                .into_any_element(),
        ])
        .py(px(7.))
        .border_t_1()
        .border_color(theme.border)
        .when(me, |row| row.bg(theme.accent_bg).rounded(px(8.)).border_color(theme.accent_bg))
    }
}

impl Render for Rankings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let middle = || div().flex().flex_col().items_center().gap(px(4.)).text_center();
        let body = match &self.board {
            None if self.failed => middle()
                .py(px(24.))
                .gap(px(8.))
                .text_size(px(13.))
                .text_color(theme.text_tertiary)
                .child("Couldn’t load the rankings.")
                .child(
                    Button::new("again", "Try again")
                        .kind(ButtonKind::Subtle)
                        .small()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.load(cx);
                            cx.notify();
                        })),
                ),
            None => {
                let row = |at: usize| Skeleton::new(("row", at), relative(1.), px(40.));
                div().flex().flex_col().gap(px(8.)).children((0..4).map(row))
            }
            Some(board) if board.standings.is_empty() => middle()
                .py(px(32.))
                .child(chess_mark(px(36.), cx))
                .child(div().mt(px(4.)).font_weight(FontWeight::MEDIUM).child("No rated games yet"))
                .child(
                    div()
                        .max_w(px(300.))
                        .text_size(px(13.))
                        .line_height(px(19.5))
                        .text_color(theme.text_tertiary)
                        .child(
                            "Challenge someone from the + button in any conversation. Rated games \
                             put you on this list.",
                        ),
                ),
            Some(board) => {
                let (rows, mine) = (board.standings.clone(), board.me.clone());
                let mine = mine.filter(|me| !rows.iter().any(|one| one.user_id == me.user_id));
                let head = |text: &'static str| div().child(text).into_any_element();
                let head = line([head("#"), head("PLAYER"), head("RATING"), head("W–D–L")])
                    .pb(px(4.))
                    .text_size(px(11.5))
                    .line_height(px(17.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_tertiary);
                let rows: Vec<_> = rows.iter().map(|one| self.standing(one, cx)).collect();
                div()
                    .text_size(px(13.5))
                    .line_height(px(20.))
                    .child(head)
                    .children(rows)
                    .children(mine.map(|me| {
                        div()
                            .mt(px(12.))
                            .pt(px(12.))
                            .border_t_1()
                            .border_color(theme.border)
                            .text_size(px(13.))
                            .text_color(theme.text_secondary)
                            .child(format!("You’re ranked #{} with {}.", me.rank, me.rating))
                    }))
            }
        };
        super::holds(&self.focus).child(
            DialogFrame::new("Chess rankings")
                .description("Elo for rated games in this workspace. Everyone starts at 1200.")
                .child(body),
        )
    }
}
