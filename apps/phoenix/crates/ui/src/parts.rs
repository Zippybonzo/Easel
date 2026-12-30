use crate::motion::fade_in;
use crate::overlay::pointer_on_shade;
use crate::{ActiveTheme, IconName, Images, OverlayOpen, Spot, icon, shortcut};
use gpui_kit::base::{Scrollbar, ScrollbarHandle};
use gpui_kit::{
    Animation, AnimationExt, AnyView, App, AppContext, ClickEvent, Context, Div, ElementId,
    FocusHandle, FontWeight, Hsla, InteractiveElement, IntoElement, ObjectFit, ParentElement,
    Pixels, Render, RenderOnce, Role, SharedString, StatefulInteractiveElement, Styled,
    StyledImage, Transformation, Window, div, ease_in_out, img, percentage, prelude::FluentBuilder,
    px, svg,
};
use std::time::Duration;

type OnClick = Box<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ButtonKind {
    /// The one thing to do here.
    Primary,
    /// The same on a tint, where a solid one would shout.
    SoftPrimary,
    /// The one thing to do here, when it can't be taken back.
    DangerFill,
    #[default]
    Outline,
    /// No edge until it's hovered.
    Ghost,
    /// The same, quieter.
    Subtle,
    /// The same, in red.
    Danger,
}

#[derive(IntoElement)]
pub struct Button {
    id: ElementId,
    label: SharedString,
    kind: ButtonKind,
    busy: bool,
    wide: bool,
    height: Pixels,
    small: bool,
    icon: Option<IconName>,
    trailing: Option<IconName>,
    disabled: bool,
    focus: Option<FocusHandle>,
    spot: Option<Spot>,
    on_click: Option<OnClick>,
}

impl Button {
    pub fn new(id: impl Into<ElementId>, label: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            kind: ButtonKind::default(),
            busy: false,
            wide: false,
            height: px(32.),
            small: false,
            icon: None,
            trailing: None,
            disabled: false,
            focus: None,
            spot: None,
            on_click: None,
        }
    }

    pub fn kind(mut self, kind: ButtonKind) -> Self {
        self.kind = kind;
        self
    }

    /// Shows a spinner and ignores clicks.
    pub fn busy(mut self, busy: bool) -> Self {
        self.busy = busy;
        self
    }

    pub fn wide(mut self) -> Self {
        self.wide = true;
        self
    }

    pub fn height(mut self, height: Pixels) -> Self {
        self.height = height;
        self
    }

    /// 28px tall, for a toolbar or a row.
    pub fn small(mut self) -> Self {
        (self.small, self.height) = (true, px(28.));
        self
    }

    pub fn icon(mut self, icon: IconName) -> Self {
        self.icon = Some(icon);
        self
    }

    /// An icon after the label: the arrow of one that opens a menu.
    pub fn trailing(mut self, icon: IconName) -> Self {
        self.trailing = Some(icon);
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    /// The handle that puts the keyboard on it.
    pub fn focus(mut self, focus: &FocusHandle) -> Self {
        self.focus = Some(focus.clone());
        self
    }

    /// What it opens hangs off here, and it stays lit while that's open.
    pub fn spot(mut self, spot: &Spot) -> Self {
        self.spot = Some(spot.clone());
        self
    }

    pub fn on_click(
        mut self,
        handler: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_click = Some(Box::new(handler));
        self
    }
}

