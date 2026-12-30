//! A board: a column for each group, with its rows as cards that can be dragged between them.

use crate::cards::{self, Face, Heights, Look, Now};
use crate::kind::{aggregation_name, kind_of, property_icon};
use crate::parts::{self, add_line, count, group_label, quiet_button};
use crate::surface::{BAR, Surface};
use crate::tiles::{Offsets, Seen, Tile, tiles};
use crate::{property, value};
use gpui_kit::{
    AnyElement, App, Context, DragMoveEvent, Entity, FontWeight, InteractiveElement, IntoElement,
    MouseButton, MouseDownEvent, MouseMoveEvent, ParentElement, Pixels, Point, Role, SharedString,
    StatefulInteractiveElement, Styled, Window, div, linear_color_stop, linear_gradient, point,
    prelude::FluentBuilder, px,
};
use phoenix_model::database::{Id, Property, RowGroup, View};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, EmptyState, MarksSpot, Menu, Place, Spot, motion,
};
use serde_json::{Map, Value, json};
use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

const COLUMN: f32 = 260.;
const SHUT: f32 = 40.;
const HIDDEN: f32 = 220.;
const BETWEEN: f32 = 16.;
/// The heading, and the space under it.
const HEAD: f32 = 32.;
const TOP: f32 = 40.;
/// Around the cards in a column, and between them.
const PAD: f32 = 4.;
const GAP: f32 = 8.;
const LINE: f32 = 32.;
/// Under the cards, for the scrollbar.
const FOOT: f32 = 16.;
const SLIDE: Duration = Duration::from_millis(120);
/// What a board's columns can be made from.
pub const COLUMNS: [&str; 5] = ["select", "status", "multi_select", "person", "checkbox"];

type Key = Arc<str>;

#[derive(Default)]
pub struct Board {
    laid: Option<Laid>,
    heights: Heights,
    held: Option<Held>,
    /// The column under the pointer, whose buttons show.
    hovered: Option<Key>,
    slides: Slides<(Key, Id)>,
    /// The card the keyboard is on.
    pub at: Option<Id>,
    /// Where menus hang from.
    spots: HashMap<Key, Spot>,
    adding: Spot,
}

/// Where everything is while nothing's being moved.
struct Laid {
    made_for: (u64, Id, bool),
    look: Look,
    columns: Rc<Vec<Column>>,
    width: f32,
    height: f32,
}

struct Column {
    x: f32,
    width: f32,
    what: What,
}

enum What {
    Cards(Cards),
    /// Folded to a strip.
    Shut(RowGroup),
    Hidden(Vec<RowGroup>),
    Add,
}

struct Cards {
    /// Without its rows, which are in `faces`.
    group: RowGroup,
    figure: Option<(SharedString, SharedString)>,
    faces: Vec<Face>,
    /// Each with the gap under it.
    offsets: Offsets,
    more: bool,
}

impl Cards {
    fn height(&self, can_edit: bool) -> f32 {
        let cards = self.offsets.total();
        let more = if self.more { LINE + GAP } else { 0. };
        let new = if can_edit { LINE } else { 0. };
        // The last gap goes when nothing follows it.
        let end = if new == 0. && cards + more > 0. { -GAP } else { 0. };
        (PAD * 2. + cards + more + new + end).max(40.)
    }
}

/// A card that's been picked up, by the pointer or from the keyboard.
struct Held {
    row: Id,
    from: Key,
    height: f32,
    /// Where the pointer has it; `None` when the arrow keys are moving it.
    grab: Option<Point<Pixels>>,
    /// The column it's over, and its place among that column's other cards.
    to: Option<(Key, usize)>,
}

pub struct DragCard {
    row: Id,
    from: Key,
    height: f32,
    grab: Rc<Cell<Point<Pixels>>>,
}

/// A card on its way to make room, or to take it back.
struct Slide {
    from: f32,
    to: f32,
    since: Instant,
}

impl Slide {
    fn at(&self, now: Instant) -> f32 {
        let part = now.duration_since(self.since).as_secs_f32() / SLIDE.as_secs_f32();
        self.from + (self.to - self.from) * motion::ease_out(part.min(1.))
    }
}

/// Every card or line that's moved over since something was picked up.
pub struct Slides<K>(HashMap<K, Slide>);

impl<K> Default for Slides<K> {
    fn default() -> Self {
        Self(HashMap::new())
    }
}

impl<K: std::hash::Hash + Eq> Slides<K> {
    pub fn clear(&mut self) {
        self.0.clear();
    }

    /// Where to draw it now, if `y` is where it belongs.
    pub fn place(&mut self, key: K, y: f32, window: &Window, cx: &App) -> f32 {
        if cx.reduce_motion() {
            return y;
        }
        let now = Instant::now();
        let slide = self.0.entry(key).or_insert(Slide { from: y, to: y, since: now });
        if slide.to.to_bits() != y.to_bits() {
            *slide = Slide { from: slide.at(now), to: y, since: now };
        }
        if now.duration_since(slide.since) < SLIDE {
            window.request_animation_frame();
        }
        slide.at(now)
    }
}

/// How a card steps about a board from the keyboard.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Way {
    Up,
    Down,
    Left,
    Right,
}

