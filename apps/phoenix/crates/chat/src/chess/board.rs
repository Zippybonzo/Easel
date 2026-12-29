//! The chessboard: draws a position, and lets the side to move pick a piece up by clicking or
//! dragging it. Only legal moves can be made, but it decides nothing: whoever shows it is told
//! about the move, and the server has the last word.

use super::pieces;
use super::review::Grade;
use super::rules::{self, Board, Color, File, Piece, Rank, Square, piece_name};
use gpui_kit::{
    AnyElement, App, BorderStyle, Bounds, Context, CursorStyle, DispatchPhase, Div, EventEmitter,
    FocusHandle, Focusable, FontWeight, Hitbox, HitboxBehavior, Hsla, InteractiveElement,
    IntoElement, KeyDownEvent, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent,
    ParentElement, PathBuilder, Pixels, Point, Render, Rgba, Role, SharedString,
    StatefulInteractiveElement, Styled, TextAlign, TextRun, TransformationMatrix, Window, canvas,
    div, fill, font, point, prelude::FluentBuilder, px, relative, rgb, rgba, size,
};
use phoenix_ui::motion::{self, ease_out};
use phoenix_ui::{ActiveTheme, SANS, icon};
use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};

const SLIDE: Duration = Duration::from_millis(140);
const PROMOTIONS: [(Piece, &str); 4] = [
    (Piece::Queen, "Queen"),
    (Piece::Rook, "Rook"),
    (Piece::Bishop, "Bishop"),
    (Piece::Knight, "Knight"),
];

/// Someone made a move.
pub(super) struct Played {
    pub from: Square,
    pub to: Square,
    pub promotion: Option<Piece>,
}

/// What to show.
#[derive(Clone, PartialEq)]
pub(super) struct Shows {
    pub board: Board,
    /// Who sits at the bottom.
    pub seat: Color,
    /// Who may move here, if anyone.
    pub mover: Option<Color>,
    pub last: Option<(Square, Square)>,
    /// How many moves led here. A piece only slides when this goes up by one.
    pub ply: usize,
    /// What the engine would do.
    pub arrow: Option<(Square, Square)>,
    /// How good the move that landed here was.
    pub grade: Option<(Square, Grade)>,
}

struct Drag {
    from: Square,
    began: Point<Pixels>,
    at: Point<Pixels>,
    moved: bool,
    /// The piece was already held when it was pressed.
    again: bool,
}

pub(super) struct BoardView {
    shows: Shows,
    held: Option<Square>,
    promoting: Option<(Square, Square)>,
    drag: Option<Drag>,
    /// When the last move was seen being made.
    slid: Option<Instant>,
    /// A move made by dragging is already where it was dropped, so it doesn't slide there again.
    dropped: Option<(Square, Square)>,
    bounds: Rc<Cell<Bounds<Pixels>>>,
    focus: FocusHandle,
}

impl EventEmitter<Played> for BoardView {}

impl Focusable for BoardView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// The two colours of the squares, and of those two after a move.
fn palette(dark: bool) -> [[Rgba; 2]; 2] {
    match dark {
        false => [[rgb(0xecebd2), rgb(0x6f9a6b)], [rgb(0xf5f27f), rgb(0xc8d44a)]],
        true => [[rgb(0xd9d8c0), rgb(0x5b8259)], [rgb(0xd8d36a), rgb(0xa9b53f)]],
    }
}

fn is_dark(square: Square) -> bool {
    (square.file() as usize + square.rank() as usize) % 2 == 0
}

/// Where a square is, in eighths from the top left.
fn cell(square: Square, seat: Color) -> (f32, f32) {
    let (file, rank) = (square.file() as usize as f32, square.rank() as usize as f32);
    if seat == Color::White { (file, 7. - rank) } else { (7. - file, rank) }
}

pub(super) fn grade_color(grade: Grade) -> Hsla {
    let color = match grade {
        Grade::Best => 0x2f9461,
        Grade::Excellent => 0x4fa774,
        Grade::Good => 0x8a9a86,
        Grade::Inaccuracy => 0xe0a526,
        Grade::Mistake => 0xe3742a,
        Grade::Blunder => 0xd63d36,
    };
    rgb(color).into()
}

