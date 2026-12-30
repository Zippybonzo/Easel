//! Databases: tables, boards and the rest.

mod board;
mod calendar;
mod cards;
mod cells;
mod chart;
mod data;
mod date;
mod editing;
mod filters;
mod gallery;
mod grid;
mod kind;
mod list;
mod menus;
mod number;
mod parts;
mod pickers;
mod prompt;
mod property;
mod room;
mod rules;
mod selection;
mod settings;
mod strip;
mod surface;
mod table;
mod tiles;
mod tsv;
mod value;

use gpui_kit::{AnyView, App, AppContext, Pixels, Window};
use std::rc::Rc;
use std::sync::Arc;

pub use surface::Head;
// For screens that are a database underneath, such as Mail.
pub use cells::{Within, cell};
pub use data::{Data, DataEvent, Dates, Edit, Phase};
pub use date::follow as follow_dates;
pub use filters::{active as active_rules, open as open_filters, open_sorts};
pub use kind::{layout_icon, view_icon};
pub use menus::settings as open_settings;
pub use rules::{fits, me};
pub use strip::{Strip, row_strip, strip};
pub use value::{Chip, Named, Shown};

/// A page that is a database.
pub struct Body {
    pub view: AnyView,
    /// Tells it whether it's on screen.
    pub shown: Rc<dyn Fn(bool, &mut Window, &mut App)>,
    /// How far down it's scrolled, for the bar over the top.
    pub scrolled: Rc<dyn Fn(&App) -> Pixels>,
}

/// What fills a page that is a database, below the bar. `head` draws its cover and icon.
pub fn body(id: Arc<str>, head: Head, window: &mut Window, cx: &mut App) -> Body {
    let surface = cx.new(|cx| surface::Surface::new(id, head, window, cx));
    let (shown, scrolled) = (surface.clone(), surface.clone());
    Body {
        view: surface.into(),
        shown: Rc::new(move |on, window, cx| {
            shown.update(cx, |surface, cx| surface.shown(on, window, cx));
        }),
        scrolled: Rc::new(move |cx| -scrolled.read(cx).scroll.offset().y),
    }
}