/// The next place from `at`, among columns of these lengths. A place is a column and how far
/// down it; `carried` lets it be one past the end, which is where a card can be put.
fn step(lengths: &[usize], at: (usize, usize), way: Way, carried: bool) -> (usize, usize) {
    let end = |column: usize| if carried { lengths[column] } else { lengths[column].max(1) - 1 };
    let (column, ix) = at;
    match way {
        Way::Up => (column, ix.saturating_sub(1)),
        Way::Down => (column, (ix + 1).min(end(column))),
        Way::Left | Way::Right => {
            let mut to = column;
            loop {
                let next = if way == Way::Left { to.checked_sub(1) } else { Some(to + 1) };
                let Some(next) = next.filter(|next| *next < lengths.len()) else {
                    return at;
                };
                to = next;
                // Only a carried card can go where there are none.
                if carried || lengths[to] > 0 {
                    return (to, ix.min(end(to)));
                }
            }
        }
    }
}

/// The figure beside a group's count: the view's first calculation on a property that's there.
fn calculation<'a>(
    view: &View,
    properties: &'a [Property],
) -> Option<(String, Option<&'a Property>)> {
    let own = view.options.get("aggregations").and_then(Value::as_object);
    for (id, aggregation) in own.into_iter().flatten() {
        let property = properties.iter().find(|p| *p.id == **id);
        if let (Some(property), Some(aggregation)) = (property, aggregation.as_str()) {
            return Some((aggregation.into(), Some(property)));
        }
    }
    let whole = view.text("aggregation").filter(|name| *name != "none")?;
    Some((whole.into(), None))
}

