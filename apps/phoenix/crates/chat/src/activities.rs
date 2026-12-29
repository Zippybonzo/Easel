//! The composer's "+": pictures, and things to do together. Chess is the only one so far.

use crate::composer::Composer;
use crate::dialogs::{ChatDialog, RoomDialog, open_dialog, open_room_dialog};
use crate::rooms::{Rooms, RoomsEvent, rooms};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, DismissEvent, Div, Entity, EntityId,
    EventEmitter, FocusHandle, Focusable, FontWeight, Global, InteractiveElement, IntoElement,
    ParentElement, Pixels, Render, Role, SharedString, Stateful, StatefulInteractiveElement,
    Styled, Subscription, Task, TimedTransformation, Transformation, WeakEntity, Window, div,
    prelude::FluentBuilder, px, radians, size, svg,
};
use phoenix_core::{Route, go, now, store};
use phoenix_model::{ChessGame, ChessStatus, ChessTurn, ChessTurns, Directory};
use phoenix_ui::motion::{self, ease_spatial};
use phoenix_ui::{ActiveTheme, IconName, Place, Spot, icon, open_popover, tooltip};
use std::sync::Arc;
use std::time::Duration;

/// A clock can run out with nobody touching anything, so games under way are looked at again.
const LOOK_AGAIN: Duration = Duration::from_secs(60);

/// This person's games of chess under way, and whose move each is.
pub(crate) struct Turns {
    games: Vec<ChessTurn>,
    loaded: bool,
    asking: Task<()>,
    again: Task<()>,
    _subscription: Subscription,
}

struct Current(EntityId, Entity<Turns>);
impl Global for Current {}

pub(crate) fn turns(cx: &mut App) -> Entity<Turns> {
    let rooms = rooms(cx);
    if let Some(Current(of, turns)) = cx.try_global::<Current>()
        && *of == rooms.entity_id()
    {
        return turns.clone();
    }
    let turns = cx.new(|cx| Turns::new(&rooms, cx));
    cx.set_global(Current(rooms.entity_id(), turns.clone()));
    turns
}

impl Turns {
    fn new(rooms: &Entity<Rooms>, cx: &mut Context<Self>) -> Self {
        let subscription = cx.subscribe(rooms, |this, _, event, cx| {
            if matches!(event, RoomsEvent::ChessTurn) {
                this.ask(cx);
            }
        });
        let mut this = Self {
            games: Vec::new(),
            loaded: false,
            asking: Task::ready(()),
            again: Task::ready(()),
            _subscription: subscription,
        };
        this.ask(cx);
        this
    }

    fn ask(&mut self, cx: &mut Context<Self>) {
        let reply = store(cx).read(cx).client.chess_turns();
        self.asking = cx.spawn(async move |this, cx: &mut AsyncApp| {
            // Offline or signed out: what's here stays.
            let Ok(ChessTurns { games, people }) = reply.await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                let learned = Directory { people, ..Default::default() };
                rooms(cx).update(cx, |rooms, cx| rooms.learn(learned, cx));
                this.loaded = true;
                this.set(games, cx);
            });
        });
    }

    fn set(&mut self, games: Vec<ChessTurn>, cx: &mut Context<Self>) {
        self.again = match games.is_empty() {
            true => Task::ready(()),
            false => cx.spawn(async move |this, cx: &mut AsyncApp| {
                cx.background_executor().timer(LOOK_AGAIN).await;
                let _ = this.update(cx, |this, cx| this.ask(cx));
            }),
        };
        if self.games != games {
            self.games = games;
            cx.notify();
        }
    }

    /// A game moved on, so the list can keep in step without asking.
    pub fn note(&mut self, game: &ChessGame, me: &Arc<str>, cx: &mut Context<Self>) {
        let mine = [&game.white_id, &game.black_id].into_iter().any(|id| id.as_ref() == Some(me));
        if !self.loaded || !mine {
            return;
        }
        let known = self.games.iter().position(|turn| turn.game_id == game.id);
        match known {
            Some(at) if game.status != ChessStatus::Active => {
                self.games.remove(at);
                cx.notify();
            }
            Some(at) => {
                let white = game.white_id.as_ref() == Some(me);
                let turn = &mut self.games[at];
                let now = (white == game.ply.is_multiple_of(2), game.deadline_at);
                if (turn.your_move, turn.deadline_at) != now {
                    (turn.your_move, turn.deadline_at) = now;
                    cx.notify();
                }
            }
            None if game.status == ChessStatus::Active => self.ask(cx),
            None => {}
        }
    }

    fn waiting(&self) -> impl Iterator<Item = &ChessTurn> {
        self.games.iter().filter(|turn| turn.your_move)
    }
}

/// A dot that breathes beside whoever is to move. The window animates it by itself, so a game left
/// on screen costs nothing.
pub(crate) fn turn_dot(cx: &App) -> impl IntoElement + use<> {
    const DOT: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4"/></svg>"#;
    let small = Transformation::scale(size(0.8, 0.8)).with_alpha(0.35);
    let breath = TimedTransformation::new(Duration::from_millis(800))
        .to(small)
        .with_easing(gpui_kit::Easing::EaseInOut)
        .alternate();
    svg()
        .data(DOT)
        .size(px(8.))
        .flex_none()
        .text_color(cx.theme().accent_fill)
        .with_timed_transformation(breath)
}