impl RenderOnce for Button {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let (white, clear) = (Hsla::white(), gpui_kit::transparent_black());
        let (wash, press) = (theme.bg_hover, theme.bg_active);
        let (bg, hover, active, text) = match self.kind {
            ButtonKind::Primary => {
                (theme.accent_fill, theme.accent_fill_hover, theme.accent_fill_hover, white)
            }
            ButtonKind::SoftPrimary => {
                (theme.accent_bg, theme.accent_bg_hover, theme.accent_bg_hover, theme.accent_text)
            }
            ButtonKind::DangerFill => {
                let fill = theme.danger_fill;
                (fill, fill.opacity(0.85), fill.opacity(0.7), white)
            }
            ButtonKind::Outline | ButtonKind::Ghost => (clear, wash, press, theme.text_primary),
            ButtonKind::Subtle => (clear, wash, press, theme.text_secondary),
            ButtonKind::Danger => (clear, wash, press, theme.danger_text),
        };
        let edge = (self.kind == ButtonKind::Outline).then_some(theme.border_strong);
        let focus = theme.focus_ring();
        let idle = self.busy || self.disabled;
        let open = self.spot.as_ref().is_some_and(Spot::is_open);
        let glyph = px(if self.small { 14. } else { 16. });
        div()
            .id(self.id)
            .role(Role::Button)
            .aria_label(self.label.clone())
            .map(|this| match &self.focus {
                Some(focus) => this.track_focus(focus),
                None => this,
            })
            .tab_index(0)
            .focus_visible(move |s| s.shadow(focus.clone()))
            .h(self.height)
            .px(px(if self.small { 8. } else { 12. }))
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .gap(px(6.))
            .rounded(px(6.))
            .bg(if open { active } else { bg })
            .text_color(text)
            .text_size(px(14.))
            .line_height(px(20.))
            .whitespace_nowrap()
            .font_weight(FontWeight::MEDIUM)
            .when(self.wide, |this| this.w_full())
            .when(self.disabled, |this| this.opacity(0.4))
            .when_some(edge, |this, edge| this.border_1().border_color(edge))
            .when(!idle, |this| {
                this.cursor_pointer().hover(move |s| s.bg(hover)).active(move |s| s.bg(active))
            })
            .when(self.busy, |this| this.child(Spinner::new(px(14.)).color(text)))
            .children(self.icon.filter(|_| !self.busy).map(|name| icon(name).size(glyph)))
            .child(self.label)
            .children(self.trailing.map(|name| icon(name).size(px(14.))))
            .children(self.spot.as_ref().map(Spot::mark))
            .when_some(self.on_click.filter(|_| !idle), |this, handler| this.on_click(handler))
    }
}

/// A square button with only an icon in it. `label` is its tooltip and its accessible name.
#[derive(IntoElement)]
pub struct IconButton {
    id: ElementId,
    icon: IconName,
    label: SharedString,
    size: Pixels,
    icon_size: Pixels,
    color: Option<Hsla>,
    hover: Option<Hsla>,
    disabled: bool,
    open: bool,
    keys: Option<SharedString>,
    spot: Option<Spot>,
    on_click: Option<OnClick>,
}

impl IconButton {
    pub fn new(id: impl Into<ElementId>, icon: IconName, label: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            icon,
            label: label.into(),
            size: px(28.),
            icon_size: px(18.),
            color: None,
            hover: None,
            disabled: false,
            open: false,
            keys: None,
            spot: None,
            on_click: None,
        }
    }

    pub fn size(mut self, button: Pixels, icon: Pixels) -> Self {
        (self.size, self.icon_size) = (button, icon);
        self
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }

    /// The wash behind it when hovered, for a button on a picture.
    pub fn hover_color(mut self, color: Hsla) -> Self {
        self.hover = Some(color);
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    /// Its shortcut, for the tooltip, written as `mod+shift+k`.
    pub fn keys(mut self, combo: &str) -> Self {
        self.keys = Some(shortcut(combo));
        self
    }

    /// What it opens hangs off here, and it stays lit while that's open.
    pub fn spot(mut self, spot: &Spot) -> Self {
        self.spot = Some(spot.clone());
        self
    }

    /// Whether what it opens is open: it stays lit, and its tooltip keeps out of the way.
    pub fn open(mut self, open: bool) -> Self {
        self.open = open;
        self
    }

    pub fn on_click(
        mut self,
        handler: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    ) -> Self {
        self.on_click = Some(Box::new(handler));
        self
    }
}

