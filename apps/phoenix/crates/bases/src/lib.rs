//! Bases, as far as Phoenix goes with them: the tables of one, each as a grid of records that can
//! be read, typed into, added to and deleted from. Forms, apps, interfaces and automations open in
//! the browser.

mod model;
mod screen;

use gpui_kit::{AnyElement, AnyView, App, AppContext, Pixels, Window, px};
use std::rc::Rc;
use std::sync::Arc;

/// Draws the page's cover and icon above the grid.
pub type Head = Rc<dyn Fn(&mut Window, &mut App) -> AnyElement>;

/// A page that is a base.
pub struct Body {
    pub view: AnyView,
    /// Tells it whether it's on screen.
    pub shown: Rc<dyn Fn(bool, &mut Window, &mut App)>,
    /// How far down it's scrolled, for the bar over the top.
    pub scrolled: Rc<dyn Fn(&App) -> Pixels>,
}

/// What fills a page that is a base, below the bar. A base's id is its page's.
pub fn body(id: Arc<str>, head: Head, _: &mut Window, cx: &mut App) -> Body {
    let base = cx.new(|_| screen::Base::new(id, head));
    let shown = base.clone();
    Body {
        view: base.into(),
        shown: Rc::new(move |on, _, cx| shown.update(cx, |base, cx| base.shown(on, cx))),
        // The grid scrolls inside itself, so the page never moves under the bar.
        scrolled: Rc::new(|_| px(0.)),
    }
}