/// A grade's round mark: a tick, or what chess notation writes.
pub(super) fn grade_mark(grade: Grade, size: Pixels) -> Div {
    let ink: Hsla = match grade {
        Grade::Inaccuracy => rgb(0x3a2800).into(),
        _ => Hsla::white(),
    };
    let mark = div()
        .size(size)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded_full()
        .bg(grade_color(grade))
        .text_color(ink)
        .text_size(size * 0.56)
        .line_height(size)
        .font_weight(FontWeight::EXTRA_BOLD);
    match (grade, grade.mark()) {
        (Grade::Best | Grade::Excellent, _) => {
            mark.child(icon("Check").size(size * 0.66).color(ink))
        }
        (_, "") => mark.child("•"),
        (_, text) => mark.child(text),
    }
}

impl BoardView {
    pub fn new(shows: Shows, cx: &mut Context<Self>) -> Self {
        Self {
            shows,
            held: None,
            promoting: None,
            drag: None,
            slid: None,
            dropped: None,
            bounds: Rc::default(),
            focus: cx.focus_handle(),
        }
    }

    pub fn show(&mut self, shows: Shows, cx: &mut Context<Self>) {
        if self.shows == shows {
            return;
        }
        let moved = self.shows.board != shows.board;
        // Only a move made while someone watches slides. Opening a game or stepping back doesn't.
        if moved {
            let next = shows.ply == self.shows.ply + 1 && self.dropped != shows.last;
            self.slid = (next && !cx.reduce_motion()).then(Instant::now);
            self.dropped = None;
        }
        // A new position ends whatever was half done.
        if moved || shows.mover.is_none() {
            (self.held, self.promoting, self.drag) = (None, None, None);
        }
        self.shows = shows;
        cx.notify();
    }

    /// Puts down whatever is held. False if nothing was.
    pub fn let_go(&mut self, cx: &mut Context<Self>) -> bool {
        let held = self.held.take().is_some() | self.promoting.take().is_some();
        if held {
            cx.notify();
        }
        held
    }

    fn may_move(&self) -> bool {
        self.shows.mover == Some(self.shows.board.side_to_move())
    }

    /// Where the piece on a square may go.
    fn targets(&self, from: Square) -> Vec<Square> {
        if !self.may_move() {
            return Vec::new();
        }
        let board = &self.shows.board;
        let own = rules::legal(board).into_iter().filter(|play| play.from == from);
        own.map(|play| rules::squares(board, play).1).collect()
    }

    fn square_at(&self, at: Point<Pixels>) -> Option<Square> {
        let bounds = self.bounds.get();
        if !bounds.contains(&at) {
            return None;
        }
        let part = |from: Pixels, whole: Pixels| ((from / whole * 8.) as usize).min(7);
        let col = part(at.x - bounds.left(), bounds.size.width);
        let row = part(at.y - bounds.top(), bounds.size.height);
        let (file, rank) = match self.shows.seat {
            Color::White => (col, 7 - row),
            Color::Black => (7 - col, row),
        };
        Some(Square::new(File::index(file), Rank::index(rank)))
    }

    /// Moves, or asks what the pawn becomes first.
    fn attempt(&mut self, from: Square, to: Square, dragged: bool, cx: &mut Context<Self>) -> bool {
        if !self.targets(from).contains(&to) {
            return false;
        }
        let last = to.rank() == Rank::First || to.rank() == Rank::Eighth;
        if last && self.shows.board.piece_on(from) == Some(Piece::Pawn) {
            self.promoting = Some((from, to));
        } else {
            self.held = None;
            self.dropped = dragged.then_some((from, to));
            cx.emit(Played { from, to, promotion: None });
        }
        cx.notify();
        true
    }