/// The knight on its tile, which stands for chess everywhere.
pub(crate) fn chess_mark(side: Pixels, cx: &App) -> Div {
    let theme = cx.theme();
    let big = side > px(30.);
    mark("Knight", side, if big { px(20.) } else { px(14.) })
        .rounded(if big { px(10.) } else { px(6.) })
        .bg(theme.accent_bg)
        .text_color(theme.accent_text)
}

fn mark(name: IconName, side: Pixels, glyph: Pixels) -> Div {
    div()
        .size(side)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .child(icon(name).size(glyph))
}

pub(crate) fn plus_button(
    spot: &Spot,
    room: &Arc<str>,
    can_upload: bool,
    window: &mut Window,
    cx: &mut Context<Composer>,
) -> AnyElement {
    let theme = cx.theme().clone();
    let waiting = turns(cx).read(cx).waiting().count();
    let open = spot.is_open();
    // It only turns when it's opened or closed, not each time a conversation comes on screen.
    let was = window.use_keyed_state("plus-was-open", cx, |_, _| (open, 0usize));
    let (last, turn) = *was.read(cx);
    let turn = turn + (last != open) as usize;
    if last != open {
        was.update(cx, |was, _| *was = (open, turn));
    }
    let glyph = svg().path("ui/Plus").size(px(18.)).text_color(if open {
        theme.text_primary
    } else {
        theme.text_tertiary
    });
    let angle = move |t: f32| radians(135f32.to_radians() * if open { t } else { 1. - t });
    let glyph = match turn {
        0 => glyph.into_any_element(),
        _ => motion::arrive(
            glyph,
            ("plus", turn),
            motion::PANEL,
            ease_spatial,
            move |glyph, t| glyph.with_transformation(Transformation::rotate(angle(t))),
            cx,
        ),
    };
    let label: SharedString = match waiting {
        0 => "Add pictures or start an activity".into(),
        1 => "Add, 1 chess game waiting for your move".into(),
        many => format!("Add, {many} chess games waiting for your move").into(),
    };
    let badge = (waiting > 0).then(|| {
        div()
            .absolute()
            .top(px(-3.))
            .right(px(-3.))
            .h(px(15.))
            .min_w(px(15.))
            .px(px(4.))
            .flex()
            .items_center()
            .justify_center()
            .rounded(px(8.))
            .bg(theme.danger_fill)
            .shadow(vec![gpui_kit::BoxShadow {
                spread_radius: px(2.),
                ..gpui_kit::BoxShadow::new(px(0.), px(0.), theme.bg_primary)
            }])
            .text_color(gpui_kit::Hsla::white())
            .text_size(px(10.))
            .line_height(px(15.))
            .font_weight(FontWeight::BOLD)
            .child(waiting.to_string())
    });
    let (wash, ring) = (theme.bg_hover, theme.focus_ring());
    let (at, room) = (spot.clone(), room.clone());
    div()
        .id("plus")
        .role(Role::Button)
        .aria_label(label)
        .tab_index(0)
        .focus_visible(move |s| s.shadow(ring.clone()))
        .relative()
        .size(px(32.))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(8.))
        .cursor_pointer()
        .when(open, |button| button.bg(wash))
        .hover(move |s| s.bg(wash))
        .when(!open, |button| button.tooltip(tooltip("Add pictures or start an activity")))
        .child(spot.mark())
        .child(glyph)
        .children(badge)
        .on_click(cx.listener(move |_, _, window, cx| {
            let composer = cx.weak_entity();
            let menu = cx.new(|cx| PlusMenu::new(room.clone(), composer, can_upload, cx));
            // The icon turns back once the menu has gone.
            cx.observe_release(&menu, |_, _, cx| cx.notify()).detach();
            open_popover(Place::above(&at), menu, window, cx);
            cx.notify();
        }))
        .into_any_element()
}

struct PlusMenu {
    room: Arc<str>,
    composer: WeakEntity<Composer>,
    can_upload: bool,
    can_play: bool,
    focus: FocusHandle,
    _subscription: Subscription,
}

impl EventEmitter<DismissEvent> for PlusMenu {}

impl Focusable for PlusMenu {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl PlusMenu {
    fn new(
        room: Arc<str>,
        composer: WeakEntity<Composer>,
        can_upload: bool,
        cx: &mut Context<Self>,
    ) -> Self {
        let turns = turns(cx);
        let can_play = rooms(cx).read(cx).room(&room).is_some_and(|room| room.can_post);
        Self {
            room,
            composer,
            can_upload,
            can_play,
            focus: cx.focus_handle(),
            _subscription: cx.observe(&turns, |_, _, cx| cx.notify()),
        }
    }

