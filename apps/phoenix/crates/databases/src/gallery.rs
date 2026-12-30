//! A gallery: rows as cards with their pictures, as many across as there's room for.

use crate::cards::{self, Face, Heights, Look, Now};
use crate::list::nothing;
use crate::parts::{count, group_label};
use crate::surface::Surface;
use crate::tiles::{Offsets, Seen, Tile, tiles};
use gpui_kit::{
    AnyElement, Context, InteractiveElement, IntoElement, MouseButton, MouseDownEvent,
    ParentElement, Role, SharedString, StatefulInteractiveElement, Styled, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_model::database::{Id, Property, Row, RowGroup};
use phoenix_ui::{ActiveTheme, icon};
use serde_json::Map;
use std::rc::Rc;

const NARROWEST: f32 = 240.;
const GAP: f32 = 16.;
const HEAD: f32 = 32.;
const APART: f32 = 24.;
const NEW: f32 = 120.;

#[derive(Default)]
pub struct Gallery {
    laid: Option<Laid>,
    heights: Heights,
    /// How many cards go across.
    pub across: usize,
}

struct Laid {
    made_for: (u64, Id, u32, bool),
    look: Look,
    sections: Rc<Vec<Section>>,
    height: f32,
}

struct Section {
    y: f32,
    group: Option<RowGroup>,
    faces: Vec<Face>,
    /// Of whole rows of cards, each as tall as its tallest, with the gap under them.
    lines: Offsets,
    more: bool,
}

impl Section {
    fn top(&self) -> f32 {
        self.y + if self.group.is_some() { HEAD } else { 0. }
    }

    fn bottom(&self) -> f32 {
        self.top() + (self.lines.total() - GAP).max(0.) + if self.more { 40. } else { 0. }
    }
}

impl Surface {
    pub fn gallery(
        &mut self,
        width: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        self.lay_gallery(width, window, cx);
        let Some(laid) = &self.gallery.laid else {
            return div().into_any_element();
        };
        if laid.sections.iter().all(|s| s.group.is_none() && s.faces.is_empty()) {
            let words = "Pages added to this database show up here as cards.";
            return nothing(self, "LayoutGrid", "No cards yet", words, cx);
        }
        let height = laid.height;
        let surface = cx.entity();
        div()
            .id("gallery")
            .role(Role::List)
            .w(px(width))
            .h(px(height))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| {
                    window.focus(&this.focus, cx);
                    this.grid.ticked.clear();
                    this.board.at = None;
                    cx.notify();
                }),
            )
            .child(tiles(Some(width), height, move |seen, window, cx| {
                surface.update(cx, |this, cx| this.draw_gallery(seen, width, window, cx))
            }))
            .into_any_element()
    }

    fn lay_gallery(&mut self, width: f32, window: &mut Window, cx: &mut Context<Self>) {
        let entity = self.data.clone();
        let data = entity.read(cx);
        let (Some(view), Some(rows)) = (data.view(), &data.rows) else {
            return;
        };
        let can_edit = data.can_edit();
        let made_for = (data.revision, view.id.clone(), width.to_bits(), can_edit);
        if self.gallery.laid.as_ref().is_some_and(|laid| laid.made_for == made_for) {
            return;
        }
        let across = ((width + GAP) / (NARROWEST + GAP)).floor().max(1.);
        let look = Look::gallery(view, (width + GAP) / across - GAP);
        let shown: Vec<&Property> = data.card_properties();
        let read = |rows: &[Row]| -> Vec<Face> {
            rows.iter().map(|row| Face::of(data, row, &shown, &look)).collect()
        };
        let parts: Vec<(Option<RowGroup>, Vec<Face>, bool)> = match &rows.groups {
            None => vec![(None, read(&rows.rows), rows.next_cursor.is_some())],
            Some(groups) => groups
                .iter()
                .map(|group| {
                    let bare =
                        RowGroup { rows: Vec::new(), sub_groups: Vec::new(), ..group.clone() };
                    (Some(bare), read(&group.rows), group.next_cursor.is_some())
                })
                .collect(),
        };
        let across = across as usize;
        let (mut sections, mut y) = (Vec::new(), 0.);
        for (group, faces, more) in parts {
            let mut tall: Vec<f32> =
                faces.iter().map(|face| self.gallery.heights.of(face, &look, window, cx)).collect();
            if can_edit {
                tall.push(NEW);
            }
            let lines = tall.chunks(across).map(|line| line.iter().fold(0f32, |a, b| a.max(*b)));
            let lines = Offsets::new(lines.map(|tallest| tallest + GAP));
            let section = Section { y, group, faces, lines, more };
            y = section.bottom() + APART;
            sections.push(section);
        }
        let mut seen = std::collections::HashSet::new();
        let every = sections.iter().flat_map(|s| s.faces.iter().map(|face| face.row.clone()));
        self.grid.order = every.filter(|id| seen.insert(id.clone())).collect();
        self.gallery.heights.keep(|id| seen.contains(id));
        self.gallery.across = across;
        let sections = Rc::new(sections);
        self.gallery.laid =
            Some(Laid { made_for, look, sections, height: (y - APART).max(0.) + 8. });
    }

    fn draw_gallery(
        &mut self,
        seen: Seen,
        width: f32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Tile> {
        let Some(laid) = &self.gallery.laid else {
            return Vec::new();
        };
        let (sections, look, across) =
            (laid.sections.clone(), laid.look.clone(), self.gallery.across);
        let (can_edit, by) = {
            let data = self.data.read(cx);
            let group = data.view().and_then(|view| view.group.as_ref());
            (data.can_edit(), group.and_then(|g| data.property(&g.property_id)).cloned())
        };
        let mut drawn = Vec::new();
        for section in sections.iter() {
            if section.y > seen.bottom + GAP || section.bottom() < seen.top - GAP {
                continue;
            }
            if let Some(group) = &section.group {
                let head = div()
                    .h(px(24.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(group_label(group, by.as_ref(), cx))
                    .child(count(group.count, cx));
                drawn.push(Tile::new(0., section.y, width, 24., head));
            }
            let top = section.top();
            // A little over, for the shadows.
            for line in section.lines.between(seen.top - top - 8., seen.bottom - top + 8.) {
                let y = top + section.lines.start(line);
                let height = section.lines.size(line) - GAP;
                for column in 0..across {
                    let ix = line * across + column;
                    let x = column as f32 * (look.width + GAP);
                    if let Some(face) = section.faces.get(ix) {
                        let card = self.gallery_card(face, &look, window, cx);
                        drawn.push(Tile::new(x, y, look.width, height, card));
                    } else if ix == section.faces.len() && can_edit {
                        let new = new_card(section.group.as_ref(), cx);
                        drawn.push(Tile::new(x, y, look.width, height.max(NEW), new));
                    }
                }
            }
            if section.more {
                let y = section.bottom() - 32.;
                let key = section.group.as_ref().map(|group| group.key.clone());
                self.want_more(key.as_ref(), y, seen, cx);
                let line = div()
                    .size_full()
                    .flex()
                    .items_center()
                    .px(px(8.))
                    .text_size(px(13.))
                    .text_color(cx.theme().text_tertiary)
                    .child("Loading more…");
                drawn.push(Tile::new(0., y, width, 32., line));
            }
        }
        drawn
    }

    fn gallery_card(
        &self,
        face: &Face,
        look: &Look,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let naming = self.is_naming(&face.row);
        let now = Now {
            ticked: self.grid.ticked.contains(&face.row),
            focused: self.board.at.as_ref() == Some(&face.row) && self.focus.is_focused(window),
            naming: naming.clone(),
            ..Now::default()
        };
        let plain = !now.focused && !now.ticked;
        let raised = cx.theme().shadow_card_hover.clone();
        let card = cards::card(face, look, &now, window, cx)
            .id(SharedString::from(format!("card-{}", face.row)))
            .role(Role::ListItem)
            .aria_label(face.title.clone())
            .size_full()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation());
        if naming.is_some() {
            return self.naming_keys(card, cx).into_any_element();
        }
        let (open, menu) = (face.row.clone(), face.row.clone());
        card.cursor_pointer()
            .when(plain, |this| this.hover(move |style| style.shadow(raised)))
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
            .into_any_element()
    }
}

/// The dashed place at the end that adds a card.
fn new_card(group: Option<&RowGroup>, cx: &Context<Surface>) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let (wash, ink) = (theme.bg_hover, theme.text_primary);
    let key = group.map(|group| group.key.clone());
    div()
        .id(SharedString::from(format!("new-{}", key.as_deref().unwrap_or_default())))
        .role(Role::Button)
        .aria_label("New card")
        .size_full()
        .flex()
        .items_center()
        .justify_center()
        .gap(px(6.))
        .rounded(px(6.))
        .border_1()
        .border_dashed()
        .border_color(theme.border_strong)
        .text_size(px(14.))
        .text_color(theme.text_secondary)
        .cursor_pointer()
        .hover(move |style| style.bg(wash).text_color(ink))
        .child(icon("Plus").size(px(14.)))
        .child("New")
        .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
        .on_click(cx.listener(move |this, _, window, cx| {
            this.new_row_at(key.as_deref(), None, Map::new(), window, cx);
        }))
}