    fn press(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        cx.stop_propagation();
        window.focus(&self.focus, cx);
        if self.promoting.is_some() {
            return;
        }
        let Some(square) = self.square_at(event.position) else {
            return;
        };
        let again = self.held == Some(square);
        if let Some(held) = self.held
            && !again
            && self.attempt(held, square, false, cx)
        {
            return;
        }
        let own = !self.targets(square).is_empty();
        self.held = own.then_some(square);
        self.drag = own.then_some(Drag {
            from: square,
            began: event.position,
            at: event.position,
            moved: false,
            again,
        });
        cx.notify();
    }

    fn drag_to(&mut self, at: Point<Pixels>, cx: &mut Context<Self>) {
        if let Some(drag) = &mut self.drag {
            drag.at = at;
            let away = at - drag.began;
            drag.moved |= away.x.abs().max(away.y.abs()) > px(4.);
            cx.notify();
        }
    }

    fn release(&mut self, at: Point<Pixels>, cx: &mut Context<Self>) {
        let Some(drag) = self.drag.take() else {
            return;
        };
        cx.notify();
        let to = self.square_at(at);
        if !drag.moved {
            // A click picks the piece up, or puts it down if it was already held.
            if drag.again {
                self.held = None;
            }
        } else if to != Some(drag.from) {
            let made = to.is_some_and(|to| self.attempt(drag.from, to, true, cx));
            if !made {
                self.held = None;
            }
        }
    }

    fn promotion(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let (from, to) = self.promoting?;
        let theme = cx.theme().clone();
        let color = self.shows.board.side_to_move();
        let choice = |at: usize, piece: Piece, name: &'static str| {
            let square = palette(theme.dark)[0][at % 2];
            div()
                .id(name)
                .role(Role::Button)
                .aria_label(name)
                .size(px(52.))
                .rounded(px(8.))
                .bg(square)
                .cursor_pointer()
                .hover(|s| s.opacity(0.88))
                .child(piece_picture(piece, color, px(52.)))
                .on_click(cx.listener(move |this, _, _, cx| {
                    (this.promoting, this.held) = (None, None);
                    cx.emit(Played { from, to, promotion: Some(piece) });
                    cx.notify();
                }))
        };
        let choices =
            PROMOTIONS.iter().enumerate().map(|(at, &(piece, name))| choice(at, piece, name));
        let card = div()
            .px(px(12.))
            .py(px(10.))
            .flex()
            .flex_col()
            .items_center()
            .gap(px(8.))
            .rounded(px(10.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .text_size(px(12.))
            .line_height(px(18.))
            .child(div().text_color(theme.text_secondary).child("Promote to"))
            .child(div().flex().gap(px(6.)).children(choices))
            .child(
                div()
                    .id("cancel")
                    .role(Role::Button)
                    .aria_label("Cancel")
                    .text_color(theme.text_tertiary)
                    .cursor_pointer()
                    .hover(move |s| s.text_color(theme.text_secondary))
                    .child("Cancel")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.let_go(cx);
                    })),
            );
        let cover = div()
            .absolute()
            .inset_0()
            .occlude()
            .flex()
            .items_center()
            .justify_center()
            .rounded(px(6.))
            .bg(rgba(0x00000059))
            .child(card);
        Some(motion::fade_in(cover, "promote", cx))
    }
}

/// A piece by itself, off the board.
pub(super) fn piece_picture(piece: Piece, color: Color, side: Pixels) -> impl IntoElement {
    canvas(
        |_, _, _| {},
        move |bounds, _, window, cx| {
            pieces::paint(piece, color, bounds, Some(px(1.)), window, cx);
        },
    )
    .size(side)
}

/// One of the pieces a side has taken, small.
pub(super) fn taken_picture(piece: Piece, color: Color) -> impl IntoElement {
    canvas(
        |_, _, _| {},
        move |bounds, _, window, cx| {
            // The shape fills a square of the board, which leaves a gap around it.
            let side = px(18.);
            let at = Bounds::centered_at(bounds.center(), size(side, side));
            pieces::paint(piece, color, at, None, window, cx);
        },
    )
    .w(px(11.))
    .h(px(15.))
    .flex_none()
}

