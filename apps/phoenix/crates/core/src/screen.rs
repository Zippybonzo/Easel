use crate::{Config, Route, store};
use gpui_kit::{
    AnyView, App, AppContext, Context, FontWeight, Global, IntoElement, ParentElement, Pixels,
    Render, SharedString, Styled, Window, actions, div, px,
};
use phoenix_ui::{ActiveTheme, Button, IconButton, icon};

/// A screen the window can show. It stays alive for a while after it's left, so going back to it
/// is instant; `shown` is how it knows to let go of its connections meanwhile.
#[derive(Clone)]
pub struct Screen {
    pub view: AnyView,
    pub shown: std::rc::Rc<dyn Fn(bool, &mut Window, &mut App)>,
}

impl Screen {
    pub fn new(view: impl Into<AnyView>) -> Self {
        Self { view: view.into(), shown: std::rc::Rc::new(|_, _, _| {}) }
    }

    /// Called with `true` when it comes on screen and `false` when it goes.
    pub fn on_shown(mut self, shown: impl Fn(bool, &mut Window, &mut App) + 'static) -> Self {
        self.shown = std::rc::Rc::new(shown);
        self
    }
}

actions!(easel, [ToggleSidebar]);

/// Whether the sidebar is hidden, which leaves the way back to it with the screen's top bar.
pub struct SidebarHidden(pub bool);

impl Global for SidebarHidden {}

/// Where a top bar starts. On a Mac the window's own buttons are there when the sidebar isn't.
pub fn bar_inset(cx: &App) -> Pixels {
    let hidden = cx.global::<SidebarHidden>().0;
    px(if hidden && cfg!(target_os = "macos") { 84. } else { 12. })
}

/// The button that brings the sidebar back, while it's hidden. It goes first in a top bar.
pub fn sidebar_button(cx: &App) -> Option<IconButton> {
    cx.global::<SidebarHidden>().0.then(|| {
        IconButton::new("open-sidebar", "PanelLeft", "Open sidebar")
            .size(px(28.), px(16.))
            .on_click(|_, window, cx| window.dispatch_action(Box::new(ToggleSidebar), cx))
    })
}

pub fn open_in_browser(route: &Route, cx: &App) {
    let slug = store(cx).read(cx).workspace.slug.clone();
    if let Ok(url) = cx.global::<Config>().server.join(&route.path(&slug)) {
        cx.open_url(url.as_str());
    }
}

/// Stands in for a part of Easel that Phoenix doesn't draw yet.
pub fn elsewhere(route: Route, cx: &mut App) -> Screen {
    Screen::new(cx.new(|_| Elsewhere { route }))
}

struct Elsewhere {
    route: Route,
}

impl Render for Elsewhere {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let route = self.route.clone();
        div()
            .size_full()
            .relative()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(12.))
            .bg(theme.bg_primary)
            .children(
                sidebar_button(cx)
                    .map(|button| div().absolute().top(px(8.)).left(bar_inset(cx)).child(button)),
            )
            .child(icon(route.icon()).size(px(28.)).color(theme.text_tertiary))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(px(4.))
                    .child(
                        div()
                            .text_size(px(16.))
                            .line_height(px(24.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(theme.text_primary)
                            .child(SharedString::from(format!(
                                "{} isn’t in Phoenix yet",
                                route.name()
                            ))),
                    )
                    .child(
                        div()
                            .text_size(px(14.))
                            .line_height(px(21.))
                            .text_color(theme.text_secondary)
                            .child("It works as usual in your browser."),
                    ),
            )
            .child(
                Button::new("open-in-browser", "Open in browser")
                    .on_click(move |_, _, cx| open_in_browser(&route, cx)),
            )
    }
}