    fn row(&self, id: impl Into<gpui_kit::ElementId>, cx: &App) -> Stateful<Div> {
        let theme = cx.theme();
        let (wash, ring) = (theme.bg_hover, theme.focus_ring());
        div()
            .id(id)
            .role(Role::Button)
            .tab_index(0)
            .focus_visible(move |s| s.shadow(ring.clone()))
            .w_full()
            .px(px(8.))
            .py(px(6.))
            .flex()
            .items_center()
            .gap(px(10.))
            .rounded(px(8.))
            .cursor_pointer()
            .hover(move |s| s.bg(wash))
    }

    fn heading(text: &'static str, cx: &App) -> Div {
        div()
            .px(px(8.))
            .pb(px(4.))
            .pt(px(8.))
            .text_size(px(12.))
            .line_height(px(18.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(cx.theme().text_tertiary)
            .child(text)
    }

    fn waiting(&self, turn: &ChessTurn, cx: &Context<Self>) -> Stateful<Div> {
        let theme = cx.theme();
        let rooms = rooms_of(cx);
        let who = rooms.read(cx).person(&turn.opponent_id);
        let who = format!("vs {}", who.map_or("someone", |person| person.name.as_ref()));
        let left = turn.deadline_at.map(|at| crate::chess::clock_words(at - now() * 1000));
        let (room, message) = (turn.room_id.clone(), turn.message_id.clone());
        self.row(SharedString::from(format!("turn-{}", turn.game_id)), cx)
            .aria_label(who.clone())
            .gap(px(8.))
            .text_size(px(13.))
            .line_height(px(19.5))
            .child(turn_dot(cx))
            .child(div().flex_1().min_w_0().truncate().child(who))
            .children(
                left.map(|left| {
                    div().text_size(px(12.)).text_color(theme.text_tertiary).child(left)
                }),
            )
            .on_click(cx.listener(move |_, _, _, cx| {
                cx.emit(DismissEvent);
                match &message {
                    Some(message) => {
                        rooms.update(cx, |rooms, cx| rooms.open_at(&room, message, cx));
                    }
                    None => go(Route::Chat(Some(room.clone())), cx),
                }
            }))
    }
}

/// The rooms, from somewhere that can only read. They're there whenever a conversation is.
fn rooms_of(cx: &App) -> Entity<Rooms> {
    crate::rooms::started(cx).expect("a conversation is open")
}

impl Render for PlusMenu {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let turns = turns(cx);
        let waiting: Vec<_> = turns.read(cx).waiting().cloned().collect();
        let yours = (!waiting.is_empty()).then(|| {
            div()
                .mb(px(4.))
                .pb(px(4.))
                .border_b_1()
                .border_color(theme.border)
                .child(Self::heading("YOUR MOVE", cx))
                .children(waiting.iter().map(|turn| self.waiting(turn, cx)))
        });
        let upload = self
            .row("upload", cx)
            .aria_label("Upload pictures")
            .when(!self.can_upload, |row| row.opacity(0.5).cursor_default())
            .child(
                mark("ImagePlus", px(36.), px(18.))
                    .rounded(px(10.))
                    .bg(theme.bg_hover)
                    .text_color(theme.text_secondary),
            )
            .child(div().font_weight(FontWeight::MEDIUM).child("Upload pictures"))
            .when(self.can_upload, |row| {
                row.on_click(cx.listener(|this, _, _, cx| {
                    cx.emit(DismissEvent);
                    let _ = this.composer.update(cx, |composer, cx| composer.choose_pictures(cx));
                }))
            });
        let chess = self
            .row("chess", cx)
            .aria_label("Chess")
            .py(px(8.))
            .child(chess_mark(px(36.), cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(div().font_weight(FontWeight::MEDIUM).child("Chess"))
                    .child(
                        div()
                            .text_size(px(12.5))
                            .line_height(px(17.))
                            .text_color(theme.text_tertiary)
                            .child(
                                "Challenge someone to a game. Everyone in the channel can watch, \
                                 and wins move your rating.",
                            ),
                    ),
            )
            .on_click(cx.listener(|this, _, window, cx| {
                cx.emit(DismissEvent);
                // After the menu has closed, or closing it would take the dialog too.
                let room = this.room.clone();
                window.defer(cx, move |window, cx| {
                    open_room_dialog(RoomDialog::Chess, &room, window, cx);
                });
            }));
        let rankings = self
            .row("rankings", cx)
            .aria_label("Chess rankings")
            .text_size(px(13.))
            .text_color(theme.text_secondary)
            .child(icon("Medal").size(px(15.)).color(theme.text_tertiary))
            .child("Chess rankings")
            .on_click(cx.listener(|_, _, window, cx| {
                cx.emit(DismissEvent);
                window.defer(cx, |window, cx| {
                    open_dialog(ChatDialog::ChessRankings, window, cx);
                });
            }));
        div()
            .track_focus(&self.focus)
            .w(px(300.))
            .p(px(6.))
            .text_size(px(14.))
            .line_height(px(21.))
            .children(yours)
            .child(upload)
            .when(self.can_play, |menu| {
                menu.child(Self::heading("ACTIVITIES", cx)).child(chess).child(
                    div()
                        .mt(px(4.))
                        .pt(px(4.))
                        .border_t_1()
                        .border_color(theme.border)
                        .child(rankings),
                )
            })
    }
}
