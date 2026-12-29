//! Small coloured pieces: tags, statuses, swatches, and what an empty screen says.

use crate::motion::fade_in;
use crate::{ActiveTheme, IconName, Theme, icon};
use gpui_kit::{
    AnyElement, App, ElementId, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement,
    Pixels, RenderOnce, Role, SharedString, StatefulInteractiveElement, Styled, Toggled, Window,
    div, prelude::FluentBuilder, px,
};
use std::rc::Rc;

/// The names people pick colours by, and what they're called.
pub const COLORS: [(&str, &str); 10] = [
    ("default", "Default"),
    ("gray", "Gray"),
    ("brown", "Brown"),
    ("orange", "Orange"),
    ("yellow", "Yellow"),
    ("green", "Green"),
    ("blue", "Blue"),
    ("purple", "Purple"),
    ("pink", "Pink"),
    ("red", "Red"),
];

impl Theme {
    /// A tag's background in one of the [`COLORS`].
    pub fn chip_color(&self, name: &str) -> Hsla {
        self.named(&format!("chip-{name}")).unwrap_or(self.chip_default)
    }

    /// The solid dot of a status in that colour.
    pub fn dot_color(&self, name: &str) -> Hsla {
        self.text_color(name).unwrap_or(self.color_text_gray)
    }
}

/// A tag, or a status with its dot.
#[derive(IntoElement)]
pub struct Chip {
    label: SharedString,
    color: SharedString,
    status: bool,
    small: bool,
    on_remove: Option<Box<dyn Fn(&mut Window, &mut App)>>,
}

impl Chip {
    pub fn new(label: impl Into<SharedString>, color: impl Into<SharedString>) -> Self {
        Self {
            label: label.into(),
            color: color.into(),
            status: false,
            small: false,
            on_remove: None,
        }
    }

    pub fn status(mut self) -> Self {
        self.status = true;
        self
    }

    pub fn small(mut self) -> Self {
        self.small = true;
        self
    }

    pub fn on_remove(mut self, remove: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.on_remove = Some(Box::new(remove));
        self
    }
}

impl RenderOnce for Chip {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let (wash, ink, faint) = (theme.bg_active, theme.text_primary, theme.text_secondary);
        let (height, side, gap, text) = match (self.small, self.status) {
            (true, _) => (16., 6., 4., 11.),
            (false, true) => (20., 8., 6., 13.),
            (false, false) => (20., 6., 4., 12.),
        };
        let remove = self.on_remove.map(|remove| {
            div()
                .id("remove")
                .role(Role::Button)
                .aria_label(format!("Remove {}", self.label))
                .mr(px(-2.))
                .size(px(16.))
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(4.))
                .cursor_pointer()
                .text_color(faint)
                .hover(move |style| style.bg(wash).text_color(ink))
                .child(icon("X").size(px(14.)))
                .on_click(move |_, window, cx| {
                    cx.stop_propagation();
                    remove(window, cx);
                })
        });
        div()
            .max_w_full()
            .flex_none()
            .flex()
            .items_center()
            .h(px(height))
            .px(px(side))
            .gap(px(gap))
            .text_size(px(text))
            .line_height(px(18.))
            .map(|this| if self.status { this.rounded_full() } else { this.rounded(px(4.)) })
            .bg(theme.chip_color(&self.color))
            .text_color(ink)
            .when(self.status, |this| {
                this.child(
                    div()
                        .size(px(if self.small { 6. } else { 8. }))
                        .flex_none()
                        .rounded_full()
                        .bg(theme.dot_color(&self.color)),
                )
            })
            .child(div().min_w_0().truncate().child(self.label))
            .children(remove)
    }
}