impl RenderOnce for IconButton {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        let theme = cx.theme();
        let color = self.color.unwrap_or(theme.text_secondary);
        let (hover, active, faint) = (theme.bg_hover, theme.bg_active, theme.text_quaternary);
        let (hover, active) = self.hover.map_or((hover, active), |color| (color, color));
        let focus = theme.focus_ring();
        let hint = Hint { label: self.label.clone(), keys: self.keys, detail: None };
        let open = self.open || self.spot.as_ref().is_some_and(Spot::is_open);
        div()
            .id(self.id)
            .role(Role::Button)
            .aria_label(self.label)
            .tab_index(0)
            .focus_visible(move |s| s.shadow(focus.clone()))
            .size(self.size)
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(px(6.))
            .child(icon(self.icon).size(self.icon_size).color(if self.disabled {
                faint
            } else {
                color
            }))
            .when(!self.disabled, |this| {
                this.cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .active(move |s| s.bg(active))
                    .when(open, |this| this.bg(active))
                    .when(!open, |this| this.tooltip(hint.build()))
                    .when_some(self.on_click, |this, handler| this.on_click(handler))
            })
            .children(self.spot.as_ref().map(Spot::mark))
    }
}

/// What a tooltip says, when it's more than a name: `.tooltip(Hint::new("New page").keys("mod+n").build())`.
#[derive(Clone)]
pub struct Hint {
    label: SharedString,
    keys: Option<SharedString>,
    detail: Option<SharedString>,
}

impl Hint {
    pub fn new(label: impl Into<SharedString>) -> Self {
        Self { label: label.into(), keys: None, detail: None }
    }

    /// Written as `mod+shift+k`.
    pub fn keys(mut self, combo: &str) -> Self {
        self.keys = Some(shortcut(combo));
        self
    }

    pub fn detail(mut self, detail: impl Into<SharedString>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    pub fn build(self) -> impl Fn(&mut Window, &mut App) -> AnyView {
        move |window, cx| {
            let over = open_over(cx);
            // A dialog opened while the tooltip was on its way, often by the button it's for.
            let covered = pointer_on_shade(window, cx);
            cx.new(|_| Tip { hint: self.clone(), over, covered }).into()
        }
    }
}

fn open_over(cx: &App) -> bool {
    cx.try_global::<OverlayOpen>().is_some_and(|open| open.0)
}

struct Tip {
    hint: Hint,
    /// Whether anything was open when it came up. If that changes, what it's about is covered, or
    /// has gone.
    over: bool,
    covered: bool,
}

impl Render for Tip {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.covered || open_over(cx) != self.over {
            return div();
        }
        let hint = &self.hint;
        let theme = cx.theme();
        let white = Hsla::white();
        let drawn = div()
            .max_w(px(260.))
            .px(px(8.))
            .py(px(5.))
            .rounded(px(5.))
            .bg(theme.bg_tooltip)
            .shadow(theme.shadow_popover.clone())
            .text_color(white.opacity(0.9))
            .font_family(theme.sans())
            .font_weight(FontWeight::MEDIUM)
            .text_size(px(12.))
            .line_height(px(16.))
            .child(div().flex().gap(px(6.)).child(hint.label.clone()).children(
                hint.keys.clone().map(|keys| {
                    div().text_size(px(11.)).text_color(white.opacity(0.55)).child(keys)
                }),
            ))
            .children(hint.detail.clone().map(|detail| {
                div()
                    .mt(px(2.))
                    .font_weight(FontWeight::NORMAL)
                    .text_color(white.opacity(0.6))
                    .child(detail)
            }));
        div().pt(px(4.)).child(fade_in(drawn, "tooltip", cx))
    }
}

/// For `.tooltip(…)`.
pub fn tooltip(label: impl Into<SharedString>) -> impl Fn(&mut Window, &mut App) -> AnyView {
    Hint::new(label).build()
}

#[derive(IntoElement)]
pub struct Spinner {
    size: Pixels,
    color: Option<Hsla>,
}

impl Spinner {
    pub fn new(size: Pixels) -> Self {
        Self { size, color: None }
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }
}

impl RenderOnce for Spinner {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        svg()
            .path("ui/Loader2")
            .size(self.size)
            .flex_none()
            .text_color(self.color.unwrap_or(cx.theme().text_tertiary))
            .with_animation(
                "spin",
                Animation::new(Duration::from_millis(900)).repeat(),
                |this, t| this.with_transformation(Transformation::rotate(percentage(t))),
            )
    }
}