/// Everything there is to draw, as it was when the frame was made.
struct Drawing {
    shows: Shows,
    held: Option<Square>,
    targets: Vec<Square>,
    movable: Vec<Square>,
    check: Option<Square>,
    drag: Option<(Square, Point<Pixels>)>,
    over: Option<Square>,
    /// How far along the last move is, from 0 to 1.
    slide: f32,
    dark: bool,
}

const GLOW: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><radialGradient id="g" cx="50" cy="50" r="70.7" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#000" stop-opacity=".95"/><stop offset=".45" stop-color="#000" stop-opacity=".55"/><stop offset=".75" stop-color="#000" stop-opacity="0"/></radialGradient><path d="M0 0h100v100H0z" fill="url(#g)"/></svg>"##;

impl Drawing {
    fn paint(&self, bounds: Bounds<Pixels>, hitbox: &Hitbox, window: &mut Window, cx: &mut App) {
        let side = bounds.size.width / 8.;
        let whole = bounds.size.width;
        let at = |square: Square| {
            let (x, y) = cell(square, self.shows.seat);
            Bounds::new(bounds.origin + point(side * x, side * y), size(side, side))
        };
        let colors = palette(self.dark);
        let round = |square: Square| {
            // The board's own corners are rounded.
            let (x, y) = cell(square, self.shows.seat);
            let on = |yes: bool| if yes { px(6.) } else { px(0.) };
            gpui_kit::Corners {
                top_left: on((x, y) == (0., 0.)),
                top_right: on((x, y) == (7., 0.)),
                bottom_left: on((x, y) == (0., 7.)),
                bottom_right: on((x, y) == (7., 7.)),
            }
        };
        window.paint_quad(gpui_kit::quad(
            bounds.dilate(px(1.)),
            px(7.),
            rgba(0x0000002e),
            px(0.),
            Hsla::transparent_black(),
            BorderStyle::Solid,
        ));
        let board = &self.shows.board;
        for square in Square::ALL {
            let bounds = at(square);
            let last = self.shows.last.is_some_and(|(from, to)| square == from || square == to);
            let shade = is_dark(square) as usize;
            let mut wash = |color: Hsla| {
                window.paint_quad(fill(bounds, color).corner_radii(round(square)));
            };
            wash(colors[last as usize][shade].into());
            if self.held == Some(square) {
                wash(rgba(0x3c82e661).into());
            }
            let aim = self.targets.contains(&square);
            if aim && self.over == Some(square) {
                wash(rgba(0x143c1e3d).into());
            }
            if self.check == Some(square) {
                let (red, unit) = (rgb(0xeb3c3c).into(), TransformationMatrix::unit());
                let _ = window.paint_svg(bounds, "chess/check".into(), Some(GLOW), unit, red, cx);
            }
        }
        self.coordinates(bounds, &colors[0], window, cx);
        let (sliding, slide) = (self.sliding(), self.slide);
        let still = |square: &Square| !sliding.iter().any(|(_, to)| to == square);
        let grabbed = self.drag.map(|(from, _)| from);
        let drop = whole * 0.003;
        for square in board.occupied().iter().filter(still) {
            if grabbed == Some(square) {
                continue;
            }
            if let (Some(piece), Some(color)) = (board.piece_on(square), board.color_on(square)) {
                pieces::paint(piece, color, at(square), Some(drop), window, cx);
            }
        }
        for &square in &self.targets {
            let bounds = at(square);
            let (green, ring) = (rgba(0x143c1e52), rgba(0x143c1e61));
            if board.color_on(square).is_some() {
                window.paint_quad(gpui_kit::quad(
                    bounds,
                    side / 2.,
                    Hsla::transparent_black(),
                    whole * 0.009,
                    ring,
                    BorderStyle::Solid,
                ));
            } else {
                let dot = Bounds::centered_at(bounds.center(), size(side * 0.32, side * 0.32));
                window.paint_quad(fill(dot, green).corner_radii(side * 0.16));
            }
        }
        // A piece on its way crosses its neighbours, so it's drawn after them.
        for (from, to) in sliding {
            let (Some(piece), Some(color)) = (board.piece_on(to), board.color_on(to)) else {
                continue;
            };
            let (start, end) = (at(from).origin, at(to).origin);
            let way = start + point((end.x - start.x) * slide, (end.y - start.y) * slide);
            let bounds = Bounds::new(way, size(side, side));
            pieces::paint(piece, color, bounds, Some(drop), window, cx);
        }
        if let Some((from, to)) = self.shows.arrow {
            self.arrow(at(from).center(), at(to).center(), side, window);
        }
        if let Some((from, pointer)) = self.drag
            && let (Some(piece), Some(color)) = (board.piece_on(from), board.color_on(from))
        {
            let big = side * 1.12;
            let middle = pointer - point(px(0.), side * 0.05);
            let bounds = Bounds::centered_at(middle, size(big, big));
            pieces::paint(piece, color, bounds, Some(px(5.)), window, cx);
        }
        let pointer = window.mouse_position();
        if self.drag.is_some() {
            window.set_window_cursor_style(CursorStyle::ClosedHand);
        } else if self.movable.iter().chain(&self.targets).any(|&own| at(own).contains(&pointer)) {
            window.set_cursor_style(CursorStyle::OpenHand, hitbox);
        }
    }