impl Surface {
    pub fn board(
        &mut self,
        side: f32,
        column: f32,
        height: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        if !self.lay_board(window, cx) {
            let choose = self.choose_columns(cx);
            return div().px(px(side)).child(choose).into_any_element();
        }
        let dragging = cx.has_active_drag();
        if !dragging && self.board.held.as_ref().is_some_and(|held| held.grab.is_some()) {
            self.board.held = None;
        }
        if self.board.held.is_none() {
            self.board.slides.clear();
        }
        let Some(laid) = &self.board.laid else {
            return div().into_any_element();
        };
        let extra = self.board.held.as_ref().map_or(0., |held| held.height + GAP);
        let (wide, tall) = (laid.width, laid.height + extra);
        // Tall enough to drop a card anywhere under a short column.
        let tall = tall.max(height - BAR - 260.).max(200.);
        let over = -f32::from(self.across.offset().x);
        let (before, after) = (over > 1., wide - column - over > 1.);
        let paper = cx.theme().bg_primary;
        let clear = paper.opacity(0.);
        let fade = |angle: f32| {
            div().absolute().top_0().w(px(48.)).h_full().bg(linear_gradient(
                angle,
                linear_color_stop(clear, 0.),
                linear_color_stop(paper, 1.),
            ))
        };
        let surface = cx.entity();
        div()
            .id("board")
            .role(Role::List)
            .relative()
            .ml(px(side))
            .w(px(column))
            .h(px(tall))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| {
                    window.focus(&this.focus, cx);
                    this.board.at = None;
                    if !this.grid.ticked.is_empty() {
                        this.grid.ticked.clear();
                    }
                    cx.notify();
                }),
            )
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                let over = this.column_at(event.position.x);
                if this.board.hovered != over {
                    this.board.hovered = over;
                    cx.notify();
                }
            }))
            .on_hover(cx.listener(|this, on: &bool, _, cx| {
                if !on && this.board.hovered.take().is_some() {
                    cx.notify();
                }
            }))
            .on_drag_move(cx.listener(|this, event: &DragMoveEvent<DragCard>, _, cx| {
                let drag = event.drag(cx);
                let held = Held {
                    row: drag.row.clone(),
                    from: drag.from.clone(),
                    height: drag.height,
                    grab: Some(drag.grab.get()),
                    to: None,
                };
                let to = this.board.held.take().and_then(|held| held.to);
                this.board.held = Some(Held { to, ..held });
                cx.notify();
            }))
            .on_drop(cx.listener(|this, _: &DragCard, _, cx| this.put_down(cx)))
            .child(
                div()
                    .id("across")
                    .size_full()
                    .overflow_x_scroll()
                    .restrict_scroll_to_axis()
                    .track_scroll(&self.across)
                    .child(tiles(Some(wide), tall, move |seen, window, cx| {
                        surface.update(cx, |this, cx| this.draw_board(seen, window, cx))
                    })),
            )
            .when(before, |this| this.child(fade(270.).left_0()))
            .when(after, |this| this.child(fade(90.).right_0()))
            .into_any_element()
    }

    /// Says whether there's anything to group by.
    fn lay_board(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let entity = self.data.clone();
        let data = entity.read(cx);
        let Some((view, group)) = data.view().and_then(|v| Some((v, v.group.as_ref()?))) else {
            return false;
        };
        let Some(by) = data.property(&group.property_id) else {
            return false;
        };
        let can_edit = data.can_edit();
        let made_for = (data.revision, view.id.clone(), can_edit);
        if self.board.laid.as_ref().is_some_and(|laid| laid.made_for == made_for) {
            return true;
        }
        let Some(rows) = &data.rows else {
            return false;
        };
        let look = Look::board(view, COLUMN - PAD * 2.);
        // The column already says what the grouping property is.
        let shown: Vec<&Property> =
            data.card_properties().into_iter().filter(|p| p.id != by.id).collect();
        let folded = group.collapsed.as_deref().unwrap_or_default();
        let hide = view.flag("hideEmptyGroups").unwrap_or(false)
            || group.rest.get("hideEmpty").and_then(Value::as_bool).unwrap_or(false);
        let figure = calculation(view, data.properties()).filter(|(what, _)| what != "count_all");
        let mut faces: Vec<(RowGroup, Option<Vec<Face>>, Option<(SharedString, SharedString)>)> =
            Vec::new();
        for group in rows.groups.iter().flatten().filter(|group| !hide || group.count > 0) {
            let bare = RowGroup { rows: Vec::new(), sub_groups: Vec::new(), ..group.clone() };
            if folded.contains(&group.key) {
                faces.push((bare, None, None));
                continue;
            }
            let figure = figure.as_ref().map(|(what, property)| {
                let figure = match property {
                    Some(property) => {
                        let value = group.aggregations.get(&*property.id).unwrap_or(&Value::Null);
                        value::total(what, value, Some(property))
                    }
                    None => group.count.to_string(),
                };
                (SharedString::from(aggregation_name(what)), SharedString::from(figure))
            });
            let cards = group.rows.iter().map(|row| Face::of(data, row, &shown, &look)).collect();
            faces.push((bare, Some(cards), figure));
        }
        let hidden = rows.hidden_groups.clone();
        let adds = data.can_shape() && matches!(&*by.kind, "select" | "status" | "multi_select");

        let mut order = Vec::new();
        let (mut columns, mut x, mut tallest) = (Vec::new(), 0., 0f32);
        let mut add = |columns: &mut Vec<Column>, width: f32, what: What| {
            columns.push(Column { x, width, what });
            x += width + BETWEEN;
        };
        for (group, faces, figure) in faces {
            let Some(faces) = faces else {
                add(&mut columns, SHUT, What::Shut(group));
                tallest = tallest.max(300.);
                continue;
            };
            order.extend(faces.iter().map(|face| face.row.clone()));
            let heights: Vec<f32> = faces
                .iter()
                .map(|face| self.board.heights.of(face, &look, window, cx) + GAP)
                .collect();
            let more = group.next_cursor.is_some();
            let cards = Cards { group, figure, faces, offsets: Offsets::new(heights), more };
            tallest = tallest.max(TOP + cards.height(can_edit));
            add(&mut columns, COLUMN, What::Cards(cards));
        }
        if !hidden.is_empty() {
            tallest = tallest.max(HEAD + hidden.len() as f32 * 34.);
            add(&mut columns, HIDDEN, What::Hidden(hidden));
        }
        if adds {
            add(&mut columns, COLUMN, What::Add);
        }
        // A row someone in several groups is there more than once.
        let mut seen = std::collections::HashSet::new();
        order.retain(|id| seen.insert(id.clone()));
        self.board.heights.keep(|id| seen.contains(id));
        self.grid.order = order;
        self.board.laid = Some(Laid {
            made_for,
            look,
            columns: Rc::new(columns),
            width: x - BETWEEN,
            height: tallest + FOOT,
        });
        true
    }

    fn choose_columns(&self, cx: &Context<Self>) -> impl IntoElement + use<> {
        let data = self.data.read(cx);
        let fits: Vec<Property> = data
            .properties()
            .iter()
            .filter(|property| COLUMNS.contains(&&*property.kind))
            .cloned()
            .collect();
        let words = if fits.is_empty() {
            "Add a select, status, person or checkbox property to make columns from."
        } else {
            "Each value of the property you pick becomes a column of cards."
        };
        let state =
            EmptyState::new("Choose how to group this board").icon("Columns3").description(words);
        if fits.is_empty() || !data.can_shape() {
            return state;
        }
        let (spot, data) = (self.board.adding.clone(), self.data.clone());
        let at = spot.clone();
        state.action(
            Button::new("group-by", "Group by")
                .kind(ButtonKind::Outline)
                .small()
                .trailing("ChevronDown")
                .spot(&spot)
                .on_click(move |_, window, cx| {
                    Menu::show(&at, window, cx, |menu| {
                        fits.iter().fold(menu, |menu, property| {
                            let (data, id) = (data.clone(), property.id.clone());
                            let about = property.clone();
                            menu.item(
                                "Layers",
                                SharedString::from(property.name.clone()),
                                move |_, cx| {
                                    data.update(cx, |data, cx| {
                                        let by = json!({ "group": { "propertyId": id } });
                                        data.change_view(by, cx);
                                    });
                                },
                            )
                            .mark(move |_, cx| {
                                property_icon(&about).size(px(15.)).color(cx.theme().text_secondary)
                            })
                        })
                    });
                }),
        )
    }

    /// The column of cards at a place in the window, if it's over one.
    fn column_at(&self, x: Pixels) -> Option<Key> {
        let laid = self.board.laid.as_ref()?;
        let x = f32::from(x - self.across.bounds().left() - self.across.offset().x);
        laid.columns.iter().find_map(|column| match &column.what {
            What::Cards(cards) if x >= column.x && x < column.x + column.width => {
                Some(cards.group.key.clone())
            }
            _ => None,
        })
    }

    /// Where a card in the air would land: in the nearest column of cards, above whatever its
    /// middle is above. Measured where the cards rest, so making room can't change the answer.
    fn aim(
        &self,
        seen: Seen,
        held: &Held,
        grab: Point<Pixels>,
        at: Point<Pixels>,
    ) -> Option<(Key, usize)> {
        let laid = self.board.laid.as_ref()?;
        let corner = at - grab - seen.origin;
        let (middle_x, middle_y) =
            (f32::from(corner.x) + laid.look.width / 2., f32::from(corner.y) + held.height / 2.);
        let away = |column: &Column| (column.x + column.width / 2. - middle_x).abs();
        let (_, cards) = laid
            .columns
            .iter()
            .filter_map(|column| match &column.what {
                What::Cards(cards) => Some((away(column), cards)),
                _ => None,
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))?;
        let own = cards.faces.iter().position(|face| face.row == held.row);
        let mut place = 0;
        for ix in 0..cards.faces.len() {
            if Some(ix) == own {
                continue;
            }
            let lifted = own.filter(|own| *own < ix).map_or(0., |own| cards.offsets.size(own));
            let size = cards.offsets.size(ix) - GAP;
            if TOP + PAD + cards.offsets.start(ix) - lifted + size / 2. < middle_y {
                place += 1;
            }
        }
        Some((cards.group.key.clone(), place))
    }

    fn is_sorted(&self, cx: &App) -> bool {
        self.data.read(cx).view().is_some_and(|view| !view.sorts.is_empty())
    }

    fn put_down(&mut self, cx: &mut Context<Self>) {
        let Some(held) = self.board.held.take() else {
            return;
        };
        let sorted = self.is_sorted(cx);
        self.board.slides.clear();
        cx.notify();
        let Some((to, index)) = held.to else {
            return;
        };
        let own = self.board.laid.as_ref().and_then(|laid| {
            laid.columns.iter().find_map(|column| match &column.what {
                What::Cards(cards) if cards.group.key == held.from => {
                    cards.faces.iter().position(|face| face.row == held.row)
                }
                _ => None,
            })
        });
        // Back where it was, or somewhere the sort would move it straight back from.
        if to == held.from && (sorted || own == Some(index)) {
            return;
        }
        self.data.update(cx, |data, cx| {
            data.move_row(&held.row, Some(&held.from), Some(&to), index, cx);
        });
    }

    fn draw_board(&mut self, seen: Seen, window: &mut Window, cx: &mut Context<Self>) -> Vec<Tile> {
        let sorted = self.is_sorted(cx);
        if let Some(held) = &self.board.held
            && let Some(grab) = held.grab
        {
            let to = self.aim(seen, held, grab, window.mouse_position());
            if let Some(held) = &mut self.board.held {
                held.to = to;
            }
        }
        let Some(laid) = &self.board.laid else {
            return Vec::new();
        };
        let (columns, look) = (laid.columns.clone(), laid.look.clone());
        let mut drawn = Vec::new();
        for column in columns.iter() {
            if column.x > seen.right || column.x + column.width < seen.left {
                continue;
            }
            match &column.what {
                What::Cards(cards) => {
                    self.draw_cards(&mut drawn, column, cards, &look, sorted, seen, window, cx);
                }
                What::Shut(group) => {
                    let strip = self.draw_strip(group, cx);
                    let height = 300f32.min(laid_height(&columns));
                    drawn.push(Tile::new(column.x, 0., column.width, height, strip));
                }
                What::Hidden(groups) => {
                    self.draw_hidden(&mut drawn, column, groups, cx);
                }
                What::Add => {
                    let spot = self.board.adding.clone();
                    let add = add_line("add-group", "Add a group", cx).size_full().spot(&spot);
                    let add = add.on_click(cx.listener(|this, _, window, cx| {
                        let data = this.data.read(cx);
                        let by = data.view().and_then(|v| v.group.as_ref());
                        let Some(by) = by.and_then(|g| data.property(&g.property_id)) else {
                            return;
                        };
                        let (by, spot) = (by.clone(), this.board.adding.clone());
                        property::ask_for_option(&this.data, &by, None, &spot, window, cx);
                    }));
                    drawn.push(Tile::new(column.x, 0., column.width, HEAD, add));
                }
            }
        }
        drawn
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_cards(
        &mut self,
        drawn: &mut Vec<Tile>,
        column: &Column,
        cards: &Cards,
        look: &Look,
        sorted: bool,
        seen: Seen,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let key = cards.group.key.clone();
        let (can_edit, by) = {
            let data = self.data.read(cx);
            let by = data.view().and_then(|v| v.group.as_ref());
            (data.can_edit(), by.and_then(|group| data.property(&group.property_id)).cloned())
        };
        // Whether the card in the air is over this column, and the place that opens for it.
        let held = self.board.held.as_ref();
        let target = held.and_then(|held| held.to.as_ref()).filter(|(to, _)| *to == key);
        let own = held
            .filter(|held| held.from == key)
            .and_then(|held| cards.faces.iter().position(|face| face.row == held.row));
        let room = held.map_or(0., |held| held.height + GAP);
        let opens = target.filter(|_| !sorted).map(|(_, place)| *place);
        // Its own column closes up behind it as it moves; another keeps it where it was.
        let lifted = own.filter(|_| opens.is_some());
        let targeted = target.is_some();
        let extra = if opens.is_some() && lifted.is_none() { room } else { 0. };
        let body = cards.height(can_edit) + extra;

        let theme = cx.theme();
        let (paper, faint, dim) = (theme.bg_primary, theme.text_tertiary, theme.text_secondary);
        let tint = self.data.read(cx).view().and_then(|view| view.flag("colorColumns"));
        let tint = tint.filter(|on| *on && !targeted).and(cards.group.color.as_deref());
        let ground = match tint {
            _ if targeted => theme.accent_bg,
            Some(color) => {
                let color = theme.chip_color(color);
                color.opacity(color.a * 0.45)
            }
            None => theme.bg_sidebar,
        };
        let back = div().size_full().rounded(px(8.)).bg(ground);
        drawn.push(Tile::new(column.x, TOP, column.width, body, back));

        let start = TOP + PAD;
        let slack = room + 60.;
        let near = cards.offsets.between(seen.top - start - slack, seen.bottom - start + slack);
        for ix in near {
            let face = &cards.faces[ix];
            let height = cards.offsets.size(ix) - GAP;
            let mut y = cards.offsets.start(ix);
            if lifted == Some(ix) {
                continue;
            }
            if let Some(gone) = lifted
                && gone < ix
            {
                y -= cards.offsets.size(gone);
            }
            let place = ix - usize::from(lifted.is_some_and(|gone| gone < ix));
            if opens.is_some_and(|opens| opens <= place) {
                y += room;
            }
            if self.board.held.is_some() {
                y = self.board.slides.place((key.clone(), face.row.clone()), y, window, cx);
            }
            if start + y > seen.bottom || start + y + height < seen.top {
                continue;
            }
            let faded = own == Some(ix);
            let card = self.draw_card(face, look, &key, height, faded, can_edit, window, cx);
            drawn.push(Tile::new(column.x + PAD, start + y, look.width, height, card));
        }
        // Where the card in the air would land, in its own column.
        if let Some((gone, place)) = lifted.zip(opens) {
            let face = &cards.faces[gone];
            let height = cards.offsets.size(gone) - GAP;
            let mut y = cards.offsets.start(place + usize::from(place >= gone));
            if place >= gone {
                y -= cards.offsets.size(gone);
            }
            let by_key = self.board.held.as_ref().is_some_and(|held| held.grab.is_none());
            let now = Now { lifted: by_key, focused: by_key, faded: !by_key, ..Now::default() };
            let card = cards::card(face, look, &now, window, cx);
            drawn.push(Tile::new(column.x + PAD, start + y, look.width, height, card));
        } else if let Some(held) = self.board.held.as_ref().filter(|held| held.grab.is_none())
            && let Some(place) = opens
            && let Some(face) = self.held_face(held)
        {
            // Carried here from another column by the arrow keys.
            let now = Now { lifted: true, focused: true, ..Now::default() };
            let (y, height) = (cards.offsets.start(place), held.height);
            let card = cards::card(&face, look, &now, window, cx);
            drawn.push(Tile::new(column.x + PAD, start + y, look.width, height, card));
        }

        let mut y = start + cards.offsets.total() + extra;
        if cards.more {
            self.want_more(Some(&key), y, seen, cx);
            let line = div()
                .size_full()
                .flex()
                .items_center()
                .px(px(8.))
                .text_size(px(13.))
                .text_color(faint)
                .child("Loading more…");
            drawn.push(Tile::new(column.x + PAD, y, look.width, LINE, line));
            y += LINE + GAP;
        }
        if can_edit && y < seen.bottom && y + LINE > seen.top {
            let group = key.clone();
            let id = SharedString::from(format!("new-{key}"));
            let new = add_line(id, "New", cx).size_full().on_click(cx.listener(
                move |this, _, window, cx| {
                    this.new_row_at(Some(&group), None, Map::new(), window, cx);
                },
            ));
            drawn.push(Tile::new(column.x + PAD, y, look.width, LINE, new));
        }

        // The heading stays under the page's bar until its column has gone past.
        let bar = f32::from(self.scroll.bounds().top()) + BAR;
        let y = (bar - f32::from(seen.origin.y)).clamp(0., (body - HEAD).max(0.));
        let spot = self.board.spots.entry(key.clone()).or_default().clone();
        let shows = self.board.hovered.as_ref() == Some(&key) && !cx.has_active_drag();
        let (menu_for, right_for, new_in) = (key.clone(), key.clone(), key.clone());
        let head = div()
            .id(SharedString::from(format!("head-{key}")))
            .size_full()
            .bg(paper)
            .block_mouse_except_scroll()
            .px(px(4.))
            .flex()
            .items_center()
            .gap(px(6.))
            .child(group_label(&cards.group, by.as_ref(), cx))
            .child(count(cards.group.count, cx))
            .children(cards.figure.clone().map(|(what, figure)| {
                div()
                    .min_w_0()
                    .flex()
                    .gap(px(4.))
                    .overflow_hidden()
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .text_color(faint)
                    .child(what)
                    .child(div().font_weight(FontWeight::MEDIUM).text_color(dim).child(figure))
            }))
            .child(div().flex_1())
            .child(
                div()
                    .flex()
                    .gap(px(6.))
                    .when(!shows, |this| this.opacity(0.))
                    .child(
                        quiet_button("group-menu", "MoreHorizontal", "Group options", 24., cx)
                            .spot(&spot)
                            .on_click(cx.listener(move |this, _, window, cx| {
                                let spot =
                                    this.board.spots.entry(menu_for.clone()).or_default().clone();
                                this.board_menu(&menu_for, Place::from(&spot), window, cx);
                            })),
                    )
                    .when(can_edit, |this| {
                        this.child(quiet_button("group-new", "Plus", "New card", 24., cx).on_click(
                            cx.listener(move |this, _, window, cx| {
                                this.new_row_at(Some(&new_in), None, Map::new(), window, cx);
                            }),
                        ))
                    }),
            )
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.board_menu(&right_for, Place::at(event.position), window, cx);
                }),
            );
        drawn.push(Tile::new(column.x, y, column.width, HEAD, head));
        if y > 0. {
            // So cards don't show between the heading and the bar's edge as they pass.
            let strip = div().size_full().bg(paper);
            drawn.push(Tile::new(column.x, y + HEAD, column.width, 4., strip));
        }
    }

    fn held_face(&self, held: &Held) -> Option<Face> {
        self.board.laid.as_ref()?.columns.iter().find_map(|column| match &column.what {
            What::Cards(cards) => cards.faces.iter().find(|face| face.row == held.row).cloned(),
            _ => None,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_card(
        &self,
        face: &Face,
        look: &Look,
        key: &Key,
        height: f32,
        faded: bool,
        can_edit: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let naming = self.is_naming(&face.row);
        let focused = self.board.at.as_ref() == Some(&face.row)
            && self.board.held.is_none()
            && self.focus.is_focused(window);
        let now = Now {
            ticked: self.grid.ticked.contains(&face.row),
            focused,
            lifted: false,
            faded,
            naming: naming.clone(),
        };
        let raised = cx.theme().shadow_card_hover.clone();
        let plain = !focused && !faded && !now.ticked && naming.is_none();
        let card = cards::card(face, look, &now, window, cx)
            .id(SharedString::from(format!("card-{key}-{}", face.row)))
            .role(Role::ListItem)
            .aria_label(face.title.clone())
            .size_full();
        if naming.is_some() {
            // Typing in it mustn't open or drag it.
            let card = card.on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation());
            return self.naming_keys(card, cx).into_any_element();
        }
        let (open, menu) = (face.row.clone(), face.row.clone());
        let drag = DragCard {
            row: face.row.clone(),
            from: key.clone(),
            height,
            grab: Rc::new(Cell::new(point(px(0.), px(0.)))),
        };
        let (face, look) = (face.clone(), look.clone());
        card.cursor_pointer()
            .when(plain, |this| this.hover(move |style| style.shadow(raised)))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.row_menu(&menu, event.position, window, cx);
                }),
            )
            .on_click(cx.listener(move |this, event, window, cx| {
                this.press_card(&open, event, window, cx);
            }))
            .when(can_edit, |this| {
                this.on_drag(drag, move |drag, at, _, cx| {
                    drag.grab.set(at);
                    cards::Lifted::new(face.clone(), look.clone(), cx)
                })
            })
            .into_any_element()
    }

    fn draw_strip(&self, group: &RowGroup, cx: &Context<Self>) -> impl IntoElement + use<> {
        let (open, menu) = (group.key.clone(), group.key.clone());
        let theme = cx.theme();
        let letters: Vec<SharedString> =
            group.label.chars().take(12).map(|letter| letter.to_string().into()).collect();
        div()
            .id(SharedString::from(format!("shut-{}", group.key)))
            .flex()
            .flex_col()
            .items_center()
            .gap(px(8.))
            .py(px(8.))
            .rounded(px(8.))
            .bg(theme.bg_sidebar)
            .child(
                quiet_button("expand", "ChevronRight", "Expand group", 24., cx)
                    .text_color(theme.text_tertiary)
                    .on_click(cx.listener(move |this, _, _, cx| this.fold(&open, cx))),
            )
            .child(
                // Nothing turns text on its side here, so its letters are stacked.
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .text_size(px(13.))
                    .line_height(px(14.))
                    .font_weight(FontWeight::MEDIUM)
                    .children(letters),
            )
            .child(count(group.count, cx))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.board_menu(&menu, Place::at(event.position), window, cx);
                }),
            )
    }

    fn draw_hidden(
        &self,
        drawn: &mut Vec<Tile>,
        column: &Column,
        groups: &[RowGroup],
        cx: &Context<Self>,
    ) {
        let theme = cx.theme();
        let title = div()
            .size_full()
            .flex()
            .items_center()
            .px(px(8.))
            .text_size(px(12.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(theme.text_secondary)
            .child("Hidden groups");
        drawn.push(Tile::new(column.x, 0., column.width, HEAD, title));
        let data = self.data.read(cx);
        let by = data.view().and_then(|v| v.group.as_ref());
        let by = by.and_then(|group| data.property(&group.property_id));
        for (ix, group) in groups.iter().enumerate() {
            let (wash, key) = (theme.bg_hover, group.key.clone());
            let show = Button::new(SharedString::from(format!("show-{ix}")), "Show")
                .kind(ButtonKind::Subtle)
                .height(px(24.))
                .on_click(cx.listener(move |this, _, _, cx| this.hide_group(&key, false, cx)));
            let line = div()
                .id(SharedString::from(format!("hidden-{ix}")))
                .size_full()
                .flex()
                .items_center()
                .gap(px(6.))
                .pl(px(8.))
                .pr(px(4.))
                .rounded(px(6.))
                .hover(move |style| style.bg(wash))
                .child(group_label(group, by, cx))
                .child(parts::count(group.count, cx))
                .child(div().flex_1())
                .child(show);
            let y = HEAD + 2. + ix as f32 * 34.;
            drawn.push(Tile::new(column.x, y, column.width, HEAD, line));
        }
    }

    /// A hidden group goes to the end of the board, by name only.
    pub fn hide_group(&mut self, key: &str, hide: bool, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| {
            let Some(mut group) = data.view().and_then(|view| view.group.clone()) else {
                return;
            };
            let hidden = group.hidden.get_or_insert_default();
            hidden.retain(|other| **other != *key);
            if hide {
                hidden.push(key.into());
            }
            data.change_view(json!({ "group": group }), cx);
        });
    }

    fn board_menu(&mut self, key: &Key, place: Place, window: &mut Window, cx: &mut Context<Self>) {
        let data = self.data.read(cx);
        let Some((view, group)) = data.view().and_then(|v| Some((v, v.group.clone()?))) else {
            return;
        };
        let Some(by) = data.property(&group.property_id).cloned() else {
            return;
        };
        let shut = group.collapsed.iter().flatten().any(|other| *other == *key);
        let option = matches!(&*by.kind, "select" | "status" | "multi_select")
            .then(|| by.option(key).cloned())
            .flatten()
            .filter(|_| data.can_shape());
        let (can_edit, surface, all) = (data.can_edit(), cx.entity(), self.data.clone());
        let properties: Vec<Property> =
            data.properties().iter().filter(|p| &*p.kind != "title").cloned().collect();
        let now = calculation(view, data.properties());
        let now = now.map(|(what, property)| (what, property.map(|p| p.id.clone())));
        let (key, at) = (key.clone(), place.clone());
        let on = move |f: Box<dyn Fn(&mut Surface, &mut Window, &mut Context<Surface>)>| {
            let surface = surface.clone();
            move |window: &mut Window, cx: &mut App| {
                surface.update(cx, |this, cx| f(this, window, cx));
            }
        };
        let (new, fold, hide) = (key.clone(), key.clone(), key.clone());
        Menu::show(place, window, cx, move |menu| {
            menu.when(can_edit, |menu| {
                let new = on(Box::new(move |this, window, cx| {
                    this.new_row_at(Some(&new), None, Map::new(), window, cx);
                }));
                menu.item("Plus", "New card", new)
            })
            .map(|menu| match &option {
                Some(option) => property::option_looks(menu, &all, &by, option, &at),
                None => menu,
            })
            .rule()
            .item(
                "ChevronRight",
                if shut { "Expand group" } else { "Collapse group" },
                on(Box::new(move |this, _, cx| this.fold(&fold, cx))),
            )
            .item(
                "EyeOff",
                "Hide group",
                on(Box::new(move |this, _, cx| this.hide_group(&hide, true, cx))),
            )
            .map(|menu| calculate(menu, &all, properties, now))
            .map(|menu| match &option {
                Some(option) => {
                    let ask = |name: &str| format!("Delete “{name}”?");
                    let menu = menu.rule();
                    property::delete_option(menu, &all, &by, option, "Delete group", ask, "card")
                }
                None => menu,
            })
        });
    }

    // ----- the keyboard -----------------------------------------------------------------------

    /// The columns that aren't folded, with their cards in order.
    fn stacks(&self) -> Vec<(Key, Vec<Id>)> {
        let Some(laid) = &self.board.laid else {
            return Vec::new();
        };
        laid.columns
            .iter()
            .filter_map(|column| match &column.what {
                What::Cards(cards) => {
                    let rows = cards.faces.iter().map(|face| face.row.clone()).collect();
                    Some((cards.group.key.clone(), rows))
                }
                _ => None,
            })
            .collect()
    }

    /// Whether the key meant something here.
    pub fn board_key(&mut self, key: &str, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let way = match key {
            "up" => Some(Way::Up),
            "down" => Some(Way::Down),
            "left" => Some(Way::Left),
            "right" => Some(Way::Right),
            _ => None,
        };
        let mut stacks = self.stacks();
        if let Some(held) = self.board.held.as_mut().filter(|held| held.grab.is_none()) {
            match (way, key) {
                (Some(way), _) => {
                    for (_, rows) in &mut stacks {
                        rows.retain(|row| *row != held.row);
                    }
                    let lengths: Vec<usize> = stacks.iter().map(|(_, rows)| rows.len()).collect();
                    let at = held.to.as_ref().and_then(|(key, ix)| {
                        Some((stacks.iter().position(|(other, _)| other == key)?, *ix))
                    });
                    if let Some(at) = at {
                        let (column, ix) = step(&lengths, at, way, true);
                        held.to = Some((stacks[column].0.clone(), ix));
                    }
                }
                (_, "space" | "enter" | "tab") => self.put_down(cx),
                (_, "escape") => self.board.held = None,
                _ => return false,
            }
            cx.notify();
            return true;
        }
        let at = self.board.at.as_ref().and_then(|at| {
            stacks.iter().enumerate().find_map(|(column, (_, rows))| {
                Some((column, rows.iter().position(|row| row == at)?))
            })
        });
        match (way, at, key) {
            (Some(way), Some(at), _) => {
                let lengths: Vec<usize> = stacks.iter().map(|(_, rows)| rows.len()).collect();
                let (column, ix) = step(&lengths, at, way, false);
                self.board.at = stacks[column].1.get(ix).cloned();
                self.show_card(column, ix, cx);
            }
            (Some(_), None, _) => {
                self.board.at = stacks.iter().find_map(|(_, rows)| rows.first().cloned());
            }
            (_, Some((column, ix)), "enter") => {
                let row = stacks[column].1[ix].clone();
                self.open_row(&row, cx);
            }
            (_, Some((column, ix)), "space") if self.data.read(cx).can_edit() => {
                let (key, rows) = &stacks[column];
                self.board.held = Some(Held {
                    row: rows[ix].clone(),
                    from: key.clone(),
                    height: self.board.heights.known(&rows[ix]),
                    grab: None,
                    to: Some((key.clone(), ix)),
                });
            }
            (_, Some(at), "f10") => {
                let row = stacks[at.0].1[at.1].clone();
                let place = self.card_place(at.0, at.1).unwrap_or_default();
                self.row_menu(&row, place, window, cx);
            }
            (_, Some(_), "escape") if self.grid.ticked.is_empty() => self.board.at = None,
            _ => return false,
        }
        cx.notify();
        true
    }

    /// The nth column of cards, and where one of its cards is in the window.
    fn card_place(&self, column: usize, ix: usize) -> Option<Point<Pixels>> {
        let laid = self.board.laid.as_ref()?;
        let mut stacks = laid.columns.iter().filter_map(|column| match &column.what {
            What::Cards(cards) => Some((column.x, cards)),
            _ => None,
        });
        let (x, cards) = stacks.nth(column)?;
        let corner = self.across.bounds().origin;
        let across = self.across.offset().x;
        let y = TOP + PAD + cards.offsets.start(ix);
        Some(corner + point(px(x + PAD) + across, px(y)))
    }

    /// Scrolls until a card is in sight.
    fn show_card(&mut self, column: usize, ix: usize, cx: &mut Context<Self>) {
        let Some(at) = self.card_place(column, ix) else {
            return;
        };
        let height = self.board.at.as_ref().map_or(80., |id| self.board.heights.known(id));
        let page = self.scroll.bounds();
        let (top, bottom) = (page.top() + px(BAR + HEAD + 12.), page.bottom() - px(16.));
        let mut offset = self.scroll.offset();
        if at.y < top {
            offset.y += top - at.y;
        } else if at.y + px(height) > bottom {
            offset.y -= (at.y + px(height) - bottom).min(at.y - top);
        }
        self.scroll.set_offset(point(offset.x, offset.y.min(px(0.))));
        let view = self.across.bounds();
        let mut offset = self.across.offset();
        if at.x < view.left() + px(48.) {
            offset.x += view.left() + px(48.) - at.x;
        } else if at.x + px(COLUMN) > view.right() - px(48.) {
            offset.x -= at.x + px(COLUMN) - (view.right() - px(48.));
        }
        let most = self.across.max_offset().x;
        self.across.set_offset(point(offset.x.clamp(-most, px(0.)), offset.y));
        cx.notify();
    }
}