/// Stands in for a line that is on its way.
#[derive(IntoElement)]
pub struct Skeleton {
    id: ElementId,
    width: Pixels,
    height: Pixels,
}

impl Skeleton {
    pub fn new(id: impl Into<ElementId>, width: Pixels, height: Pixels) -> Self {
        Self { id: id.into(), width, height }
    }
}

impl RenderOnce for Skeleton {
    fn render(self, _: &mut Window, cx: &mut App) -> impl IntoElement {
        div()
            .w(self.width)
            .max_w_full()
            .h(self.height)
            .rounded(px(4.))
            .bg(cx.theme().bg_hover)
            .with_animation(
                self.id,
                Animation::new(Duration::from_millis(1600)).repeat().with_easing(ease_in_out),
                |this, t| this.opacity(1.0 - 0.5 * (1.0 - (2.0 * t - 1.0).abs())),
            )
    }
}

/// A picture, or the first letter on the person's (or workspace's) own colour.
#[derive(IntoElement)]
pub struct Avatar {
    name: SharedString,
    picture: Option<SharedString>,
    color: Option<Hsla>,
    size: Pixels,
    square: bool,
}

impl Avatar {
    pub fn new(name: impl Into<SharedString>, size: Pixels) -> Self {
        Self { name: name.into(), picture: None, color: None, size, square: false }
    }

    pub fn picture(mut self, address: Option<SharedString>) -> Self {
        self.picture = address;
        self
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }

    /// Workspaces are square, people are round.
    pub fn square(mut self) -> Self {
        self.square = true;
        self
    }
}

impl RenderOnce for Avatar {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let radius = if self.square { px(4.) } else { self.size / 2. };
        let picture = self.picture.and_then(|address| Images::get(&address, window, cx));
        let theme = cx.theme();
        let letter = self.name.trim().chars().next().unwrap_or('?').to_uppercase().to_string();
        let slot: Div = div().size(self.size).flex_none().rounded(radius).overflow_hidden();
        match picture {
            Some(image) => {
                slot.child(img(image).size(self.size).rounded(radius).object_fit(ObjectFit::Cover))
            }
            None => slot
                .flex()
                .items_center()
                .justify_center()
                .bg(self.color.unwrap_or(theme.chip_gray))
                .text_color(self.color.map_or(theme.text_secondary, |_| Hsla::white()))
                .text_size(self.size * 0.55)
                .line_height(self.size)
                .font_weight(FontWeight::MEDIUM)
                .child(letter),
        }
    }
}

/// The box around a text field: `field(focused, cx).child(Input::new(&state))`.
pub fn field(focused: bool, cx: &App) -> Div {
    let theme = cx.theme();
    div()
        .h(px(36.))
        .w_full()
        .px(px(10.))
        .flex()
        .items_center()
        .rounded(px(6.))
        // Solid, or the focus ring's shadow shows through it.
        .bg(theme.bg_primary.blend(theme.bg_input))
        .text_size(px(15.))
        .line_height(px(20.))
        .border_1()
        .border_color(if focused { theme.accent } else { theme.border_strong })
        .when(focused, |this| this.shadow(theme.shadow_focus.clone()))
}

/// An overlay scrollbar for a scroll container. Lay it over the container, not inside it.
pub fn scrollbar<H: ScrollbarHandle + Clone>(
    id: impl Into<ElementId>,
    handle: &H,
) -> impl IntoElement {
    div().absolute().inset_0().child(Scrollbar::vertical(handle).id(id))
}

/// How tall the bar across the top of every screen is.
pub const TOP_BAR: Pixels = px(45.);

/// The bar across the top of a screen that isn't a page: its icon and name.
pub fn top_bar(mark: impl IntoElement, title: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .flex_none()
        .h(TOP_BAR)
        .px(px(12.))
        .flex()
        .items_center()
        .text_size(px(14.))
        .line_height(px(21.))
        .text_color(cx.theme().text_secondary)
        .child(
            div()
                .h(px(29.))
                .px(px(6.))
                .flex()
                .items_center()
                .gap(px(4.))
                .child(mark)
                .child(title.into()),
        )
}