    /// The pieces the last move set going: the rook too, when castling.
    fn sliding(&self) -> Vec<(Square, Square)> {
        let Some((from, to)) = self.shows.last.filter(|_| self.slide < 1.) else {
            return Vec::new();
        };
        let mut out = vec![(from, to)];
        let span = to.file() as i8 - from.file() as i8;
        if self.shows.board.piece_on(to) == Some(Piece::King) && span.abs() == 2 {
            let (corner, beside) = if span > 0 { (File::H, File::F) } else { (File::A, File::D) };
            out.push((Square::new(corner, to.rank()), Square::new(beside, to.rank())));
        }
        out
    }

    fn coordinates(
        &self,
        bounds: Bounds<Pixels>,
        colors: &[Rgba; 2],
        window: &mut Window,
        cx: &mut App,
    ) {
        let side = bounds.size.width / 8.;
        let size = (bounds.size.width * 0.026).max(px(7.));
        let mut write = |text: SharedString, square: Square, end: bool| {
            let color: Hsla = colors[1 - is_dark(square) as usize].into();
            let run = TextRun {
                len: text.len(),
                font: gpui_kit::Font { weight: FontWeight::SEMIBOLD, ..font(SANS) },
                color: color.opacity(0.75),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            let line = window.text_system().shape_line(text, size, &[run], None);
            let (x, y) = cell(square, self.shows.seat);
            let corner = bounds.origin + point(side * x, side * y);
            let at = match end {
                false => corner + point(side * 0.05, side * 0.03),
                true => corner + point(side * 0.95 - line.width(), side * 0.97 - size),
            };
            let _ = line.paint(at, size, TextAlign::Left, None, window, cx);
        };
        let (left, foot) = match self.shows.seat {
            Color::White => (File::A, Rank::First),
            Color::Black => (File::H, Rank::Eighth),
        };
        for rank in Rank::ALL {
            write((rank as usize + 1).to_string().into(), Square::new(left, rank), false);
        }
        for file in File::ALL {
            write(file.to_string().into(), Square::new(file, foot), true);
        }
    }

    /// Off the middle of both squares, so the piece that would move stays readable.
    fn arrow(
        &self,
        from: Point<Pixels>,
        to: Point<Pixels>,
        side: Pixels,
        window: &mut Window,
    ) {
        let away = to - from;
        let length = f32::from(away.x).hypot(away.y.into()).max(1.);
        let (ux, uy) = (f32::from(away.x) / length, f32::from(away.y) / length);
        let along = |from: Point<Pixels>, by: f32, across: f32| {
            from + point(side * (ux * by - uy * across), side * (uy * by + ux * across))
        };
        let (start, tip) = (along(from, 0.18, 0.), along(to, -0.12, 0.));
        let neck = along(tip, -0.4, 0.);
        let mut path = PathBuilder::fill();
        path.move_to(along(start, 0., 0.075));
        path.line_to(along(neck, 0., 0.075));
        path.line_to(along(neck, 0., 0.27));
        path.line_to(tip);
        path.line_to(along(neck, 0., -0.27));
        path.line_to(along(neck, 0., -0.075));
        path.line_to(along(start, 0., -0.075));
        path.close();
        if let Ok(path) = path.build() {
            // Cool, so it never reads as one of the warm squares a move leaves.
            window.paint_path(path, Hsla::from(rgb(0x2678d8)).opacity(0.78));
        }
    }
}

impl Render for BoardView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let slide = self.slid.map_or(1., |since| since.elapsed().div_duration_f32(SLIDE).min(1.));
        if slide < 1. {
            window.request_animation_frame();
        } else {
            self.slid = None;
        }
        let board = &self.shows.board;
        let mut movable: Vec<_> = Vec::new();
        if self.may_move() {
            movable.extend(rules::legal(board).iter().map(|play| play.from));
            movable.dedup();
        }
        let checked = !board.checkers().is_empty();
        let drag = self.drag.as_ref().map(|drag| (drag.from, drag.at));
        let over = self.drag.as_ref().filter(|drag| drag.moved).map(|drag| drag.at);
        let drawing = Drawing {
            shows: self.shows.clone(),
            held: self.held,
            targets: self.held.map(|held| self.targets(held)).unwrap_or_default(),
            movable,
            check: checked.then(|| board.king(board.side_to_move())),
            drag,
            over: over.and_then(|at| self.square_at(at)),
            slide: ease_out(slide),
            dark: cx.theme().dark,
        };
        let (bounds, this) = (self.bounds.clone(), cx.entity());
        let dragging = self.drag.is_some();
        let picture = canvas(
            move |at, window, _| {
                bounds.set(at);
                window.insert_hitbox(at, HitboxBehavior::Normal)
            },
            move |at, hitbox, window, cx| {
                drawing.paint(at, &hitbox, window, cx);
                if !dragging {
                    return;
                }
                // Followed over the whole window, so a piece can be dragged off the board.
                let board = this.clone();
                window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        board.update(cx, |board, cx| board.drag_to(event.position, cx));
                        cx.stop_propagation();
                    }
                });
                window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        this.update(cx, |board, cx| board.release(event.position, cx));
                    }
                });
            },
        )
        .size_full();
        let mover = self.shows.mover;
        let says = match self.shows.last.and_then(|(_, to)| board.piece_on(to).zip(Some(to))) {
            Some((piece, to)) => format!("Chessboard. Last move: {} to {to}", piece_name(piece)),
            None => "Chessboard".into(),
        };
        let grade = self.shows.grade.map(|(square, grade)| {
            let (x, y) = cell(square, self.shows.seat);
            let side = self.bounds.get().size.width / 8.;
            let mark = div()
                .absolute()
                .left(relative((x + 0.56) / 8.))
                .top(relative((y + 0.04) / 8.))
                .rounded_full()
                .p(side * 0.02)
                .bg(rgba(0xffffffeb))
                .child(grade_mark(grade, (side * 0.38).max(px(10.))));
            let key = format!("grade-{square}-{}", self.shows.ply);
            motion::fade_in(mark, SharedString::from(key), cx)
        });
        div()
            .id("board")
            .track_focus(&self.focus)
            .role(Role::Image)
            .aria_label(says)
            .relative()
            .w_full()
            .aspect_square()
            .when(mover.is_some(), |board| {
                board.on_key_down(cx.listener(|this, event: &KeyDownEvent, _, cx| {
                    if event.keystroke.key == "escape" && this.let_go(cx) {
                        cx.stop_propagation();
                    }
                }))
            })
            .on_mouse_down(MouseButton::Left, cx.listener(Self::press))
            .child(picture)
            .children(grade)
            .children(self.promotion(cx))
    }
}