/// The "A" beside a colour's name in a menu: the letter in that colour, or on it.
pub fn color_swatch(name: &str, background: bool, cx: &App) -> AnyElement {
    let theme = cx.theme();
    div()
        .size(px(18.))
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .border_1()
        .border_color(theme.border_strong)
        .text_size(px(12.))
        .line_height(px(12.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(theme.text_primary)
        .when_some(theme.text_color(name).filter(|_| !background), |this, ink| this.text_color(ink))
        .when_some(theme.background_color(name).filter(|_| background), |this, wash| this.bg(wash))
        .child("A")
        .into_any_element()
}

/// The ten colours as two rows of tiles, one of them ticked.
#[derive(IntoElement)]
pub struct ColorGrid {
    id: ElementId,
    value: SharedString,
    on_pick: Rc<dyn Fn(&'static str, &mut Window, &mut App)>,
}

impl ColorGrid {
    pub fn new(
        id: impl Into<ElementId>,
        value: impl Into<SharedString>,
        on_pick: impl Fn(&'static str, &mut Window, &mut App) + 'static,
    ) -> Self {
        Self { id: id.into(), value: value.into(), on_pick: Rc::new(on_pick) }
    }
}

impl RenderOnce for ColorGrid {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let tiles = COLORS.map(|(name, label)| {
            let (on, pick) = (self.value == name, self.on_pick.clone());
            let lit = theme.text_tertiary;
            div()
                .id(name)
                .role(Role::RadioButton)
                .aria_label(label)
                .aria_toggled(if on { Toggled::True } else { Toggled::False })
                .h(px(28.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .border_1()
                .border_color(if on { theme.text_secondary } else { theme.border })
                .hover(move |style| style.border_color(lit))
                .cursor_pointer()
                .bg(theme.chip_color(name))
                .tooltip(crate::tooltip(label))
                .when(on, |this| this.child(icon("Check").size(px(14.))))
                .on_click(move |_, window, cx| pick(name, window, cx))
        });
        div().id(self.id).grid().grid_cols(5).gap(px(6.)).p(px(8.)).children(tiles)
    }
}

/// What a list says when it has nothing in it.
#[derive(IntoElement)]
pub struct EmptyState {
    title: SharedString,
    icon: Option<IconName>,
    description: Option<SharedString>,
    action: Option<AnyElement>,
    compact: bool,
}

impl EmptyState {
    pub fn new(title: impl Into<SharedString>) -> Self {
        Self { title: title.into(), icon: None, description: None, action: None, compact: false }
    }

    pub fn icon(mut self, icon: IconName) -> Self {
        self.icon = Some(icon);
        self
    }

    pub fn description(mut self, text: impl Into<SharedString>) -> Self {
        self.description = Some(text.into());
        self
    }

    /// Usually a [`Button`](crate::Button).
    pub fn action(mut self, action: impl IntoElement) -> Self {
        self.action = Some(action.into_any_element());
        self
    }

    /// For inside a panel or a popover.
    pub fn compact(mut self) -> Self {
        self.compact = true;
        self
    }
}

impl RenderOnce for EmptyState {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let (x, y): (Pixels, Pixels) =
            if self.compact { (px(16.), px(40.)) } else { (px(24.), px(80.)) };
        let state = div()
            .w_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(8.))
            .px(x)
            .py(y)
            .text_center()
            .text_color(theme.text_secondary)
            .children(self.icon.map(|name| {
                div()
                    .size(px(40.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(px(8.))
                    .bg(theme.bg_hover)
                    .child(icon(name).size(px(16.)).color(theme.text_tertiary))
            }))
            .child(
                div()
                    .text_size(px(14.))
                    .line_height(px(20.))
                    .font_weight(FontWeight::MEDIUM)
                    .child(self.title),
            )
            .children(self.description.map(|text| {
                div()
                    .mt(px(-4.))
                    .max_w(px(320.))
                    .text_size(px(13.))
                    .line_height(px(18.))
                    .child(text)
            }))
            .children(self.action.map(|action| div().mt(px(8.)).child(action)));
        // So an empty list that replaces a skeleton doesn't pop.
        fade_in(state, "empty", cx)
    }
}
