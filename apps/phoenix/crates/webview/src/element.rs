use std::rc::Rc;

use gpui_kit::{
    App, Hsla, IntoElement, ParentElement, Pixels, RenderOnce, SharedString, Styled, Window,
    canvas, div,
};
use phoenix_ui::ActiveTheme;
use phoenix_webview_host::Content;

use crate::manager::{Heard, Manager};

/// See the crate's own words. Give it a size, or put it in something that has one.
#[derive(IntoElement)]
pub struct WebBox {
    key: SharedString,
    content: Rc<Content>,
    background: Option<Hsla>,
    hidden: bool,
    heard: Heard,
}

impl WebBox {
    /// A site. `key` says which box this is, however often it's drawn again: one per window.
    pub fn url(key: impl Into<SharedString>, address: impl Into<String>) -> Self {
        Self::new(key, Content::Url { address: address.into(), referrer: None })
    }

    /// A whole document of ours, with its scripts already off. Links in it open in the browser,
    /// and it says how tall it is: see [`on_height`](Self::on_height). Other content under the
    /// same key takes the place of what was there without a new webview.
    pub fn html(key: impl Into<SharedString>, html: Rc<Content>) -> Self {
        Self { content: html, ..Self::new(key, Content::Html(String::new())) }
    }

    fn new(key: impl Into<SharedString>, content: Content) -> Self {
        Self {
            key: key.into(),
            content: Rc::new(content),
            background: None,
            hidden: false,
            heard: Heard::default(),
        }
    }

    /// The page the site is told it's in. YouTube plays nothing without one.
    pub fn referrer(mut self, address: impl Into<String>) -> Self {
        if let Content::Url { referrer, .. } = Rc::make_mut(&mut self.content) {
            *referrer = Some(address.into());
        }
        self
    }

    /// What's behind it until it has loaded. The page's own background if not said.
    pub fn background(mut self, color: Hsla) -> Self {
        self.background = Some(color);
        self
    }

    /// Out of sight, and still loaded.
    pub fn hidden(mut self, hidden: bool) -> Self {
        self.hidden = hidden;
        self
    }

    pub fn on_height(mut self, tell: impl Fn(Pixels, &mut Window, &mut App) + 'static) -> Self {
        self.heard.height = Some(Rc::new(tell));
        self
    }

    /// Links open in the browser if this isn't said.
    pub fn on_link(mut self, open: impl Fn(&str, &mut Window, &mut App) + 'static) -> Self {
        self.heard.link = Some(Rc::new(open));
        self
    }

    /// Called if there turns out to be no webview for it.
    pub fn on_failed(mut self, tell: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.heard.failed = Some(Rc::new(tell));
        self
    }
}

impl RenderOnce for WebBox {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let manager = Manager::global(cx);
        let id = manager.claim(&self.key, self.heard, window, cx);
        // Held by this place in the layout: it goes when the box is no longer drawn.
        let lease = {
            let manager = manager.clone();
            window.use_keyed_state(self.key, cx, move |_, _| manager.lease(id))
        };
        let background = self.background.unwrap_or(cx.theme().bg_primary);
        let (content, hidden) = (self.content, self.hidden);
        div().relative().size_full().child(
            canvas(
                |_, _, _| {},
                move |bounds, (), window, cx| {
                    let _ = &lease;
                    let mask = window.content_mask().bounds;
                    let seen = if hidden { Default::default() } else { bounds.intersect(&mask) };
                    manager.painted(id, content, background, bounds, seen, window, cx);
                },
            )
            .absolute()
            .inset_0(),
        )
    }
}

/// Put this in something that floats, last: no webview shows through where it is. The parent
/// must be `relative` or `absolute`.
pub fn cover(key: impl Into<SharedString>) -> impl IntoElement {
    Cover { key: key.into() }
}

#[derive(IntoElement)]
struct Cover {
    key: SharedString,
}

impl RenderOnce for Cover {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let manager = Manager::global(cx);
        let state = {
            let manager = manager.clone();
            window.use_keyed_state(self.key, cx, move |window, _| manager.over(window))
        };
        canvas(
            |_, _, _| {},
            move |bounds, (), window, cx| {
                let id = state.read(cx).id;
                manager.covered(id, bounds, window, cx);
            },
        )
        .absolute()
        .inset_0()
    }
}
