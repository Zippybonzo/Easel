//! Pieces every kind of view shares.

use crate::number;
use gpui_kit::{
    AnyElement, App, AppContext, Context, ElementId, FontWeight, InteractiveElement, IntoElement,
    ParentElement, Pixels, Point, Render, Role, SharedString, Stateful, StatefulInteractiveElement,
    Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_model::database::{Property, RowGroup};
use phoenix_ui::{ActiveTheme, Chip, IconName, icon, tooltip};

/// The name of a group: above a board's column, a table's section or a list's.
pub fn group_label(group: &RowGroup, property: Option<&Property>, cx: &App) -> AnyElement {
    let label = SharedString::from(group.label.clone());
    if property.is_some_and(|property| &*property.kind == "status") {
        let color = group.color.as_deref().unwrap_or("default").to_string();
        return div().min_w_0().child(Chip::new(label, color).status()).into_any_element();
    }
    let theme = cx.theme();
    div()
        .h(px(20.))
        .min_w_0()
        .flex()
        .items_center()
        .rounded(px(4.))
        .px(px(6.))
        .text_size(px(13.))
        .font_weight(FontWeight::MEDIUM)
        .bg(group.color.as_deref().map_or(theme.bg_hover, |color| theme.chip_color(color)))
        .child(div().truncate().child(label))
        .into_any_element()
}

pub fn count(count: u32, cx: &App) -> impl IntoElement + use<> {
    div()
        .flex_none()
        .text_size(px(12.))
        .text_color(cx.theme().text_secondary)
        .child(number::grouped(f64::from(count), 0, 0))
}

/// The quiet row at the end of a list that adds another.
pub fn add_line(
    id: impl Into<ElementId>,
    label: &'static str,
    cx: &App,
) -> Stateful<gpui_kit::Div> {
    let theme = cx.theme();
    let (wash, ink) = (theme.bg_hover, theme.text_primary);
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(label)
        .flex()
        .items_center()
        .gap(px(6.))
        .h(px(32.))
        .px(px(8.))
        .rounded(px(6.))
        .cursor_pointer()
        .text_color(theme.text_secondary)
        .hover(move |style| style.bg(wash).text_color(ink))
        .child(icon("Plus").size(px(16.)))
        .child(label)
}

/// A small button with only an icon, for tight places such as a table's margin.
pub fn quiet_button(
    id: impl Into<ElementId>,
    name: IconName,
    label: &'static str,
    size: f32,
    cx: &App,
) -> Stateful<gpui_kit::Div> {
    let theme = cx.theme();
    let (wash, ink) = (theme.bg_hover, theme.text_primary);
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(label)
        .size(px(size))
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .cursor_pointer()
        .text_color(theme.text_secondary)
        .hover(move |style| style.bg(wash).text_color(ink))
        .tooltip(tooltip(label))
        .child(icon(name).size(px(size.min(24.) - 8.).max(px(14.))))
}

/// What follows the pointer while something's dragged.
pub struct Ghost {
    label: SharedString,
    /// Where on the thing it was picked up, so it doesn't jump.
    from: Point<Pixels>,
}

impl Ghost {
    pub fn new(
        label: impl Into<SharedString>,
        from: Point<Pixels>,
        cx: &mut App,
    ) -> gpui_kit::Entity<Self> {
        let label = label.into();
        cx.new(|_| Self { label, from })
    }

    /// Nothing to see: for dragging an edge.
    pub fn none(cx: &mut App) -> gpui_kit::Entity<Self> {
        Self::new("", Point::default(), cx)
    }
}

impl Render for Ghost {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let empty = self.label.is_empty();
        div().pl(self.from.x).pt(self.from.y).when(!empty, |this| {
            this.child(
                div()
                    .max_w(px(260.))
                    .px(px(10.))
                    .py(px(6.))
                    .rounded(px(8.))
                    .bg(theme.bg_primary)
                    .shadow(theme.shadow_popover.clone())
                    .text_size(px(14.))
                    .line_height(px(21.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_primary)
                    .opacity(0.95)
                    .child(div().truncate().child(self.label.clone())),
            )
        })
    }
}
