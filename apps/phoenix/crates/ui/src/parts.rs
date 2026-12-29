use crate::{ActiveTheme, IconName, Images, icon};
use gpui_kit::base::{Scrollbar, ScrollbarHandle};
use gpui_kit::{
    Animation, AnimationExt, AnyView, App, AppContext, ClickEvent, Context, Div, ElementId,
    FontWeight, Hsla, InteractiveElement, IntoElement, ObjectFit, ParentElement, Pixels, Render,
    RenderOnce, Role, SharedString, StatefulInteractiveElement, Styled, StyledImage,
    Transformation, Window, div, ease_in_out, img, percentage, prelude::FluentBuilder, px, svg,
};
use std::time::Duration;

type OnClick = Box<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ButtonKind {
    /// The one thing to do here.
    Primary,
    #[default]
    Outline,
    /// No edge until it's hovered.
    Ghost,
}

#[derive(IntoElement)]
pub struct Button {
    id: ElementId,
    label: SharedString,
    kind: ButtonKind,
    busy: bool,
    wide: bool,
    height: Pixels,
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
        let white = Hsla::white();
        let (bg, hover, text, edge) = match self.kind {
            ButtonKind::Primary => (theme.accent_fill, theme.accent_fill_hover, white, None),
            ButtonKind::Outline => {
                (theme.bg_primary, theme.bg_hover, theme.text_primary, Some(theme.border_strong))
            }
            ButtonKind::Ghost => {
                (gpui_kit::transparent_black(), theme.bg_hover, theme.text_primary, None)
            }
        };
        let focus = theme.shadow_focus.clone();
        div()
            .id(self.id)
            .role(Role::Button)
            .aria_label(self.label.clone())
            .tab_index(0)
            .focus_visible(move |s| s.shadow(focus.clone()))
            .h(self.height)
            .px(px(12.))
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .gap(px(8.))
            .rounded(px(6.))
            .bg(bg)
            .text_color(text)
            .text_size(px(14.))
            .font_weight(FontWeight::MEDIUM)
            .when(self.wide, |this| this.w_full())
            .when_some(edge, |this, edge| this.border_1().border_color(edge))
            .when(!self.busy, |this| this.cursor_pointer().hover(move |s| s.bg(hover)))
            .when(self.busy, |this| this.child(Spinner::new(px(16.)).color(text)))
            .child(self.label)
            .when_some(self.on_click.filter(|_| !self.busy), |this, handler| {
                this.on_click(handler)
            })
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
    on_click: Option<OnClick>,
}

impl IconButton {
    pub fn new(
        id: impl Into<ElementId>,
        icon: IconName,
        label: impl Into<SharedString>,
    ) -> Self {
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
        let focus = theme.shadow_focus.clone();
        let label = self.label.clone();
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
                    .when(self.open, |this| this.bg(active))
                    .when(!self.open, |this| this.tooltip(tooltip(label)))
                    .when_some(self.on_click, |this, handler| this.on_click(handler))
            })
    }
}

struct TooltipView(SharedString);

impl Render for TooltipView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        div().pt(px(4.)).child(
            div()
                .max_w(px(320.))
                .px(px(8.))
                .py(px(4.))
                .rounded(px(6.))
                .bg(theme.bg_tooltip)
                .shadow(theme.shadow_popover.clone())
                .text_color(Hsla::white().opacity(0.9))
                .font_family(theme.sans())
                .font_weight(FontWeight::MEDIUM)
                .text_size(px(12.))
                .line_height(px(17.))
                .child(self.0.clone()),
        )
    }
}

/// For `.tooltip(…)`.
pub fn tooltip(label: impl Into<SharedString>) -> impl Fn(&mut Window, &mut App) -> AnyView {
    let label = label.into();
    move |_, cx| cx.new(|_| TooltipView(label.clone())).into()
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
            Some(image) => slot.child(
                img(image).size(self.size).rounded(radius).object_fit(ObjectFit::Cover),
            ),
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