fn laid_height(columns: &[Column]) -> f32 {
    let tall = columns.iter().filter_map(|column| match &column.what {
        What::Cards(cards) => Some(TOP + cards.height(true)),
        _ => None,
    });
    tall.fold(160., f32::max)
}

/// What's worked out for each group: how many, or something about one of the properties.
fn calculate(
    menu: Menu,
    data: &Entity<crate::data::Data>,
    properties: Vec<Property>,
    now: Option<(String, Option<Id>)>,
) -> Menu {
    let data = data.clone();
    menu.submenu("Calculator", "Calculate", move |menu| {
        let set = |options: Value| {
            let data = data.clone();
            move |_: &mut Window, cx: &mut App| {
                data.update(cx, |data, cx| {
                    data.change_view(json!({ "options": options }), cx);
                });
            }
        };
        let counts = now.as_ref().is_some_and(|(what, id)| what == "count_all" && id.is_none());
        let menu = menu
            .plain("None", set(json!({ "aggregation": "none", "aggregations": {} })))
            .checked(now.is_none())
            .plain("Count", set(json!({ "aggregation": "count_all", "aggregations": {} })))
            .checked(counts)
            .rule()
            .label("Property");
        properties.iter().fold(menu, |menu, property| {
            let (data, id, now) = (data.clone(), property.id.clone(), now.clone());
            let kind = kind_of(&property.kind);
            let name = SharedString::from(property.name.clone());
            let about = property.clone();
            menu.submenu(kind.icon, name, move |menu| {
                let kept = kind
                    .aggregations
                    .iter()
                    .filter(|what| !matches!(**what, "none" | "percent_per_group"));
                kept.fold(menu, |menu, what| {
                    let options = json!({ "aggregation": what, "aggregations": { &*id: what } });
                    let data = data.clone();
                    let on = now
                        .as_ref()
                        .is_some_and(|(now, of)| now == what && of.as_ref() == Some(&id));
                    menu.plain(aggregation_name(what), move |_, cx| {
                        data.update(cx, |data, cx| {
                            data.change_view(json!({ "options": options }), cx);
                        });
                    })
                    .checked(on)
                })
            })
            .mark(move |_, cx| property_icon(&about).size(px(15.)).color(cx.theme().text_secondary))
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_arrow_keys_step_from_card_to_card() {
        let board = [3, 0, 1];
        assert_eq!(step(&board, (0, 0), Way::Up, false), (0, 0));
        assert_eq!(step(&board, (0, 2), Way::Down, false), (0, 2));
        // Past the empty column, and up to the last card there is.
        assert_eq!(step(&board, (0, 2), Way::Right, false), (2, 0));
        assert_eq!(step(&board, (2, 0), Way::Left, false), (0, 0));
        assert_eq!(step(&board, (2, 0), Way::Right, false), (2, 0));
    }

    #[test]
    fn a_carried_card_can_go_anywhere() {
        let board = [3, 0, 1];
        assert_eq!(step(&board, (0, 2), Way::Down, true), (0, 3));
        assert_eq!(step(&board, (0, 3), Way::Right, true), (1, 0));
        assert_eq!(step(&board, (1, 0), Way::Right, true), (2, 0));
    }
}
